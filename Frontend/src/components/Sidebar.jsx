import { useEffect, useRef, useState } from "react";
import { LogOut, PanelLeft, Search, Settings, SquarePen, Trash2, X } from "lucide-react";
import Logo from "./Logo";

const idOf = (thread) => thread.threadId || thread._id;

const DAY = 24 * 60 * 60 * 1000;

// Splits threads (newest first) into Today, Yesterday, Last 7 days and Older
const groupByAge = (threads) => {
  const midnight = new Date().setHours(0, 0, 0, 0);
  const groups = [
    { label: "Today", from: midnight, items: [] },
    { label: "Yesterday", from: midnight - DAY, items: [] },
    { label: "Last 7 days", from: midnight - 7 * DAY, items: [] },
    { label: "Older", from: -Infinity, items: [] },
  ];
  for (const thread of threads) {
    const time = new Date(thread.updatedAt || thread.createdAt || Date.now()).getTime();
    groups.find((g) => time >= g.from)?.items.push(thread);
  }
  return groups.filter((g) => g.items.length > 0);
};

export default function Sidebar({
  threads,
  activeThreadId,
  replyingIds,
  isOpen,
  currentUser,
  onClose,
  onNewChat,
  onSelectThread,
  onDeleteThread,
  onOpenSettings,
  onOpenAuth,
  onLogout,
}) {
  const [query, setQuery] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const accountRef = useRef(null);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e) => {
      if (e.type === "keydown" ? e.key !== "Escape" : accountRef.current?.contains(e.target)) return;
      if (e.type === "keydown") accountRef.current?.querySelector(".account")?.focus();
      setMenuOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [menuOpen]);

  // Back to the button that opened the menu, before the focused item goes away
  const closeMenu = () => {
    accountRef.current.querySelector(".account").focus();
    setMenuOpen(false);
  };

  const search = query.trim().toLowerCase();
  const groups = groupByAge(
    search ? threads.filter((t) => (t.title || "").toLowerCase().includes(search)) : threads
  );
  const name = currentUser?.name?.trim() || currentUser?.email?.split("@")[0] || "Account";

  return (
    <>
      <div className={`scrim ${isOpen ? "is-open" : ""}`} onClick={onClose} />
      <aside className={`sidebar ${isOpen ? "is-open" : ""}`} inert={!isOpen} aria-label="Chats">
        <div className="sidebar__top">
          <a className="sidebar__home" href="/" aria-label="NexaAI website">
            <Logo size={22} withName />
          </a>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Hide chats">
            <PanelLeft size={18} />
          </button>
        </div>

        <button type="button" className="sidebar__new" onClick={onNewChat} title="New chat (Alt+N)">
          <SquarePen size={17} />
          New chat
        </button>

        {threads.length > 0 && (
          <div className="sidebar__search">
            <Search size={16} aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search chats"
              aria-label="Search chats"
            />
            {query && (
              <button type="button" onClick={() => setQuery("")} aria-label="Clear search">
                <X size={14} />
              </button>
            )}
          </div>
        )}

        <nav className="sidebar__list" aria-label="Chat history">
          {threads.length === 0 && (
            <p className="sidebar__empty">
              {currentUser ? "Your chats will be listed here." : "Chats from this visit will be listed here."}
            </p>
          )}
          {threads.length > 0 && groups.length === 0 && (
            <p className="sidebar__empty">No chat titles match “{query.trim()}”.</p>
          )}
          {groups.map((group) => (
            <section key={group.label}>
              <h2 className="sidebar__label">{group.label}</h2>
              <ul>
                {group.items.map((thread) => {
                  const id = idOf(thread);
                  const title = thread.title || "New chat";
                  const isReplying = replyingIds.includes(id);
                  return (
                    <li key={id} className={`thread ${id === activeThreadId ? "is-active" : ""}`}>
                      <button
                        type="button"
                        className="thread__open"
                        onClick={() => onSelectThread(id)}
                        aria-current={id === activeThreadId ? "page" : undefined}
                        title={title}
                      >
                        <span>{title}</span>
                        {isReplying && <i className="thread__dot" role="img" aria-label="Writing a reply" />}
                      </button>
                      <button
                        type="button"
                        className="thread__delete"
                        onClick={() => onDeleteThread(thread)}
                        aria-label={`Delete “${title}”`}
                      >
                        <Trash2 size={15} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </nav>

        <div className="sidebar__foot" ref={accountRef}>
          {currentUser ? (
            <>
              {menuOpen && (
                <div className="menu menu--up">
                  <p className="menu__note">{currentUser.email}</p>
                  <button
                    type="button"
                    onClick={() => {
                      closeMenu();
                      onOpenSettings();
                    }}
                  >
                    <Settings size={16} />
                    Settings
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      closeMenu();
                      onLogout();
                    }}
                  >
                    <LogOut size={16} />
                    Log out
                  </button>
                </div>
              )}
              <button
                type="button"
                className="account"
                onClick={() => setMenuOpen(!menuOpen)}
                aria-expanded={menuOpen}
              >
                <span className="avatar" aria-hidden="true">
                  {name.charAt(0).toUpperCase()}
                </span>
                <span className="account__name">{name}</span>
              </button>
            </>
          ) : (
            <>
              <p className="sidebar__guest">Guest chats leave this list when you close the page. Sign up to keep them.</p>
              <div className="sidebar__auth">
                <button type="button" className="btn btn--primary" onClick={() => onOpenAuth("signup")}>
                  Sign up
                </button>
                <button type="button" className="btn" onClick={() => onOpenAuth("login")}>
                  Log in
                </button>
                <button type="button" className="icon-btn" onClick={onOpenSettings} aria-label="Settings">
                  <Settings size={18} />
                </button>
              </div>
            </>
          )}
        </div>
      </aside>
    </>
  );
}
