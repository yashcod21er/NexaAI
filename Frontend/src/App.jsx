import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import Sidebar from "./components/Sidebar";
import ChatView from "./components/ChatView";
import AuthPage from "./components/AuthPage";
import ChunkLoadError from "./components/ChunkLoadError";
import Dialog from "./components/Dialog";
import { api, createThreadId, onOtherTabSession, AUTH_EXPIRED_EVENT } from "./services/api";
import { loadSettings, preloadChunks } from "./services/chunks";
import { withTransition } from "./services/transition";

const SettingsModal = lazy(() => loadSettings().catch(() => ({ default: ChunkLoadError })));

const EMPTY_DRAFT = { text: "", attachments: [] };

const isTouch = () => window.matchMedia("(pointer: coarse)").matches;
const isPhone = () => window.matchMedia("(max-width: 768px)").matches;
const idOf = (thread) => thread.threadId || thread._id;
const isUserMessage = (m) => (m.sender || m.role || "user").toLowerCase() === "user";
const textOf = (m) => m?.content || m?.message || "";

const authModeFromHash = () => {
  const hash = window.location.hash.slice(1).toLowerCase();
  return hash === "login" || hash === "signup" ? hash : null;
};

const titleFor = (message) => {
  const text = textOf(message);
  if (text) return text.length > 30 ? `${text.slice(0, 30)}...` : text;
  const name = message.attachments?.[0]?.name;
  return name ? `File: ${name}` : "New chat";
};

let messageCount = 0;
const newMessage = (fields) => ({
  _id: `local_${(messageCount += 1)}`,
  timestamp: new Date().toISOString(),
  ...fields,
});

// Thread history of the logged-in user, or null if it is unavailable or the session changed
const fetchThreads = async () => {
  const token = api.getStoredToken();
  try {
    const { threads } = await api.getThreads();
    if (!Array.isArray(threads)) return null;
    // An expired token is served as a guest (empty list): make sure we are still logged in
    if (threads.length === 0) await api.getMe();
    return api.getStoredToken() === token ? threads : null;
  } catch (err) {
    console.warn("Could not load threads:", err);
    return null;
  }
};

export default function App() {
  const [currentUser, setCurrentUser] = useState(api.getStoredUser);
  const [authMode, setAuthMode] = useState(authModeFromHash);
  const [threads, setThreads] = useState([]);
  const [activeThreadId, setActiveThreadId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [replyingIds, setReplyingIds] = useState([]);
  const [backendOnline, setBackendOnline] = useState(true);
  const [isSidebarOpen, setIsSidebarOpen] = useState(() => !isPhone());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [toDelete, setToDelete] = useState(null); // a thread, or "all"
  const [deleteError, setDeleteError] = useState("");
  const [model, setModel] = useState("nexa-4");
  const [modes, setModes] = useState({ reason: false, code: false });
  const [draft, setDraft] = useState(EMPTY_DRAFT);

  const selectRequestRef = useRef(0);
  // The chat on screen, readable from callbacks that outlive a render
  const activeIdRef = useRef(null);
  // Replies being written, and failed ones the server does not know about, by thread id:
  // { controller, messages }
  const runsRef = useRef(new Map());
  // Where `messages` came from: the thread, and the run that keeps them up to date, if any.
  // While another chat is loading, the previous one is still on screen.
  const screenRef = useRef({ id: null, run: null });

  const isReplying = messages.some((m) => m.isStreaming);

  const setActive = useCallback((id) => {
    activeIdRef.current = id;
    setActiveThreadId(id);
  }, []);

  const openThread = useCallback(
    (id, shown, run = null) => {
      setActive(id);
      setMessages(shown);
      screenRef.current = { id, run };
    },
    [setActive]
  );

  // The thread got another id, or none: what is on screen stays
  const changeThreadId = (from, to) => {
    if (activeIdRef.current === from) setActive(to);
    if (screenRef.current.id === from) screenRef.current.id = to;
  };

  // The server's list, after the chats it may not have yet
  const showThreads = useCallback((loaded) => {
    if (!loaded) return;
    const known = new Set(loaded.map(idOf));
    const isLocal = (t) => runsRef.current.has(idOf(t)) && !known.has(idOf(t));
    setThreads((prev) => [...prev.filter(isLocal), ...loaded]);
  }, []);

  useEffect(() => {
    preloadChunks();
  }, []);

  // Poll backend server status
  useEffect(() => {
    const checkHealth = () => api.getStatus().then((res) => setBackendOnline(res?.status === "online"));
    checkHealth();
    const interval = setInterval(checkHealth, 30000);
    return () => clearInterval(interval);
  }, []);

  // Verify the stored session on load
  useEffect(() => {
    let cancelled = false;
    const token = api.getStoredToken();

    api.getMe().then((user) => {
      const current = api.getStoredToken();
      // Skip if unmounted, or if the user logged in or out while we were waiting
      if (cancelled || (current && current !== token)) return;
      if (current && user?.userId) {
        setCurrentUser(user);
      } else {
        setCurrentUser(null);
        if (token) setThreads([]);
      }
    });

    return () => {
      cancelled = true;
    };
  }, []);

  const userId = currentUser?.userId;
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    fetchThreads().then((loaded) => {
      if (!cancelled) showThreads(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [userId, showThreads]);

  // The backend rejected our token: drop to guest mode, keep what is on screen
  useEffect(() => {
    const handleExpired = () => {
      setCurrentUser(null);
      setThreads([]);
      setActive(null);
      screenRef.current.id = null;
    };
    window.addEventListener(AUTH_EXPIRED_EVENT, handleExpired);
    return () => window.removeEventListener(AUTH_EXPIRED_EVENT, handleExpired);
  }, [setActive]);

  // The address is read when the change happens, so after fast clicks the screen still matches it
  const followHash = useCallback(() => withTransition(() => setAuthMode(authModeFromHash())), []);

  // /chat#login and /chat#signup open the account page
  useEffect(() => {
    const handleHash = () => {
      if (authModeFromHash() !== authMode) followHash(); // Not for a link to a footnote
    };
    window.addEventListener("hashchange", handleHash);
    return () => window.removeEventListener("hashchange", handleHash);
  }, [authMode, followHash]);

  // Unlike location.hash, pushState and replaceState fire no hashchange
  const handleOpenAuth = (mode) => {
    const current = authModeFromHash();
    if (mode === current) return; // A double click
    // One step in the browser's history, also after switching between login and signup
    if (current) window.history.replaceState(window.history.state, "", `#${mode}`);
    else window.history.pushState({ fromChat: true }, "", `#${mode}`);
    followHash();
  };

  const handleCloseAuth = useCallback(() => {
    const fromChat = window.history.state?.fromChat;
    window.history.replaceState(null, "", fromChat ? undefined : window.location.pathname + window.location.search);
    if (fromChat) window.history.back(); // Fires a hashchange
    else followHash();
  }, [followHash]);

  // The focused button went away with the account page
  const wasAuthOpen = useRef(false);
  useEffect(() => {
    if (wasAuthOpen.current && !authMode && !isTouch()) document.querySelector(".composer textarea")?.focus();
    wasAuthOpen.current = Boolean(authMode);
  }, [authMode]);

  // The same for the button that shows or hides the chat list: focus the one that undoes it
  const wasSidebarOpen = useRef(isSidebarOpen);
  useEffect(() => {
    if (wasSidebarOpen.current === isSidebarOpen) return;
    wasSidebarOpen.current = isSidebarOpen;
    const button = document.querySelector(isSidebarOpen ? ".sidebar .icon-btn" : ".chat__head .icon-btn");
    button?.focus({ preventScroll: true });
  }, [isSidebarOpen]);

  // Leaves the open chat. A reply still being written carries on and is saved to its own chat.
  const handleNewChat = useCallback(() => {
    selectRequestRef.current += 1; // Drop any thread load still in flight
    setIsLoading(false);
    openThread(null, []);
    if (isPhone()) setIsSidebarOpen(false);
  }, [openThread]);

  // Alt+N starts a new chat
  useEffect(() => {
    if (authMode) return;
    const handleKeydown = (e) => {
      if (e.altKey && e.key.toLowerCase() === "n" && !document.querySelector("dialog[open]")) {
        e.preventDefault();
        handleNewChat();
      }
    };
    window.addEventListener("keydown", handleKeydown);
    return () => window.removeEventListener("keydown", handleKeydown);
  }, [authMode, handleNewChat]);

  // Another account, or none: nothing of the previous one stays behind
  const switchUser = useCallback(
    (user) => {
      const runs = [...runsRef.current.values()];
      runsRef.current.clear(); // First, so the stopped replies are dropped without a trace
      for (const run of runs) run.controller.abort();
      setReplyingIds([]);
      setCurrentUser(user);
      if (user?.userId !== userId) {
        setThreads([]); // The list of the new user is loaded by the effect above
        if (userId) setDraft(EMPTY_DRAFT);
      }
      handleNewChat();
    },
    [userId, handleNewChat]
  );

  // Logged in or out in another tab: follow it, or this one keeps showing the wrong chats
  useEffect(
    () =>
      onOtherTabSession((user) => {
        if (user?.userId === userId) return;
        switchUser(user);
        if (user && authModeFromHash()) handleCloseAuth();
      }),
    [userId, switchUser, handleCloseAuth]
  );

  const handleSelectThread = async (id) => {
    if (isPhone()) setIsSidebarOpen(false);
    if (!id || id === activeIdRef.current) return;

    const request = ++selectRequestRef.current;
    const run = runsRef.current.get(id);
    if (run) {
      setIsLoading(false);
      openThread(id, run.messages, run);
      return;
    }

    const isCurrent = () => request === selectRequestRef.current;
    setActive(id);
    setIsLoading(true);
    try {
      const res = await api.getThread(id);
      if (isCurrent()) openThread(id, res.thread?.messages || []);
    } catch (err) {
      console.error("Failed to load thread:", err);
      if (!isCurrent()) return;
      const notice = (text) => newMessage({ role: "model", notice: text, isError: true, isLoadFailure: true });
      if (err.status === 404 || err.status === 401) {
        // Gone, or not accessible to this user: never leave its id active
        if (err.status === 404) setThreads((prev) => prev.filter((t) => idOf(t) !== id));
        openThread(null, [notice(err.message)]);
      } else {
        // Temporary failure: the previous conversation is still on screen
        const failure = notice(`That chat didn’t open. ${err.message}`);
        const withNotice = (shown) => [...shown.filter((m) => !m.isLoadFailure), failure];
        const { id: previousId, run: previousRun } = screenRef.current;
        setActive(previousId);
        setMessages(withNotice);
        // Its next words would otherwise wipe the notice
        if (previousRun) previousRun.messages = withNotice(previousRun.messages);
      }
    } finally {
      if (isCurrent()) setIsLoading(false);
    }
  };

  // Writes the reply to `question`. With `regenerate`, the question was asked before and
  // `previous` is the reply to replace, if there was one.
  const writeReply = async ({ history, question, regenerate = false, previous }) => {
    const threadId = activeIdRef.current || createThreadId();
    const replyId = newMessage()._id;
    const run = {
      controller: new AbortController(),
      messages: [
        ...history,
        question,
        newMessage({ _id: replyId, role: "model", content: "", isStreaming: true, isReasoning: modes.reason }),
      ],
    };
    const isTracked = () => runsRef.current.get(threadId) === run;

    runsRef.current.set(threadId, run);
    setReplyingIds((ids) => [...ids.filter((id) => id !== threadId), threadId]);
    openThread(threadId, run.messages, run);
    setThreads((prev) => {
      const thread = prev.find((t) => idOf(t) === threadId) || { threadId, title: titleFor(question) };
      return [{ ...thread, updatedAt: new Date().toISOString() }, ...prev.filter((t) => idOf(t) !== threadId)];
    });

    const updateReply = (change) => {
      run.messages = run.messages.map((m) => (m._id === replyId ? { ...m, ...change(m) } : m));
      if (screenRef.current.run === run) setMessages(run.messages);
    };

    const finish = (result = {}) => {
      setReplyingIds((ids) => ids.filter((id) => id !== threadId));
      updateReply((reply) => ({
        isStreaming: false,
        ...result,
        // Nothing new was written: the reply being replaced is still the saved one
        content: result.content || reply.content || textOf(previous),
      }));
    };

    // Calls exactly one of onDone / onError
    await api.sendMessageStream({
      threadId,
      message: textOf(question),
      attachments: question.attachments || [],
      model,
      modes,
      regenerate,
      signal: run.controller.signal,
      onWait: (placeInLine) => {
        if (isTracked()) updateReply(() => ({ placeInLine }));
      },
      onChunk: (chunk) => {
        if (isTracked()) updateReply((reply) => ({ content: reply.content + chunk }));
      },
      onDone: (data) => {
        // Nothing to update after the chat was deleted or the user logged out
        if (!isTracked()) return;
        const written = run.messages.find((m) => m._id === replyId).content || data?.fullReply;
        if (written) finish({ content: written });
        else if (data?.stopped) finish({ notice: "You stopped this reply." });
        else finish({ notice: "The reply came back empty. Please try again.", isError: true });
        runsRef.current.delete(threadId);

        // Follow the server if it stored the conversation under another id
        const savedId = data?.threadId || threadId;
        if (savedId !== threadId) {
          changeThreadId(threadId, savedId);
          setThreads((prev) => prev.map((t) => (idOf(t) === threadId ? { ...t, threadId: savedId } : t)));
        }
        if (api.getStoredToken()) {
          fetchThreads().then(showThreads);
        }
      },
      onError: (err) => {
        if (!isTracked()) return;
        if (err.status === 404) {
          // Not our thread (any more): the next message starts a new conversation
          changeThreadId(threadId, null);
          setThreads((prev) => prev.filter((t) => idOf(t) !== threadId));
        }
        // The run is kept, so the chat still shows what went wrong when it is opened again
        finish({ notice: err.message || "The server couldn’t be reached.", isError: true });
      },
    });
  };

  const handleSend = (text, attachments) => {
    if (isLoading || isReplying) return;
    setDraft(EMPTY_DRAFT);
    writeReply({
      history: messages.filter((m) => !m.isLoadFailure),
      question: newMessage({ role: "user", content: text, attachments }),
    });
  };

  // Answers the last question again; the question is neither shown nor stored twice
  const handleRegenerate = () => {
    const index = messages.findLastIndex(isUserMessage);
    if (index === -1 || isLoading || isReplying) return;
    writeReply({
      history: messages.slice(0, index),
      question: messages[index],
      regenerate: true,
      previous: messages.slice(index + 1).find(textOf),
    });
  };

  const forgetThread = (id) => {
    const run = runsRef.current.get(id);
    runsRef.current.delete(id);
    run?.controller.abort();
    setReplyingIds((ids) => ids.filter((other) => other !== id));
    setThreads((prev) => prev.filter((t) => idOf(t) !== id));
    if (activeIdRef.current === id) handleNewChat();
  };

  const handleDelete = async () => {
    const targets = toDelete === "all" ? threads : [toDelete];
    let failed = 0;
    for (const thread of targets) {
      try {
        await api.deleteThread(idOf(thread));
        forgetThread(idOf(thread));
      } catch (err) {
        console.error("Failed to delete thread:", err);
        if (err.status === 401) break; // Session expired: already back in guest mode
        failed += 1;
      }
    }
    if (failed > 0) {
      setDeleteError(failed === 1 ? "The chat wasn’t deleted. Try again." : `${failed} chats weren’t deleted. Try again.`);
      return;
    }
    setToDelete(null);
    setSettingsOpen(false);
  };

  const askToDelete = (target) => {
    setDeleteError("");
    setToDelete(target);
  };

  const handleAuthSuccess = async (user, isNewAccount) => {
    const token = api.getStoredToken();
    const guestChats = isNewAccount && !currentUser ? threads : [];
    switchUser(user);
    handleCloseAuth();

    // The chat list tells guests to sign up to keep their chats
    if (guestChats.length === 0) return;
    await Promise.allSettled(guestChats.map((t) => api.claimThread(idOf(t))));
    if (api.getStoredToken() === token) showThreads(await fetchThreads());
  };

  const handleLogout = () => {
    api.logout();
    switchUser(null);
  };

  if (authMode) {
    return (
      <AuthPage
        mode={authMode}
        onSwitchMode={handleOpenAuth}
        onAuthSuccess={handleAuthSuccess}
        onBack={handleCloseAuth}
      />
    );
  }

  return (
    <div className="app">
      <Sidebar
        threads={threads}
        activeThreadId={activeThreadId}
        replyingIds={replyingIds}
        isOpen={isSidebarOpen}
        currentUser={currentUser}
        onClose={() => setIsSidebarOpen(false)}
        onNewChat={handleNewChat}
        onSelectThread={handleSelectThread}
        onDeleteThread={askToDelete}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenAuth={handleOpenAuth}
        onLogout={handleLogout}
      />
      <ChatView
        title={threads.find((t) => idOf(t) === activeThreadId)?.title || "Chat"}
        messages={messages}
        isLoading={isLoading}
        isReplying={isReplying}
        currentUser={currentUser}
        isSidebarOpen={isSidebarOpen}
        onOpenSidebar={() => setIsSidebarOpen(true)}
        onNewChat={handleNewChat}
        onOpenAuth={handleOpenAuth}
        model={model}
        onSelectModel={setModel}
        modes={modes}
        onModesChange={setModes}
        draft={draft}
        onDraftChange={setDraft}
        onSend={handleSend}
        onStop={() => screenRef.current.run?.controller.abort()}
        onRegenerate={handleRegenerate}
      />

      {settingsOpen && (
        <Suspense fallback={null}>
          <SettingsModal
            onClose={() => setSettingsOpen(false)}
            model={model}
            onSelectModel={setModel}
            chatCount={threads.length}
            onDeleteAll={() => askToDelete("all")}
            backendOnline={backendOnline}
            currentUser={currentUser}
            onAccountDeleted={() => {
              setSettingsOpen(false);
              handleLogout();
            }}
          />
        </Suspense>
      )}

      {toDelete && (
        <Dialog
          title={toDelete === "all" ? "Delete all your chats?" : "Delete this chat?"}
          onClose={() => setToDelete(null)}
          actions={
            <>
              <button type="button" className="btn" onClick={() => setToDelete(null)} data-autofocus>
                {toDelete === "all" ? "Keep them" : "Keep it"}
              </button>
              <button type="button" className="btn btn--danger" onClick={handleDelete}>
                {toDelete === "all" ? "Delete all" : "Delete chat"}
              </button>
            </>
          }
        >
          <p>
            {toDelete === "all"
              ? `Every chat in your list (${threads.length}) will be deleted for good.`
              : `“${toDelete.title || "New chat"}” will be deleted for good.`}
          </p>
          {deleteError && (
            <p className="msg__notice is-error" role="alert">
              {deleteError}
            </p>
          )}
        </Dialog>
      )}
    </div>
  );
}
