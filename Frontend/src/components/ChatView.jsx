import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowDown, Check, ChevronDown, Copy, PanelLeft, Share, SquarePen } from "lucide-react";
import Composer from "./Composer";
import Message from "./Message";
import Shapes from "./Shapes";
import { useCopy } from "../services/clipboard";
import { MODELS } from "../services/models";

const STARTERS = [
  {
    title: "Summarise a file",
    detail: "PDF, Word, text or an image",
    text: "Summarise this file in five points.",
    attach: true,
  },
  {
    title: "Rewrite an email",
    detail: "Shorter and friendlier",
    text: "Rewrite this email so it is shorter and friendlier:\n\n",
  },
  {
    title: "Fix some code",
    detail: "Turns on Code",
    text: "Find the bug in this code and explain the fix:\n\n",
    modes: { reason: false, code: true },
  },
  {
    title: "Choose between two options",
    detail: "Turns on Reason",
    text: "Compare these two options and recommend one:\n\n1. \n2. ",
    modes: { reason: true, code: false },
  },
];

const canUseShareSheet = Boolean(navigator.share) && window.matchMedia("(pointer: coarse)").matches;

const isUser = (m) => (m.sender || m.role || "user").toLowerCase() === "user";

const toPlainText = (messages) =>
  messages
    .filter((m) => m.content || m.message)
    .map((m) => `${isUser(m) ? "You" : "NexaAI"}:\n${m.content || m.message}`)
    .join("\n\n");

function ModelMenu({ model, onSelect }) {
  const [isOpen, setIsOpen] = useState(false);
  const ref = useRef(null);
  const buttonRef = useRef(null);
  const current = MODELS.find((m) => m.id === model) || MODELS[0];

  useEffect(() => {
    if (!isOpen) return;
    const close = (e) => {
      if (e.type === "keydown" ? e.key !== "Escape" : ref.current?.contains(e.target)) return;
      if (e.type === "keydown") buttonRef.current?.focus();
      setIsOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [isOpen]);

  return (
    <div className="model" ref={ref}>
      <button
        ref={buttonRef}
        type="button"
        className="model__btn"
        onClick={() => setIsOpen(!isOpen)}
        aria-expanded={isOpen}
      >
        <span className="sr-only">Model: </span>
        {current.name}
        <ChevronDown size={15} aria-hidden="true" />
      </button>
      {isOpen && (
        <div className="menu menu--down">
          {MODELS.map((m) => (
            <button
              key={m.id}
              type="button"
              aria-pressed={m.id === current.id}
              onClick={() => {
                onSelect(m.id);
                buttonRef.current.focus(); // Before the focused item goes away
                setIsOpen(false);
              }}
            >
              <span className="menu__text">
                {m.name}
                <small>{m.detail}</small>
              </span>
              {m.id === current.id && <Check size={16} aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function ShareButton({ title, messages, disabled }) {
  const [status, copy] = useCopy();

  const share = () => {
    const text = toPlainText(messages);
    // Closing the share sheet rejects: there is nothing to report
    if (canUseShareSheet) navigator.share({ title, text }).catch(() => {});
    else copy(text);
  };

  const Icon = canUseShareSheet ? Share : status === "copied" ? Check : Copy;
  const label = canUseShareSheet
    ? "Share"
    : { idle: "Copy chat", copied: "Chat copied", failed: "Couldn’t copy" }[status];

  return (
    <button type="button" className="btn btn--quiet chat__share" onClick={share} disabled={disabled} aria-label={label}>
      <Icon size={16} aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}

export default function ChatView({
  title,
  messages,
  isLoading,
  isReplying,
  currentUser,
  isSidebarOpen,
  onOpenSidebar,
  onNewChat,
  onOpenAuth,
  model,
  onSelectModel,
  modes,
  onModesChange,
  draft,
  onDraftChange,
  onSend,
  onStop,
  onRegenerate,
}) {
  const scrollRef = useRef(null);
  const inputRef = useRef(null);
  const followRef = useRef(true); // Keep the newest text in view until the reader scrolls up
  const [isAway, setIsAway] = useState(false);
  const hasMessages = messages.length > 0;
  const isLongDraft = draft.attachments.length > 2 || draft.text.length > 200 || draft.text.split("\n").length > 4;
  const first = messages[0]; // Stays the same object for as long as the same chat is open
  const last = messages.at(-1);
  const firstName = currentUser?.name?.trim().split(/\s+/)[0];

  // For screen readers, which do not see the reply being written
  const replyStatus = isReplying
    ? last?.placeInLine > 0
      ? "Waiting in line for a reply" // Without the number, or every step forward is read out
      : "Writing a reply"
    : last?.isStreaming === false && !last.isError // Written in this visit, not loaded
      ? last.notice || "The reply is ready."
      : "";

  const toBottom = () => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  };

  const measure = () => {
    const el = scrollRef.current;
    if (!el) return;
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
    followRef.current = gap < 80;
    setIsAway(gap > 240);
  };

  // Another chat was opened: start at its newest message
  useLayoutEffect(() => {
    followRef.current = true;
  }, [first]);

  // Growing text moves the end away without a scroll event, so measure here too
  useLayoutEffect(() => {
    if (followRef.current) toBottom();
    measure();
  }, [messages]);

  // Sending the first message moves the message box, and the send button changes with each reply:
  // put the focus that was on them back in the message box
  const hadFocus = useRef(false);
  useEffect(() => {
    const lostFocus = hadFocus.current && document.activeElement === document.body;
    hadFocus.current = true;
    if (lostFocus && !window.matchMedia("(pointer: coarse)").matches) inputRef.current?.focus();
  }, [hasMessages, isReplying]);

  const send = (text, attachments) => {
    followRef.current = true;
    onSend(text, attachments);
  };

  const pickStarter = (starter) => {
    onDraftChange((d) => ({ ...d, text: starter.text }));
    if (starter.modes) onModesChange(starter.modes);
    const input = inputRef.current;
    input.focus();
    if (starter.attach) input.form.querySelector("[data-attach]").click();
  };

  const composer = (
    <Composer
      draft={draft}
      onDraftChange={onDraftChange}
      modes={modes}
      onModesChange={onModesChange}
      isReplying={isReplying}
      onSend={send}
      onStop={onStop}
      inputRef={inputRef}
    />
  );

  return (
    <main className="chat">
      <p className="sr-only" role="status">
        {replyStatus}
      </p>
      <header className="chat__head">
        {!isSidebarOpen && (
          <>
            <button type="button" className="icon-btn" onClick={onOpenSidebar} aria-label="Show chats">
              <PanelLeft size={18} />
            </button>
            <button type="button" className="icon-btn" onClick={onNewChat} aria-label="New chat">
              <SquarePen size={18} />
            </button>
          </>
        )}
        <ModelMenu model={model} onSelect={onSelectModel} />
        <p className="chat__title">{hasMessages && title}</p>
        {hasMessages && <ShareButton title={title} messages={messages} disabled={isLoading} />}
        {!currentUser && (
          <button type="button" className="btn" onClick={() => onOpenAuth("login")}>
            Log in
          </button>
        )}
      </header>

      {!hasMessages && isLoading && (
        <p className="chat__loading" role="status">
          Opening the chat
        </p>
      )}

      {!hasMessages && !isLoading && (
        <div className={`start ${isLongDraft ? "start--full" : ""}`}>
          <Shapes layout="start" />
          <div className="start__inner">
            <h1>What are you working on{firstName ? `, ${firstName}` : ""}?</h1>
            {composer}
            <ul className="starters">
              {STARTERS.map((starter) => (
                <li key={starter.title}>
                  <button type="button" onClick={() => pickStarter(starter)}>
                    <span>{starter.title}</span>
                    <small>{starter.detail}</small>
                  </button>
                </li>
              ))}
            </ul>
            <p className="chat__fine">NexaAI can make mistakes. Check important facts.</p>
          </div>
        </div>
      )}

      {hasMessages && (
        <>
          <div className="chat__scroll" ref={scrollRef} onScroll={measure}>
            <div className={`chat__column ${isLoading ? "is-loading" : ""}`}>
              {messages.map((message, i) => (
                <Message
                  key={message._id || i}
                  message={message}
                  onRegenerate={
                    message === last && i > 0 && !isReplying && !isUser(message) && !message.isLoadFailure
                      ? onRegenerate
                      : undefined
                  }
                />
              ))}
              {/* The page was closed before a reply was saved */}
              {!isReplying && !isLoading && isUser(last) && (
                <div className="msg msg--reply">
                  <p className="msg__notice">This message has no reply yet.</p>
                  <div className="msg__tools">
                    <button type="button" onClick={onRegenerate}>
                      Get a reply
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
          <div className="chat__dock">
            {isAway && (
              <button type="button" className="to-bottom" onClick={toBottom} aria-label="Go to the newest message">
                <ArrowDown size={18} />
              </button>
            )}
            {composer}
            <p className="chat__fine">NexaAI can make mistakes. Check important facts.</p>
          </div>
        </>
      )}
    </main>
  );
}
