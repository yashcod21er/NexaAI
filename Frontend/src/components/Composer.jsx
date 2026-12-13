import { useEffect, useRef, useState } from "react";
import { ArrowUp, Brain, Code2, FileText, Paperclip, Square, X } from "lucide-react";
import { ACCEPTED_FILES, MAX_FILES, fitsInOneMessage, formatFileSize, toAttachment } from "../services/files";

const MODES = [
  { id: "reason", label: "Reason", icon: Brain, hint: "Think longer before answering. Slower, better for hard questions." },
  { id: "code", label: "Code", icon: Code2, hint: "Answer with complete code first, then a short explanation." },
];

const hasFiles = (e) => e.dataTransfer.types.includes("Files");

// `draft` lives in the parent, so a half-written message survives switching chats
export default function Composer({ draft, onDraftChange, modes, onModesChange, isReplying, onSend, onStop, inputRef }) {
  const { text, attachments } = draft;
  const [isReading, setIsReading] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [problem, setProblem] = useState("");
  const fileRef = useRef(null);
  const readingRef = useRef(0); // Files being read, also from an earlier drop or paste

  // Grow with the text, up to the max-height in the stylesheet
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [text, inputRef]);

  const addFiles = async (fileList) => {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;
    const room = Math.max(0, MAX_FILES - attachments.length - readingRef.current);
    const accepted = files.slice(0, room);
    const problems = files.length > room ? [`You can attach up to ${MAX_FILES} files.`] : [];
    readingRef.current += accepted.length;
    setIsReading(readingRef.current > 0);
    const results = await Promise.allSettled(accepted.map(toAttachment));
    readingRef.current -= accepted.length;
    setIsReading(readingRef.current > 0);

    const added = results.filter((r) => r.status === "fulfilled").map((r) => r.value);
    problems.push(...results.filter((r) => r.status === "rejected").map((r) => r.reason.message));
    setProblem(problems.join(" "));
    if (added.length > 0) onDraftChange((d) => ({ ...d, attachments: [...d.attachments, ...added] }));
    inputRef.current?.focus();
  };

  const canSend = (text.trim() || attachments.length > 0) && !isReplying && !isReading;

  const submit = () => {
    if (!canSend) return;
    if (!fitsInOneMessage(attachments)) {
      setProblem("These files are too large to send together. Remove one and try again.");
      return;
    }
    setProblem("");
    onSend(text.trim(), attachments);
  };

  const onKeyDown = (e) => {
    // isComposing: Enter is confirming a word in an input method (Hindi, Japanese, ...)
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
    // On a touch keyboard, Enter is the only way to start a new line
    if (window.matchMedia("(pointer: coarse)").matches) return;
    e.preventDefault();
    submit();
  };

  const onPaste = (e) => {
    const files = Array.from(e.clipboardData?.files || []);
    if (files.length === 0) return;
    e.preventDefault();
    addFiles(files);
  };

  return (
    <form
      className={`composer ${isDragging ? "is-dragging" : ""}`}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      onDragOver={(e) => {
        if (!hasFiles(e)) return; // Dragged text: the message box takes it
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setIsDragging(false);
      }}
      onDrop={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        setIsDragging(false);
        addFiles(e.dataTransfer?.files);
      }}
    >
      {(attachments.length > 0 || isReading) && (
        <ul className="composer__files">
          {attachments.map((file) => (
            <li key={file.id}>
              {file.isImage ? <img src={file.dataUrl} alt="" /> : <FileText size={18} aria-hidden="true" />}
              <span title={file.name}>{file.name}</span>
              <small>{formatFileSize(file.size)}</small>
              <button
                type="button"
                aria-label={`Remove ${file.name}`}
                onClick={() =>
                  onDraftChange((d) => ({ ...d, attachments: d.attachments.filter((a) => a.id !== file.id) }))
                }
              >
                <X size={14} />
              </button>
            </li>
          ))}
          {isReading && <li>Reading files</li>}
        </ul>
      )}

      <textarea
        ref={inputRef}
        rows={1}
        value={text}
        onChange={(e) => {
          const { value } = e.target;
          onDraftChange((d) => ({ ...d, text: value }));
        }}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        placeholder={attachments.length > 0 ? "Ask about your files" : "Write a message"}
        aria-label="Message"
      />

      <div className="composer__bar">
        <input
          ref={fileRef}
          type="file"
          multiple
          hidden
          accept={ACCEPTED_FILES}
          onChange={(e) => {
            // Copied first: clearing the field also empties its live file list
            const files = Array.from(e.target.files);
            e.target.value = "";
            addFiles(files);
          }}
        />
        <button
          type="button"
          className="icon-btn"
          data-attach
          onClick={() => fileRef.current?.click()}
          aria-label="Attach files"
          title="Attach images, PDF, Word, text or code files"
        >
          <Paperclip size={18} />
        </button>
        {MODES.map(({ id, label, icon: Icon, hint }) => (
          <button
            key={id}
            type="button"
            className="mode"
            aria-pressed={modes[id]}
            title={hint}
            onClick={() => onModesChange({ ...modes, [id]: !modes[id] })}
          >
            <Icon size={16} aria-hidden="true" />
            {label}
          </button>
        ))}
        {/* The keys keep them two buttons: as one, a click on Stop could end as a click on Send */}
        {isReplying ? (
          <button
            key="stop"
            type="button"
            className="send"
            onClick={(e) => {
              if (e.detail < 2) onStop(); // Not the second half of a double click on Send
            }}
            aria-label="Stop the reply"
            title="Stop the reply"
          >
            <Square size={13} fill="currentColor" />
          </button>
        ) : (
          <button key="send" type="submit" className="send" disabled={!canSend} aria-label="Send message" title="Send message">
            <ArrowUp size={18} />
          </button>
        )}
      </div>
      {problem && (
        <p className="composer__problem" role="alert">
          {problem}
        </p>
      )}
    </form>
  );
}
