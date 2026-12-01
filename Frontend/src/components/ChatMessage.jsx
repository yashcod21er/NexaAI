import { Suspense, lazy, memo, useState, useEffect, useRef } from "react";
import { Copy, Check, RotateCcw, X } from "lucide-react";
import NexaLogo from "./NexaLogo";
import PlainText from "./PlainText";
import { FileInfo } from "./ChatInput";
import { loadMarkdown } from "../services/chunks";

// Falls back to plain text if the chunk cannot be fetched
const MarkdownContent = lazy(() =>
  loadMarkdown().catch(() => ({ default: PlainText }))
);

/**
 * Custom hook to type out theory character-by-character while displaying code blocks instantly
 */
function useTheoryTypewriter(fullText, isStreaming) {
  const [everStreamed, setEverStreamed] = useState(Boolean(isStreaming));
  const [prevStreaming, setPrevStreaming] = useState(Boolean(isStreaming));
  if (isStreaming !== prevStreaming) {
    setPrevStreaming(Boolean(isStreaming));
    if (isStreaming) {
      setEverStreamed(true);
    }
  }

  const [displayedText, setDisplayedText] = useState(() =>
    isStreaming ? "" : fullText
  );
  const displayedLengthRef = useRef(isStreaming ? 0 : fullText.length);
  const fullTextRef = useRef(fullText);

  useEffect(() => {
    fullTextRef.current = fullText;
  }, [fullText]);

  const [isTyping, setIsTyping] = useState(Boolean(isStreaming));

  useEffect(() => {
    // If not a newly streamed message, show full text immediately without typewriter
    if (!everStreamed) {
      return;
    }

    let timer = null;

    const advance = () => {
      const target = fullTextRef.current;
      const currentLen = displayedLengthRef.current;

      if (currentLen >= target.length) {
        if (!isStreaming) {
          setIsTyping(false);
        }
        return;
      }

      setIsTyping(true);

      // Check if we are currently inside or about to enter a code block
      const textBefore = target.slice(0, currentLen);
      const codeBlockCount = (textBefore.match(/```/g) || []).length;
      const isInsideCode = codeBlockCount % 2 === 1;
      const startsCodeNow = target.slice(currentLen).startsWith("```");

      let nextLen;

      if (isInsideCode || startsCodeNow) {
        // CODE BLOCK: NO character-by-character delay!
        // Immediately reveal the whole code block at once
        const searchFrom = startsCodeNow ? currentLen + 3 : currentLen;
        const closingTriple = target.indexOf("```", searchFrom);

        if (closingTriple !== -1) {
          nextLen = closingTriple + 3; // Jump past completed code block
        } else {
          nextLen = target.length; // Code block in progress: show all code received so far
        }
      } else {
        // THEORY: Smooth character-by-character typewriter effect
        const backlog = target.length - currentLen;
        // Dynamic speed adjustment if backend stream is far ahead
        const step = backlog > 80 ? 3 : backlog > 40 ? 2 : 1;
        nextLen = Math.min(currentLen + step, target.length);
      }

      displayedLengthRef.current = nextLen;
      setDisplayedText(target.slice(0, nextLen));

      if (nextLen < target.length || isStreaming) {
        timer = setTimeout(advance, 14); // 14ms delay per theory character
      } else {
        setIsTyping(false);
      }
    };

    advance();

    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [fullText, isStreaming, everStreamed]);

  const outputText = everStreamed ? displayedText : fullText;
  return { outputText, isTyping: isTyping || isStreaming };
}

export function CopyButton({ text, label, showLabel = false }) {
  const [status, setStatus] = useState("idle"); // "idle" | "copied" | "failed"
  const timerRef = useRef(null);

  useEffect(() => () => clearTimeout(timerRef.current), []);

  const handleCopy = async () => {
    let next = "copied";
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      next = "failed"; // Permission denied, or not a secure context
    }
    setStatus(next);
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setStatus("idle"), 2000);
  };

  const currentLabel = { idle: label, copied: "Copied", failed: "Could not copy" }[status];

  return (
    <button
      type="button"
      className={showLabel ? "nx-msg-copy" : "nx-icon-btn"}
      onClick={handleCopy}
      title={currentLabel}
      aria-label={currentLabel}
    >
      {status === "copied" ? (
        <Check size={15} aria-hidden="true" />
      ) : status === "failed" ? (
        <X size={15} aria-hidden="true" />
      ) : (
        <Copy size={15} aria-hidden="true" />
      )}
      {showLabel && <span>{currentLabel}</span>}
    </button>
  );
}

// Native modal dialog: traps focus, closes on Escape and returns focus when closed
function ImagePreview({ image, onClose }) {
  const dialogRef = useRef(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog.open) dialog.showModal();
  }, []);

  const name = image.name || "Attached image";
  const close = () => dialogRef.current.close();

  return (
    <dialog
      ref={dialogRef}
      className="nx-msg-preview"
      aria-label={name}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) close(); // The backdrop
      }}
    >
      <div className="nx-msg-preview-inner">
        <div className="nx-msg-preview-bar">
          <span className="nx-msg-preview-name">{name}</span>
          <button type="button" className="nx-icon-btn" onClick={close} title="Close" aria-label="Close">
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <img src={image.dataUrl} alt={name} className="nx-msg-preview-img" />
      </div>
    </dialog>
  );
}

function UserMessage({ text, attachments }) {
  const [preview, setPreview] = useState(null);

  const images = attachments.filter((a) => a.isImage && a.dataUrl);
  const files = attachments.filter((a) => !(a.isImage && a.dataUrl));

  return (
    <article className="nx-msg nx-msg--user" aria-label="You">
      {images.length > 0 && (
        <ul className="nx-msg-images">
          {images.map((att, idx) => (
            <li key={att.id || idx}>
              <button
                type="button"
                className="nx-msg-image"
                onClick={() => setPreview(att)}
                aria-label={`View ${att.name || "attached image"}`}
              >
                <img src={att.dataUrl} alt="" />
              </button>
            </li>
          ))}
        </ul>
      )}

      {files.length > 0 && (
        <ul className="nx-msg-files">
          {files.map((att, idx) => (
            <li key={att.id || idx} className="nx-msg-file">
              <FileInfo file={att} />
            </li>
          ))}
        </ul>
      )}

      {text && <p className="nx-msg-user-text">{text}</p>}

      {preview && <ImagePreview image={preview} onClose={() => setPreview(null)} />}
    </article>
  );
}

function AssistantMessage({ text, isStreaming, onRegenerate }) {
  const { outputText, isTyping } = useTheoryTypewriter(text, isStreaming);

  return (
    <article className="nx-msg nx-msg--assistant" aria-label="NexaAI">
      <div className="nx-msg-author" aria-hidden="true">
        <NexaLogo size={18} showTile={false} glow={false} />
        <span>NexaAI</span>
      </div>

      {isTyping && !outputText ? (
        // Announced by the status region in ChatArea
        <div className="nx-msg-waiting" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
      ) : (
        <div className={`nx-msg-md ${isTyping ? "nx-msg-md--typing" : ""}`}>
          <Suspense fallback={<PlainText>{outputText}</PlainText>}>
            <MarkdownContent>{outputText}</MarkdownContent>
          </Suspense>
        </div>
      )}

      {!isTyping && text && (
        <div className="nx-msg-actions">
          <CopyButton text={text} label="Copy reply" />
          {onRegenerate && (
            <button
              type="button"
              className="nx-icon-btn"
              onClick={onRegenerate}
              title="Regenerate reply"
              aria-label="Regenerate reply"
            >
              <RotateCcw size={15} aria-hidden="true" />
            </button>
          )}
        </div>
      )}
    </article>
  );
}

function ChatMessage({ message, onRegenerate }) {
  const sender = (message.sender || message.role || "user").toLowerCase();
  const text = message.content || message.message || "";

  if (sender === "user") {
    return <UserMessage text={text} attachments={message.attachments || []} />;
  }
  return (
    <AssistantMessage
      text={text}
      isStreaming={Boolean(message.isStreaming)}
      onRegenerate={onRegenerate}
    />
  );
}

// Earlier messages do not re-render while a reply streams in
export default memo(ChatMessage);
