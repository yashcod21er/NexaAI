import { isValidElement, memo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Check, Copy, FileText, RotateCcw } from "lucide-react";
import Dialog from "./Dialog";
import { useCopy } from "../services/clipboard";
import { formatFileSize } from "../services/files";

const copyLabel = { idle: "Copy", copied: "Copied", failed: "Couldn’t copy" };

// A fenced code block: its language, a copy button, and the code scrolling on its own
function CodeBlock({ children }) {
  const [status, copy] = useCopy();
  const code = isValidElement(children) ? children.props : {};
  const language = /language-([\w+#-]+)/.exec(code.className || "")?.[1];
  const text = String(code.children ?? "").replace(/\n$/, "");

  return (
    <div className="code">
      <div className="code__bar">
        <span>{language || "code"}</span>
        <button type="button" onClick={() => copy(text)}>
          {status === "copied" ? <Check size={14} /> : <Copy size={14} />}
          {copyLabel[status]}
        </button>
      </div>
      <pre tabIndex={0}>
        <code>{text}</code>
      </pre>
    </div>
  );
}

const markdownParts = {
  pre: CodeBlock,
  // `node` is react-markdown's own prop, not an HTML attribute
  a: ({ node, ...props }) =>
    // Footnotes link to a place in this page
    props.href?.startsWith("#") ? <a {...props} /> : <a {...props} target="_blank" rel="noreferrer" />,
  table: ({ node, ...props }) => (
    <div className="table-scroll">
      <table {...props} />
    </div>
  ),
};

function Attachments({ items }) {
  const [openImage, setOpenImage] = useState(null);
  return (
    <div className="attached">
      {items.map((item, i) =>
        item.isImage && item.dataUrl ? (
          <button key={item.id || i} type="button" className="attached__image" onClick={() => setOpenImage(item)}>
            <img src={item.dataUrl} alt={`Open ${item.name || "image"}`} />
          </button>
        ) : (
          <div key={item.id || i} className="attached__file">
            <FileText size={18} aria-hidden="true" />
            <span title={item.name}>{item.name}</span>
            <small>{formatFileSize(item.size)}</small>
          </div>
        )
      )}
      {openImage && (
        <Dialog title={openImage.name || "Image"} onClose={() => setOpenImage(null)} wide>
          <img className="image-full" src={openImage.dataUrl} alt={openImage.name || "Attached image"} />
        </Dialog>
      )}
    </div>
  );
}

// onRegenerate is passed to the last reply only, once it is finished
function Message({ message, onRegenerate }) {
  const [status, copy] = useCopy();
  const isUser = (message.sender || message.role || "user").toLowerCase() === "user";
  const text = message.content || message.message || "";

  if (isUser) {
    return (
      <article className="msg msg--user" aria-label="You">
        {message.attachments?.length > 0 && <Attachments items={message.attachments} />}
        {text && <p className="msg__bubble">{text}</p>}
      </article>
    );
  }

  return (
    <article className="msg msg--reply" aria-label="NexaAI" aria-busy={message.isStreaming || undefined}>
      {text && (
        <div className="prose">
          <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownParts}>
            {text}
          </ReactMarkdown>
        </div>
      )}

      {message.isStreaming && !text && (
        <p className="msg__waiting">
          {message.placeInLine > 0
            ? `You’re number ${message.placeInLine} in line. Many people are chatting right now`
            : message.isReasoning
              ? "Thinking it through"
              : "Writing a reply"}
        </p>
      )}

      {message.notice && (
        <p className={`msg__notice ${message.isError ? "is-error" : ""}`} role={message.isError ? "alert" : undefined}>
          {message.notice}
        </p>
      )}

      {!message.isStreaming && (
        <div className="msg__tools">
          {text && (
            <button type="button" onClick={() => copy(text)}>
              {status === "copied" ? <Check size={15} /> : <Copy size={15} />}
              {copyLabel[status]}
            </button>
          )}
          {onRegenerate && (
            <button type="button" onClick={onRegenerate}>
              <RotateCcw size={15} />
              {text ? "Write it again" : "Try again"}
            </button>
          )}
        </div>
      )}
    </article>
  );
}

// Only the reply being written re-renders while it streams
export default memo(Message);
