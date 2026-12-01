import { useState, useRef, useEffect, useLayoutEffect, useImperativeHandle, useId } from "react";
import {
  ArrowUp,
  Paperclip,
  X,
  FileText,
  FileCode,
  FileSpreadsheet,
  File,
  Image as ImageIcon,
} from "lucide-react";

const MAX_FILE_MB = 25;
const MAX_FILE_BYTES = MAX_FILE_MB * 1024 * 1024;
// Server limits: 20 attachments per message, 50 MB request body
const MAX_FILES = 20;
const MAX_TOTAL_CHARS = 45 * 1024 * 1024;

const ACCEPT =
  "image/*,.pdf,.docx,.txt,.csv,.json,.js,.jsx,.ts,.tsx,.py,.html,.css,.md,.xml,.yaml,.yml,.c,.cpp,.h,.java,.sql";

const CODE_EXTENSIONS = [
  "js", "jsx", "ts", "tsx", "py", "html", "css", "c", "cpp", "h",
  "java", "json", "xml", "yaml", "yml", "sql", "sh",
];

// Files read in the browser (truncated); other documents are parsed by the server
const TEXT_EXTENSIONS = [
  "txt", "md", "csv", "json", "js", "jsx", "ts", "tsx", "py",
  "html", "css", "scss", "xml", "yaml", "yml", "c", "cpp", "h",
  "java", "sql", "sh", "bat", "env", "log",
];

const formatFileSize = (bytes) => {
  if (!bytes) return "";
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
};

const fileExtension = (filename) => filename?.split(".").pop()?.toLowerCase() || "";

const fileIcon = (file) => {
  const props = { size: 18, "aria-hidden": true };
  const ext = fileExtension(file.name);
  if (file.isImage) return <ImageIcon {...props} />;
  if (CODE_EXTENSIONS.includes(ext)) return <FileCode {...props} />;
  if (["csv", "xlsx", "xls"].includes(ext)) return <FileSpreadsheet {...props} />;
  if (["pdf", "txt", "md", "doc", "docx"].includes(ext)) return <FileText {...props} />;
  return <File {...props} />;
};

// Icon or thumbnail, name and size of an attachment. Also used in sent messages.
export function FileInfo({ file, showThumb = false }) {
  const size = formatFileSize(file.size);
  return (
    <span className="nx-input-file">
      <span className="nx-input-file-icon">
        {showThumb && file.isImage && file.dataUrl ? (
          <img src={file.dataUrl} alt="" />
        ) : (
          fileIcon(file)
        )}
      </span>
      <span className="nx-input-file-text">
        <span className="nx-input-file-name" title={file.name}>
          {file.name || "File"}
        </span>
        {size && <span className="nx-input-file-size">{size}</span>}
      </span>
    </span>
  );
}

const readFile = (file, method) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result || "");
    reader.onerror = () => reject(reader.error);
    reader[method](file);
  });

// Client-side image compression: scales down to maxDim and re-encodes as JPEG
const compressImage = async (file, maxDim = 1200, quality = 0.82) => {
  const original = await readFile(file, "readAsDataURL");
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const width = Math.round(img.width * scale);
      const height = Math.round(img.height * scale);
      if (!width || !height) {
        resolve(original); // SVG without a size
        return;
      }
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      // JPEG has no transparency: without this, transparent areas turn black
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      resolve(canvas.toDataURL("image/jpeg", quality));
    };
    img.onerror = () => resolve(original);
    img.src = original;
  });
};

const readTextFile = async (file, maxChars = 30000) => {
  if (!TEXT_EXTENSIONS.includes(fileExtension(file.name)) && !file.type.startsWith("text/")) {
    // The server replaces this with the document's text if it can parse it
    return `[Attached Document: ${file.name} (${formatFileSize(file.size)})]`;
  }
  const content = await readFile(file, "readAsText");
  return content.length > maxChars
    ? content.slice(0, maxChars) + `\n\n...[Truncated: file exceeds ${maxChars} characters]`
    : content;
};

const toAttachment = async (file) => {
  const isImage = file.type.startsWith("image/");
  const base = {
    id: `att_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    name: file.name,
    size: file.size,
    type: file.type || "application/octet-stream",
    isImage,
  };
  if (isImage) return { ...base, dataUrl: await compressImage(file) };
  const [textContent, dataUrl] = await Promise.all([
    readTextFile(file),
    readFile(file, "readAsDataURL"),
  ]);
  return { ...base, textContent, dataUrl };
};

const encodedLength = (att) => (att.dataUrl?.length || 0) + (att.textContent?.length || 0);

const hasFiles = (e) => Array.from(e.dataTransfer?.types || []).includes("Files");

export default function ChatInput({ ref, onSendMessage, isLoading, isHome = false }) {
  const [input, setInput] = useState("");
  const [attachments, setAttachments] = useState([]);
  const [isDragging, setIsDragging] = useState(false);
  const [pendingBatches, setPendingBatches] = useState(0);
  const [errors, setErrors] = useState([]);

  const formRef = useRef(null);
  const textareaRef = useRef(null);
  const fileInputRef = useRef(null);
  const dragCounterRef = useRef(0);
  const attachmentsRef = useRef([]); // Always current, for limits across concurrent batches
  const lastFillRef = useRef("");
  const fieldId = useId();

  const isProcessing = pendingBatches > 0;

  const updateAttachments = (next) => {
    attachmentsRef.current = next;
    setAttachments(next);
  };

  // Auto-resize; CSS caps the height
  useLayoutEffect(() => {
    const field = textareaRef.current;
    field.style.height = "auto";
    field.style.height = `${field.scrollHeight}px`;
  }, [input, isHome]);

  // Focus on the empty screen, unless that would open an on-screen keyboard or leave a dialog
  useEffect(() => {
    if (!isHome || window.matchMedia("(pointer: coarse)").matches) return;
    if (document.activeElement?.closest('[aria-modal="true"], [role="dialog"], dialog')) return;
    textareaRef.current?.focus({ preventScroll: true });
  }, [isHome]);

  // The disabled textarea loses focus while a reply loads: give it back afterwards,
  // unless the user has moved on to something else in the meantime
  useEffect(() => {
    if (!isLoading) return;
    const form = formRef.current;
    const field = textareaRef.current;
    let movedOn = window.matchMedia("(pointer: coarse)").matches;
    const handlePointerDown = (e) => {
      if (!form.contains(e.target)) movedOn = true;
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      const active = document.activeElement;
      const isFree = !active || active === document.body || form.contains(active);
      if (!movedOn && isFree) field.focus({ preventScroll: true });
    };
  }, [isLoading]);

  // Lets a starter prompt fill the composer; anything already typed is kept after it
  useImperativeHandle(ref, () => ({
    fill(text) {
      const isReplacing = lastFillRef.current && input.startsWith(lastFillRef.current);
      const draft = (isReplacing ? input.slice(lastFillRef.current.length) : input).trimStart();
      const separator = draft && !/\s$/.test(text) ? "\n\n" : "";
      lastFillRef.current = text;
      setInput(text + separator + draft);
      textareaRef.current?.focus();
    },
  }));

  const processFiles = async (fileList) => {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;

    const problems = [];
    setErrors([]);
    setPendingBatches((n) => n + 1);

    const items = await Promise.all(
      files.map(async (file) => {
        if (file.size > MAX_FILE_BYTES) {
          problems.push(`${file.name} is larger than ${MAX_FILE_MB} MB and was not added.`);
          return null;
        }
        if (file.size === 0) {
          problems.push(`${file.name} is empty and was not added.`);
          return null;
        }
        try {
          return await toAttachment(file);
        } catch (err) {
          console.error("Error processing file:", err);
          problems.push(`${file.name} could not be read.`);
          return null;
        }
      })
    );

    const next = [...attachmentsRef.current];
    let total = next.reduce((sum, att) => sum + encodedLength(att), 0);
    let isOverCount = false;
    for (const item of items.filter(Boolean)) {
      if (next.length >= MAX_FILES) {
        isOverCount = true;
      } else if (total + encodedLength(item) > MAX_TOTAL_CHARS) {
        problems.push(`${item.name} was not added. The files are too large to send together.`);
      } else {
        total += encodedLength(item);
        next.push(item);
      }
    }
    if (isOverCount) problems.push(`You can attach up to ${MAX_FILES} files to a message.`);

    updateAttachments(next);
    if (problems.length > 0) setErrors((prev) => [...prev, ...problems]);
    setPendingBatches((n) => n - 1);
  };

  const handleFileSelect = (e) => {
    processFiles(e.target.files);
    e.target.value = "";
  };

  const removeAttachment = (id) => {
    updateAttachments(attachmentsRef.current.filter((a) => a.id !== id));
    setErrors([]);
    textareaRef.current?.focus();
  };

  // Drag and drop of files; dragged text keeps the browser's default behaviour
  const handleDragEnter = (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragCounterRef.current += 1;
    setIsDragging(true);
  };

  const handleDragOver = (e) => {
    if (hasFiles(e)) e.preventDefault();
  };

  const handleDragLeave = (e) => {
    if (!hasFiles(e)) return;
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) setIsDragging(false);
  };

  const handleDrop = (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragCounterRef.current = 0;
    setIsDragging(false);
    processFiles(e.dataTransfer.files);
  };

  // Pasted screenshots and copied files
  const handlePaste = (e) => {
    const files = Array.from(e.clipboardData?.items || [])
      .filter((item) => item.kind === "file")
      .map((item) => item.getAsFile())
      .filter(Boolean);

    if (files.length > 0) {
      e.preventDefault();
      processFiles(files);
    }
  };

  const canSend =
    (input.trim().length > 0 || attachments.length > 0) && !isLoading && !isProcessing;

  const handleSubmit = (e) => {
    e?.preventDefault();
    if (!canSend) return;
    onSendMessage(input.trim(), attachments);
    setInput("");
    updateAttachments([]);
    setErrors([]);
    lastFillRef.current = "";
  };

  const handleKeyDown = (e) => {
    // 229: Safari reports the Enter that ends an IME composition this way
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  let placeholder = isHome ? "Ask a question or attach a file" : "Write a message";
  if (attachments.length > 0) placeholder = "Add a question about the attached files";

  let status = "";
  if (isDragging) status = "Drop files to attach them";
  else if (isProcessing) status = "Preparing files";

  return (
    <form
      ref={formRef}
      className={`nx-input${isHome ? " nx-input--home" : ""}${isDragging ? " nx-input--drag" : ""}`}
      onSubmit={handleSubmit}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {errors.length > 0 && (
        <div className="nx-input-errors" role="alert">
          <ul>
            {errors.map((error, idx) => (
              <li key={idx}>{error}</li>
            ))}
          </ul>
          <button
            type="button"
            className="nx-icon-btn"
            onClick={() => {
              setErrors([]);
              textareaRef.current?.focus();
            }}
            title="Dismiss"
            aria-label="Dismiss"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      )}

      {attachments.length > 0 && (
        <ul className="nx-input-tray" aria-label="Attached files">
          {attachments.map((att) => (
            <li key={att.id} className="nx-input-chip">
              <FileInfo file={att} showThumb />
              <button
                type="button"
                className="nx-icon-btn"
                onClick={() => removeAttachment(att.id)}
                title="Remove"
                aria-label={`Remove ${att.name}`}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="nx-input-status" role="status">
        {status}
      </div>

      <div className="nx-input-row">
        <label htmlFor={fieldId} className="nx-sr-only">
          Message
        </label>
        <textarea
          ref={textareaRef}
          id={fieldId}
          className="nx-input-field"
          rows={1}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          placeholder={placeholder}
          disabled={isLoading}
        />

        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          accept={ACCEPT}
          onChange={handleFileSelect}
        />
        <button
          type="button"
          className="nx-icon-btn"
          onClick={() => fileInputRef.current?.click()}
          title="Attach files"
          aria-label="Attach files"
        >
          <Paperclip size={18} aria-hidden="true" />
        </button>

        <button
          type="submit"
          className="nx-btn nx-btn--primary nx-input-send"
          disabled={!canSend}
          title="Send message"
          aria-label="Send message"
        >
          <ArrowUp size={18} aria-hidden="true" />
        </button>
      </div>
    </form>
  );
}
