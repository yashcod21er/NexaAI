import { useRef, useEffect, useId, useLayoutEffect, useState } from "react";
import { ArrowDown, Check, ChevronDown, PanelLeft, SquarePen } from "lucide-react";
import ChatMessage from "./ChatMessage";
import ChatInput from "./ChatInput";
import "../styles/chat.css";

const MODELS = [
  { id: "nexa-4", name: "NexaAI", desc: "Best for most questions" },
  { id: "gemini-3.6", name: "Gemini 3.6 Flash", desc: "Tries Gemini 3.6 Flash first" },
];

// Each needs the user's own content, so it fills the composer instead of sending
const STARTERS = [
  {
    title: "Summarise a document",
    hint: "Attach a PDF, Word or text file",
    text: "Summarise the attached document in a few bullet points, then list anything I need to act on.",
  },
  {
    title: "Review my resume",
    hint: "Attach it and name the role",
    text: "Review the attached resume. Point out what is unclear or missing and suggest specific edits. I am applying for: ",
  },
  {
    title: "Draft an email",
    hint: "Say who it is for and what it should cover",
    text: "Draft a short, polite email.\nIt is for: \nIt should say: ",
  },
  {
    title: "Explain or fix code",
    hint: "Paste the code below the prompt",
    text: "Explain what this code does and fix any bugs you find:\n\n",
  },
];

function ModelMenu({ currentModel, onSelectModel }) {
  const [isOpen, setIsOpen] = useState(false);
  const rootRef = useRef(null);
  const buttonRef = useRef(null);
  const menuRef = useRef(null);
  const menuId = useId();

  const selected = MODELS.find((m) => m.id === currentModel) || MODELS[0];

  const close = () => {
    setIsOpen(false);
    buttonRef.current?.focus();
  };

  useEffect(() => {
    if (!isOpen) return;
    menuRef.current.querySelector('[aria-checked="true"]')?.focus();

    const handlePointerDown = (e) => {
      if (!rootRef.current?.contains(e.target)) setIsOpen(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [isOpen]);

  const handleButtonKeyDown = (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setIsOpen(true);
    }
  };

  const handleMenuKeyDown = (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
      return;
    }
    if (e.key === "Tab") {
      close(); // The browser then moves focus on from the button
      return;
    }
    const items = [...menuRef.current.querySelectorAll('[role="menuitemradio"]')];
    const current = items.indexOf(document.activeElement);
    const last = items.length - 1;
    const target = {
      ArrowDown: current === last ? 0 : current + 1,
      ArrowUp: current <= 0 ? last : current - 1,
      Home: 0,
      End: last,
    }[e.key];
    if (target === undefined) return;
    e.preventDefault();
    items[target].focus();
  };

  return (
    <div className="nx-chat-model" ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className="nx-chat-model-btn"
        aria-label={`Model: ${selected.name}`}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-controls={isOpen ? menuId : undefined}
        onClick={() => setIsOpen(!isOpen)}
        onKeyDown={handleButtonKeyDown}
      >
        <span className="nx-chat-model-name">{selected.name}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>

      {isOpen && (
        <div
          ref={menuRef}
          id={menuId}
          className="nx-chat-model-menu"
          role="menu"
          aria-label="Model"
          onKeyDown={handleMenuKeyDown}
        >
          {MODELS.map((model) => (
            <button
              key={model.id}
              type="button"
              role="menuitemradio"
              aria-checked={model.id === selected.id}
              tabIndex={-1}
              className="nx-chat-model-item"
              onClick={() => {
                onSelectModel?.(model.id);
                close();
              }}
            >
              <span className="nx-chat-model-item-text">
                <span className="nx-chat-model-item-name">{model.name}</span>
                <span className="nx-chat-model-item-desc">{model.desc}</span>
              </span>
              {model.id === selected.id && <Check size={16} aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// Scrollable message list that follows new content until the user scrolls up
function MessageList({ thread, messages, isLoading, onSendMessage }) {
  const scrollRef = useRef(null);
  const contentRef = useRef(null);
  const isFollowingRef = useRef(true);
  const lastTopRef = useRef(0);
  const [showJump, setShowJump] = useState(false);

  const scrollToEnd = () => {
    isFollowingRef.current = true;
    scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  };

  // A sent message or another conversation always starts at the end
  const listKey = `${thread?.threadId || ""}|${messages[0]?._id || ""}|${messages.length}`;
  useLayoutEffect(() => {
    scrollToEnd();
  }, [listKey]);

  // Follows every height change: streamed text, images, code blocks, the on-screen keyboard
  useEffect(() => {
    const observer = new ResizeObserver(() => {
      if (isFollowingRef.current) scrollToEnd();
    });
    observer.observe(scrollRef.current);
    observer.observe(contentRef.current);
    return () => observer.disconnect();
  }, []);

  const handleScroll = () => {
    const el = scrollRef.current;
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
    const movedUp = el.scrollTop < lastTopRef.current - 1;
    lastTopRef.current = el.scrollTop;

    if (gap <= 2) isFollowingRef.current = true;
    else if (movedUp) isFollowingRef.current = false;
    else if (gap <= 32) isFollowingRef.current = true;

    setShowJump(!isFollowingRef.current && gap > 120);
  };

  // Resends the message the last reply answers, with its attachments
  const lastIndex = messages.length - 1;
  const source = messages.findLast((msg) => (msg.sender || msg.role) === "user");
  const canRegenerate =
    !isLoading && source && source !== messages[lastIndex] &&
    Boolean(source.content || source.message || source.attachments?.length);
  const regenerate = () =>
    onSendMessage(source.content || source.message || "", source.attachments || []);

  return (
    <div className="nx-chat-log">
      <div
        ref={scrollRef}
        className="nx-chat-scroll"
        role="region"
        aria-label="Conversation"
        tabIndex={0}
        onScroll={handleScroll}
      >
        <div ref={contentRef} className="nx-chat-column nx-chat-messages">
          {messages.map((msg, idx) => (
            <ChatMessage
              key={msg._id || idx}
              message={msg}
              onRegenerate={idx === lastIndex && canRegenerate ? regenerate : null}
            />
          ))}
        </div>
      </div>

      {showJump && (
        <div className="nx-chat-column nx-chat-jump">
          <button
            type="button"
            className="nx-icon-btn"
            onClick={() => {
              scrollToEnd();
              scrollRef.current.focus({ preventScroll: true }); // This button disappears
            }}
            title="Go to the latest message"
            aria-label="Go to the latest message"
          >
            <ArrowDown size={18} aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}

export default function ChatArea({
  thread,
  messages = [],
  isLoading = false,
  onSendMessage,
  onNewChat,
  isSidebarOpen,
  onToggleSidebar,
  currentModel = "nexa-4",
  onSelectModel,
  currentUser,
  onOpenAuth,
}) {
  const inputRef = useRef(null);
  const hasMessages = messages.length > 0;
  const isReplying = isLoading && Boolean(messages.at(-1)?.isStreaming);

  // Drop the unsent draft when the user logs out
  const userId = currentUser?.userId || null;
  const [session, setSession] = useState({ userId, draftKey: 0 });
  if (session.userId !== userId) {
    const isLogout = session.userId && !hasMessages;
    setSession({ userId, draftKey: session.draftKey + (isLogout ? 1 : 0) });
  }

  let status = "";
  if (isReplying) status = "NexaAI is replying";
  else if (isLoading) status = "Loading";
  else if (messages.at(-1)?.isStreaming === false) status = "Reply finished";

  return (
    <main className="nx-chat">
      <header className="nx-chat-header">
        <div className="nx-chat-header-group nx-chat-header-group--start">
          {!isSidebarOpen && (
            <>
              <button
                type="button"
                className="nx-icon-btn"
                onClick={onToggleSidebar}
                title="Open sidebar"
                aria-label="Open sidebar"
              >
                <PanelLeft size={18} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="nx-icon-btn"
                onClick={onNewChat}
                title="New chat"
                aria-label="New chat"
              >
                <SquarePen size={18} aria-hidden="true" />
              </button>
            </>
          )}
          <ModelMenu currentModel={currentModel} onSelectModel={onSelectModel} />
        </div>

        <div className="nx-chat-header-group">
          {currentUser ? (
            <span
              className="nx-avatar"
              role="img"
              aria-label={`Logged in as ${currentUser.name || currentUser.email || "user"}`}
              title={[currentUser.name, currentUser.email].filter(Boolean).join(", ")}
            >
              {currentUser.name ? currentUser.name.charAt(0).toUpperCase() : "U"}
            </span>
          ) : (
            <>
              <button
                type="button"
                className="nx-btn nx-btn--secondary"
                onClick={() => onOpenAuth?.("login")}
              >
                Log in
              </button>
              <button
                type="button"
                className="nx-btn nx-btn--primary"
                onClick={() => onOpenAuth?.("signup")}
              >
                Sign up
              </button>
            </>
          )}
        </div>
      </header>

      <div className={`nx-chat-body ${hasMessages ? "" : "nx-chat-body--empty"}`}>
        {hasMessages ? (
          <>
            <h1 className="nx-sr-only">{thread?.title || "Conversation"}</h1>
            <MessageList
              thread={thread}
              messages={messages}
              isLoading={isLoading}
              onSendMessage={onSendMessage}
            />
          </>
        ) : (
          <div className="nx-chat-column nx-chat-intro">
            <h1>What are you working on?</h1>
          </div>
        )}

        {hasMessages && isLoading && !isReplying && (
          <p className="nx-chat-column nx-chat-note">Loading…</p>
        )}

        {/* One composer for both layouts, so a draft survives switching between them */}
        <div className="nx-chat-column nx-chat-composer">
          <ChatInput
            key={session.draftKey}
            ref={inputRef}
            onSendMessage={onSendMessage}
            isLoading={isLoading}
            isHome={!hasMessages}
          />
        </div>

        {!hasMessages && (
          <div className="nx-chat-column nx-chat-starters">
            {isLoading ? (
              <p className="nx-chat-loading">Loading…</p>
            ) : (
              <ul>
                {STARTERS.map((starter) => (
                  <li key={starter.title}>
                    <button
                      type="button"
                      className="nx-chat-starter"
                      onClick={() => inputRef.current?.fill(starter.text)}
                    >
                      <span className="nx-chat-starter-title">{starter.title}</span>
                      <span className="nx-chat-starter-hint">{starter.hint}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <p className="nx-chat-column nx-chat-note">
          NexaAI can make mistakes. Check important information.
        </p>
      </div>

      <div className="nx-sr-only" role="status">
        {status}
      </div>
    </main>
  );
}
