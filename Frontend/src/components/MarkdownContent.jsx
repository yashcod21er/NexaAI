import { isValidElement } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { CopyButton } from "./ChatMessage";

const REMARK_PLUGINS = [remarkGfm];

// Fenced and indented code: <pre> always wraps a single <code> element
function CodeBlock({ children }) {
  const code = isValidElement(children) ? children.props : { children };
  const language = /language-(\S+)/.exec(code.className || "")?.[1];
  const text = String(code.children ?? "").replace(/\n$/, "");

  return (
    <div className="nx-msg-code">
      <div className="nx-msg-code-bar">
        <span className="nx-msg-code-lang">{language || "Code"}</span>
        <CopyButton text={text} label="Copy code" showLabel />
      </div>
      <pre
        className="nx-msg-code-pre"
        role="group"
        aria-label={language ? `${language} code` : "Code"}
        tabIndex={0}
      >
        <code>{text}</code>
      </pre>
    </div>
  );
}

function Table({ children }) {
  return (
    <div className="nx-msg-table" role="group" aria-label="Table" tabIndex={0}>
      <table>{children}</table>
    </div>
  );
}

function Link({ href, title, id, className, children, "aria-label": ariaLabel }) {
  const isInPage = href?.startsWith("#"); // Footnotes
  return (
    <a
      href={href}
      title={title}
      id={id}
      className={className}
      aria-label={ariaLabel}
      {...(isInPage ? {} : { target: "_blank", rel: "noopener noreferrer" })}
    >
      {children}
    </a>
  );
}

const COMPONENTS = { pre: CodeBlock, table: Table, a: Link };

export default function MarkdownContent({ children }) {
  return (
    <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={COMPONENTS}>
      {children}
    </ReactMarkdown>
  );
}
