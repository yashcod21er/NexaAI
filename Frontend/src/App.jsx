import { Suspense, lazy, useState, useEffect, useCallback, useRef } from "react";
import Sidebar from "./components/Sidebar";
import ChatArea from "./components/ChatArea";
import ChunkLoadError from "./components/ChunkLoadError";
import { api, createThreadId, AUTH_EXPIRED_EVENT } from "./services/api";
import { loadAuthPage, loadSettings, preloadChunks } from "./services/chunks";
import "./App.css";

const lazyScreen = (load) =>
  lazy(() => load().catch(() => ({ default: ChunkLoadError })));

const SettingsModal = lazyScreen(loadSettings);
const AuthPage = lazyScreen(loadAuthPage);

// Thread history of the logged-in user, or null if the session changed meanwhile
const fetchThreads = async () => {
  const token = api.getStoredToken();
  let threads = [];
  try {
    const res = await api.getThreads();
    if (res?.success && Array.isArray(res.threads)) threads = res.threads;
    // An expired token is served as a guest (empty list): make sure we are still logged in
    if (threads.length === 0) await api.getMe();
  } catch (err) {
    console.warn("Could not load threads:", err);
  }
  return api.getStoredToken() === token ? threads : null;
};

export default function App() {
  const [currentUser, setCurrentUser] = useState(api.getStoredUser());
  const [authMode, setAuthMode] = useState(null); // "login" | "signup" | null
  const [threads, setThreads] = useState([]);
  const [activeThreadId, setActiveThreadId] = useState(null);
  const [activeThread, setActiveThread] = useState(null);
  const [messages, setMessages] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [backendOnline, setBackendOnline] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth > 768 : true
  );
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  // Stays mounted after first use so it keeps its tab and accent state
  const [settingsMounted, setSettingsMounted] = useState(false);
  const [currentModel, setCurrentModel] = useState("nexa-4");

  const selectRequestRef = useRef(0);

  useEffect(() => {
    preloadChunks();
  }, []);

  // Poll backend server status
  useEffect(() => {
    const checkHealth = () =>
      api.getStatus().then((res) => setBackendOnline(res?.status === "online"));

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

  // Load thread history for the logged-in user
  const refreshThreads = useCallback(async () => {
    const loaded = await fetchThreads();
    if (loaded) setThreads(loaded);
  }, []);

  const userId = currentUser?.userId;
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    fetchThreads().then((loaded) => {
      if (loaded && !cancelled) setThreads(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  // The backend rejected our token: drop to guest mode, keep what is on screen
  useEffect(() => {
    const handleExpired = () => {
      setCurrentUser(null);
      setThreads([]);
      setActiveThreadId(null);
      setActiveThread(null);
    };
    window.addEventListener(AUTH_EXPIRED_EVENT, handleExpired);
    return () => window.removeEventListener(AUTH_EXPIRED_EVENT, handleExpired);
  }, []);

  // Hash routing for #login and #signup pages
  useEffect(() => {
    const handleHash = () => {
      const hash = window.location.hash.toLowerCase();
      if (hash === "#login") {
        setAuthMode("login");
      } else if (hash === "#signup") {
        setAuthMode("signup");
      }
    };
    handleHash();
    window.addEventListener("hashchange", handleHash);
    return () => window.removeEventListener("hashchange", handleHash);
  }, []);

  const handleOpenAuth = (mode = "login") => {
    setAuthMode(mode);
    window.location.hash = mode;
  };

  const handleCloseAuth = () => {
    setAuthMode(null);
    if (window.location.hash === "#login" || window.location.hash === "#signup") {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
  };

  // Start a fresh conversation
  const handleNewChat = useCallback(() => {
    selectRequestRef.current += 1; // Drop any thread load still in flight
    setActiveThreadId(null);
    setActiveThread(null);
    setMessages([]);
    if (window.innerWidth <= 768) {
      setIsSidebarOpen(false);
    }
  }, []);

  // Global Keyboard Shortcuts (Alt+N for new chat)
  useEffect(() => {
    const handleKeydown = (e) => {
      if (e.altKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        handleNewChat();
      }
    };
    window.addEventListener("keydown", handleKeydown);
    return () => window.removeEventListener("keydown", handleKeydown);
  }, [handleNewChat]);

  // Load a specific thread
  const handleSelectThread = async (id) => {
    if (!id || id === activeThreadId) return;

    const request = ++selectRequestRef.current;
    const previousId = activeThreadId;

    try {
      setIsLoading(true);
      setActiveThreadId(id);

      const res = await api.getThread(id);
      if (request !== selectRequestRef.current) return;
      if (res?.success && res.thread) {
        setActiveThread(res.thread);
        setMessages(res.thread.messages || []);
      }
      if (window.innerWidth <= 768) {
        setIsSidebarOpen(false);
      }
    } catch (err) {
      console.error("Failed to load thread:", err);
      if (request !== selectRequestRef.current) return;
      if (err.status === 404 || err.status === 401) {
        // Gone, or not accessible to this user: never leave its id active
        if (err.status === 404) {
          setThreads((prev) => prev.filter((t) => (t.threadId || t._id) !== id));
        }
        setActiveThreadId(null);
        setActiveThread(null);
        setMessages([
          {
            _id: `notice_${Date.now()}`,
            sender: "nexaai",
            role: "model",
            content: `${err.message}`,
            timestamp: new Date().toISOString(),
          },
        ]);
      } else {
        // Temporary failure: the previous conversation is still on screen
        setActiveThreadId(previousId);
      }
    } finally {
      if (request === selectRequestRef.current) setIsLoading(false);
    }
  };

  // Delete a single thread
  const handleDeleteThread = async (id) => {
    try {
      await api.deleteThread(id);
      setThreads((prev) => prev.filter((t) => (t.threadId || t._id) !== id));

      if (activeThreadId === id) {
        handleNewChat();
      }
    } catch (err) {
      console.error("Failed to delete thread:", err);
    }
  };

  // Clear all threads
  const handleClearAllChats = async () => {
    const remaining = [];
    for (const t of threads) {
      try {
        await api.deleteThread(t.threadId || t._id);
      } catch (err) {
        console.error("Failed to delete thread:", err);
        if (err.status === 401) return; // Session expired: already back in guest mode
        remaining.push(t);
      }
    }
    setThreads(remaining);
    handleNewChat();
  };

  // Handle successful login or registration
  const handleAuthSuccess = (user) => {
    setCurrentUser(user);
    handleCloseAuth();
  };

  // Handle user logout (immediately clear sidebar history and active chat)
  const handleLogout = () => {
    api.logout();
    setCurrentUser(null);
    setThreads([]);
    handleNewChat();
  };

  // Send a message with character-by-character streaming and attachment support
  const handleSendMessage = async (userText, attachments = []) => {
    if ((!userText && (!attachments || attachments.length === 0)) || isLoading) return;

    const targetThreadId = activeThreadId || createThreadId();
    if (!activeThreadId) {
      setActiveThreadId(targetThreadId);
    }

    const optimisticUserMsg = {
      _id: `temp_user_${Date.now()}`,
      sender: "user",
      role: "user",
      content: userText || "",
      message: userText || "",
      attachments: attachments || [],
      timestamp: new Date().toISOString(),
    };

    const assistantMsgId = `temp_ai_${Date.now()}`;
    const optimisticAiMsg = {
      _id: assistantMsgId,
      sender: "nexaai",
      role: "model",
      content: "",
      message: "",
      isStreaming: true,
      timestamp: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, optimisticUserMsg, optimisticAiMsg]);
    setIsLoading(true);

    const updateAiMessage = (update) =>
      setMessages((prev) =>
        prev.map((msg) => (msg._id === assistantMsgId ? { ...msg, ...update(msg) } : msg))
      );

    // Calls exactly one of onDone / onError
    await api.sendMessageStream({
      threadId: targetThreadId,
      message: userText || "",
      attachments: attachments || [],
      model: currentModel,
      onChunk: (chunk) => {
        updateAiMessage((msg) => ({
          content: msg.content + chunk,
          message: (msg.message || "") + chunk,
        }));
      },
      onDone: (data) => {
        setIsLoading(false);
        updateAiMessage((msg) => {
          const reply =
            msg.content ||
            data?.fullReply ||
            "I received your message, but no content was returned. Please try asking again.";
          return { content: reply, message: reply, isStreaming: false };
        });

        // Follow the server if it stored the conversation under another id
        const savedThreadId = data?.threadId || targetThreadId;
        if (savedThreadId !== targetThreadId) {
          setActiveThreadId((prev) => (prev === targetThreadId ? savedThreadId : prev));
        }

        if (currentUser?.userId) {
          refreshThreads();
        } else {
          // In guest mode, add thread to local sidebar for current session only
          const displayTitle = userText
            ? (userText.slice(0, 30) + (userText.length > 30 ? "..." : ""))
            : (attachments[0]?.name ? `File: ${attachments[0].name}` : "New Chat");

          setThreads((prev) => {
            const exists = prev.some((t) => (t.threadId || t._id) === savedThreadId);
            if (!exists) {
              return [
                {
                  threadId: savedThreadId,
                  _id: savedThreadId,
                  userId: "guest_user",
                  title: displayTitle,
                  updatedAt: new Date().toISOString(),
                },
                ...prev,
              ];
            }
            return prev;
          });
        }
      },
      onError: (err) => {
        setIsLoading(false);
        if (err.status === 404) {
          // Not our thread (any more): the next message starts a new conversation
          setActiveThreadId((prev) => (prev === targetThreadId ? null : prev));
          setActiveThread(null);
        }
        // Keep any partial reply and add the error below it
        updateAiMessage((msg) => {
          const hint = err.status === 404 ? " Send your message again to start a new one." : "";
          const notice = `${err.message || "Failed to reach server"}${hint}`;
          const text = msg.content ? `${msg.content}\n\n${notice}` : notice;
          return { content: text, message: text, isStreaming: false };
        });
      },
    });
  };

  return (
    <div className="chatgpt-app-container">
      {/* Sidebar with Motion */}
      <Sidebar
        threads={threads}
        activeThreadId={activeThreadId}
        onSelectThread={handleSelectThread}
        onNewChat={handleNewChat}
        onDeleteThread={handleDeleteThread}
        isOpen={isSidebarOpen}
        onToggleSidebar={() => setIsSidebarOpen(!isSidebarOpen)}
        backendOnline={backendOnline}
        onOpenSettings={() => {
          setSettingsMounted(true);
          setIsSettingsOpen(true);
        }}
        currentUser={currentUser}
        onOpenAuth={(mode) => handleOpenAuth(mode || "login")}
        onLogout={handleLogout}
      />

      {/* Main Conversation Viewport with Center Home View */}
      <ChatArea
        thread={activeThread}
        messages={messages}
        isLoading={isLoading}
        onSendMessage={handleSendMessage}
        onNewChat={handleNewChat}
        isSidebarOpen={isSidebarOpen}
        onToggleSidebar={() => setIsSidebarOpen(!isSidebarOpen)}
        currentModel={currentModel}
        onSelectModel={setCurrentModel}
        currentUser={currentUser}
        onOpenAuth={(mode) => handleOpenAuth(mode || "login")}
      />

      {/* Settings Modal Dialog */}
      {settingsMounted && (
        <Suspense fallback={isSettingsOpen ? <div className="modal-backdrop" /> : null}>
          <SettingsModal
            isOpen={isSettingsOpen}
            onClose={() => setIsSettingsOpen(false)}
            backendOnline={backendOnline}
            onClearAllChats={handleClearAllChats}
            currentModel={currentModel}
            onSelectModel={setCurrentModel}
          />
        </Suspense>
      )}

      {/* Full-screen log in and sign up page */}
      {authMode && (
        <Suspense fallback={<div className="chatgpt-auth-page-root" aria-busy="true" />}>
          <AuthPage
            initialMode={authMode}
            onSwitchMode={(newMode) => {
              setAuthMode(newMode);
              window.location.hash = newMode;
            }}
            onAuthSuccess={handleAuthSuccess}
            onBack={handleCloseAuth}
          />
        </Suspense>
      )}
    </div>
  );
}
