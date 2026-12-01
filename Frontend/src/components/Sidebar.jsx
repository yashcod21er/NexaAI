import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import {
  ChevronsUpDown,
  LogOut,
  PanelLeftClose,
  Search,
  Settings,
  SquarePen,
  Trash2,
  User,
  X,
} from "lucide-react";
import NexaLogo from "./NexaLogo";
import "../styles/sidebar.css";

const SIDEBAR_ID = "nx-sidebar";

// Same breakpoint as the auto-close checks in App.jsx
const DRAWER_QUERY = "(max-width: 768px)";

const subscribeToDrawer = (onChange) => {
  const query = window.matchMedia(DRAWER_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};

const useIsDrawer = () =>
  useSyncExternalStore(subscribeToDrawer, () => window.matchMedia(DRAWER_QUERY).matches);

const threadIdOf = (thread) => thread.threadId || thread._id;

const groupByDate = (threads) => {
  const now = new Date();
  const startOfDay = (daysAgo) =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo);

  const groups = [
    { label: "Today", since: startOfDay(0), items: [] },
    { label: "Yesterday", since: startOfDay(1), items: [] },
    { label: "Previous 7 days", since: startOfDay(7), items: [] },
    { label: "Older", items: [] },
  ];

  for (const thread of threads) {
    const updatedAt = new Date(thread.updatedAt || thread.createdAt || now);
    groups.find(({ since }) => !since || updatedAt >= since).items.push(thread);
  }
  return groups.filter(({ items }) => items.length > 0);
};

// Accounts without a real name are shown by the first part of their email
const getDisplayName = ({ name, email }) => {
  const trimmed = name?.trim();
  if (trimmed && !trimmed.includes("@")) return trimmed;
  const localPart = (trimmed || email || "").split("@")[0];
  return localPart ? localPart.charAt(0).toUpperCase() + localPart.slice(1) : "User";
};

// `confirm` is null | "ask" | "busy" | "failed"
function ThreadRow({ title, isActive, confirm, onSelect, onAsk, onCancel, onConfirm }) {
  const deleteRef = useRef(null);
  const wasConfirming = useRef(false);
  const titleId = useId();

  // Cancelling removes the focused button, so put focus back where it came from
  useEffect(() => {
    const focusLost = document.activeElement === document.body;
    if (wasConfirming.current && !confirm && focusLost) deleteRef.current?.focus();
    wasConfirming.current = Boolean(confirm);
  }, [confirm]);

  if (!confirm) {
    return (
      <li className={`nx-side-row ${isActive ? "nx-side-row--active" : ""}`}>
        <button
          type="button"
          className="nx-side-thread"
          onClick={onSelect}
          aria-current={isActive ? "true" : undefined}
          title={title}
        >
          {title}
        </button>
        <button
          ref={deleteRef}
          type="button"
          className="nx-icon-btn nx-side-delete"
          onClick={onAsk}
          aria-label={`Delete chat: ${title}`}
          title="Delete chat"
        >
          <Trash2 size={15} aria-hidden="true" />
        </button>
      </li>
    );
  }

  return (
    <li>
      <div
        className="nx-side-confirm"
        role="group"
        aria-labelledby={titleId}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.stopPropagation();
          onCancel();
        }}
      >
        <div id={titleId}>
          <p className="nx-side-confirm-title">{title}</p>
          <p className="nx-side-confirm-text" role={confirm === "ask" ? undefined : "status"}>
            {confirm === "ask" && "Delete this chat? This can’t be undone."}
            {confirm === "busy" && "Deleting…"}
            {confirm === "failed" && "This chat couldn’t be deleted."}
          </p>
        </div>
        {confirm !== "busy" && (
          <div className="nx-side-confirm-actions">
            <button type="button" className="nx-btn nx-btn--secondary" onClick={onCancel} autoFocus>
              Cancel
            </button>
            <button type="button" className="nx-btn nx-btn--danger" onClick={onConfirm}>
              {confirm === "failed" ? "Try again" : "Delete"}
            </button>
          </div>
        )}
      </div>
    </li>
  );
}

function AccountMenu({ user, onOpenSettings, onLogout }) {
  const [isOpen, setIsOpen] = useState(false);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const menuId = useId();

  const displayName = getDisplayName(user);

  useEffect(() => {
    if (!isOpen) return;
    menuRef.current?.querySelector("[role=menuitem]")?.focus();

    const handlePointerDown = (e) => {
      if (!rootRef.current?.contains(e.target)) setIsOpen(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [isOpen]);

  // Focus the trigger first: the dialog that opens next returns focus to it
  const choose = (action) => {
    triggerRef.current?.focus();
    setIsOpen(false);
    action();
  };

  const handleMenuKeyDown = (e) => {
    if (e.key === "Tab") {
      triggerRef.current?.focus(); // Tab then moves on from the trigger
      setIsOpen(false);
      return;
    }
    const items = [...menuRef.current.querySelectorAll("[role=menuitem]")];
    const index = items.indexOf(document.activeElement);
    const next = {
      ArrowDown: (index + 1) % items.length,
      ArrowUp: (index - 1 + items.length) % items.length,
      Home: 0,
      End: items.length - 1,
    }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    items[next].focus();
  };

  return (
    <div
      ref={rootRef}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !isOpen) return;
        e.stopPropagation();
        triggerRef.current?.focus();
        setIsOpen(false);
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        className="nx-side-account"
        onClick={() => setIsOpen(!isOpen)}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-controls={isOpen ? menuId : undefined}
      >
        <span className="nx-avatar" aria-hidden="true">
          {displayName.charAt(0).toUpperCase()}
        </span>
        <span className="nx-side-who">
          <span className="nx-side-name">{displayName}</span>
          {user.email && (
            <span className="nx-side-detail" title={user.email}>
              {user.email}
            </span>
          )}
        </span>
        <ChevronsUpDown size={16} aria-hidden="true" />
      </button>

      {isOpen && (
        <div
          ref={menuRef}
          id={menuId}
          className="nx-side-menu"
          role="menu"
          aria-label="Account"
          onKeyDown={handleMenuKeyDown}
        >
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            className="nx-side-menu-item"
            onClick={() => choose(onOpenSettings)}
          >
            <Settings size={16} aria-hidden="true" />
            Settings
          </button>
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            className="nx-side-menu-item"
            onClick={() => choose(onLogout)}
          >
            <LogOut size={16} aria-hidden="true" />
            Log out
          </button>
        </div>
      )}
    </div>
  );
}

// The app starts as offline until its first health check answers: wait before saying so
function OfflineNote() {
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setIsVisible(true), 3000);
    return () => clearTimeout(timer);
  }, []);

  return (
    <div role="status">{isVisible && <p className="nx-side-offline">Offline</p>}</div>
  );
}

export default function Sidebar({
  threads = [],
  activeThreadId,
  onSelectThread,
  onNewChat,
  onDeleteThread,
  isOpen,
  onToggleSidebar,
  backendOnline,
  onOpenSettings,
  currentUser,
  onOpenAuth,
  onLogout,
}) {
  const [searchQuery, setSearchQuery] = useState("");
  const [pendingDelete, setPendingDelete] = useState(null); // { id, status }
  const isDrawer = useIsDrawer();
  const panelRef = useRef(null);
  const closeRef = useRef(null);
  const searchRef = useRef(null);
  const listRef = useRef(null);
  const wasOpen = useRef(isOpen);
  const headingId = useId();

  const query = searchQuery.trim();
  const groups = groupByDate(
    query
      ? threads.filter((t) => (t.title || "").toLowerCase().includes(query.toLowerCase()))
      : threads
  );

  // Opening the drawer takes focus; closing hands it to the button that reopens it
  useEffect(() => {
    if (wasOpen.current === isOpen) return;
    wasOpen.current = isOpen;

    if (isOpen) {
      if (isDrawer) closeRef.current?.focus();
      return;
    }
    const active = document.activeElement;
    if (active !== document.body && !panelRef.current?.contains(active)) return;
    document
      .querySelector(`[aria-controls="${SIDEBAR_ID}"], button[aria-label="Open sidebar"]`)
      ?.focus();
  }, [isOpen, isDrawer]);

  useEffect(() => {
    if (!isOpen || !isDrawer) return;
    const handleKeyDown = (e) => {
      const active = document.activeElement;
      const isOurs = active === document.body || panelRef.current?.contains(active);
      if (e.key === "Escape" && isOurs) onToggleSidebar();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, isDrawer, onToggleSidebar]);

  // Keep Tab inside the drawer
  const handlePanelKeyDown = (e) => {
    if (!isDrawer || e.key !== "Tab") return;
    const stops = [...panelRef.current.querySelectorAll("button:not(:disabled), input")].filter(
      (el) => el.tabIndex >= 0
    );
    const first = stops[0];
    const last = stops[stops.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const handleSelect = (id) => {
    if (isDrawer && id === activeThreadId) onToggleSidebar(); // Already on screen
    else onSelectThread(id);
  };

  const handleConfirmDelete = async (id) => {
    listRef.current?.focus(); // The confirm buttons are about to go away
    setPendingDelete({ id, status: "busy" });
    await onDeleteThread(id);
    // Only visible if the chat is still listed, which means deleting it failed
    setPendingDelete((prev) => (prev?.id === id ? { id, status: "failed" } : prev));
  };

  const cancelDelete = () => setPendingDelete(null);

  const handleLogIn = () => {
    if (isDrawer) onToggleSidebar();
    onOpenAuth?.("login");
  };

  return (
    <>
      <div
        className={`nx-side-backdrop ${isOpen ? "nx-side-backdrop--open" : ""}`}
        onClick={onToggleSidebar}
        aria-hidden="true"
      />

      <div
        ref={panelRef}
        id={SIDEBAR_ID}
        className={`nx-side ${isOpen ? "nx-side--open" : ""}`}
        role={isDrawer ? "dialog" : "complementary"}
        aria-modal={isDrawer ? "true" : undefined}
        aria-label="Chats"
        onKeyDown={handlePanelKeyDown}
      >
        <div className="nx-side-header">
          <NexaLogo size={24} showText showTile={false} />
          <button
            ref={closeRef}
            type="button"
            className="nx-icon-btn"
            onClick={onToggleSidebar}
            aria-label="Close sidebar"
            title="Close sidebar"
          >
            <PanelLeftClose size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="nx-side-tools">
          <button
            type="button"
            className="nx-btn nx-btn--secondary nx-side-new"
            onClick={onNewChat}
            aria-keyshortcuts="Alt+N"
          >
            <SquarePen size={16} aria-hidden="true" />
            New chat
            <kbd className="nx-side-kbd" aria-hidden="true">
              Alt+N
            </kbd>
          </button>

          <div className="nx-side-search">
            <Search size={16} aria-hidden="true" />
            <input
              ref={searchRef}
              type="search"
              className="nx-side-search-input"
              placeholder="Search chats"
              aria-label="Search chats"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Escape" || !searchQuery) return;
                e.stopPropagation();
                setSearchQuery("");
              }}
            />
            {searchQuery && (
              <button
                type="button"
                className="nx-icon-btn nx-side-search-clear"
                onClick={() => {
                  setSearchQuery("");
                  searchRef.current?.focus();
                }}
                aria-label="Clear search"
              >
                <X size={15} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        <nav ref={listRef} className="nx-side-list" aria-label="Chat history" tabIndex={-1}>
          {threads.length === 0 && <p className="nx-side-empty">Your chats will appear here.</p>}
          {threads.length > 0 && groups.length === 0 && (
            <p className="nx-side-empty">No chats match “{query}”.</p>
          )}
          {groups.map(({ label, items }, index) => (
            <section key={label} aria-labelledby={`${headingId}-${index}`}>
              <h2 id={`${headingId}-${index}`} className="nx-side-group">
                {label}
              </h2>
              <ul className="nx-side-threads">
                {items.map((thread) => {
                  const id = threadIdOf(thread);
                  return (
                    <ThreadRow
                      key={id}
                      title={thread.title || "New chat"}
                      isActive={activeThreadId === id}
                      confirm={pendingDelete?.id === id ? pendingDelete.status : null}
                      onSelect={() => handleSelect(id)}
                      onAsk={() => setPendingDelete({ id, status: "ask" })}
                      onCancel={cancelDelete}
                      onConfirm={() => handleConfirmDelete(id)}
                    />
                  );
                })}
              </ul>
            </section>
          ))}
        </nav>

        {backendOnline === false && <OfflineNote />}

        <div className="nx-side-footer">
          {currentUser ? (
            <AccountMenu user={currentUser} onOpenSettings={onOpenSettings} onLogout={onLogout} />
          ) : (
            <>
              <div className="nx-side-guest">
                <span className="nx-avatar" aria-hidden="true">
                  <User size={16} />
                </span>
                <span className="nx-side-who">
                  <span className="nx-side-name">Guest</span>
                  <span className="nx-side-detail">Sign in to save your chats</span>
                </span>
                <button
                  type="button"
                  className="nx-icon-btn"
                  onClick={onOpenSettings}
                  aria-label="Settings"
                  title="Settings"
                >
                  <Settings size={18} aria-hidden="true" />
                </button>
              </div>
              <button
                type="button"
                className="nx-btn nx-btn--secondary nx-side-login"
                onClick={handleLogIn}
              >
                Log in
              </button>
            </>
          )}
        </div>
      </div>
    </>
  );
}
