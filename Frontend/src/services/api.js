// Accepts "https://host/", "host.onrender.com" or "localhost:5000" and returns an
// origin without a trailing slash, so `${API_BASE}/api/...` is always well formed.
const normalizeApiUrl = (value) => {
  const url = (value || "").trim().replace(/\/+$/, "");
  if (!url || /^[a-z][a-z\d+.-]*:\/\//i.test(url)) return url;
  const host = url.replace(/^\/+/, "");
  const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(host);
  return `${isLocal ? "http" : "https"}://${host}`;
};

const API_BASE =
  normalizeApiUrl(import.meta.env.VITE_API_URL) ||
  (import.meta.env.PROD ? "" : "http://localhost:5000");

// Fired when the backend rejects the stored token, so the UI can drop to guest mode
export const AUTH_EXPIRED_EVENT = "nexaai_auth_expired";

export class ApiError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

// Storage keys
const TOKEN_KEY = "nexaai_auth_token";
const USER_KEY = "nexaai_auth_user";

// Where the browser blocks storage, or it is full, the session lasts until the page is closed
const memory = new Map();
const storage = {
  get(key) {
    if (memory.has(key)) return memory.get(key);
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, value);
      memory.delete(key);
    } catch {
      memory.set(key, value);
    }
  },
  remove(key) {
    memory.delete(key);
    try {
      localStorage.removeItem(key);
    } catch {
      // Storage is blocked: there is nothing in it
    }
  },
};

// Helper to get auth headers
const getAuthHeaders = () => {
  const token = storage.get(TOKEN_KEY);
  const headers = { "Content-Type": "application/json" };
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }
  return headers;
};

// Error bodies are normally JSON, but a proxy or SPA fallback can return HTML
const readJson = async (res) => {
  try {
    return await res.json();
  } catch {
    return null;
  }
};

// Drop the session the request was made with, unless the user has logged in again since
const expireSession = (token) => {
  if (!token || storage.get(TOKEN_KEY) !== token) return;
  storage.remove(TOKEN_KEY);
  storage.remove(USER_KEY);
  window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT));
};

const toApiError = async (res, token) => {
  const data = await readJson(res);
  // Thread routes treat an expired token as a guest, so a 404 may really mean "logged out"
  const loggedOut =
    res.status === 401 || (res.status === 404 && token && !(await api.getMe()));
  if (loggedOut) {
    expireSession(token);
    return new ApiError(
      token
        ? "Your session has expired. Please log in again."
        : data?.error || "Please log in to continue.",
      401
    );
  }
  if (res.status === 404) {
    return new ApiError("This conversation is no longer available.", 404);
  }
  return new ApiError(data?.error || `Server returned status ${res.status}`, res.status);
};

// JSON request that throws ApiError for any non-2xx or non-JSON response
const requestJson = async (path, options = {}) => {
  const token = storage.get(TOKEN_KEY);
  const res = await fetch(`${API_BASE}${path}`, { ...options, headers: getAuthHeaders() });
  if (!res.ok) throw await toApiError(res, token);
  const data = await readJson(res);
  if (!data) throw new ApiError("The server sent an unexpected response.", res.status);
  return data;
};

// Unguessable thread id (randomUUID only exists in secure contexts)
export const createThreadId = () => {
  if (typeof crypto.randomUUID === "function") return `thread_${crypto.randomUUID()}`;
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return `thread_${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
};

// Calls `handler` with the stored user (or null) after another tab logged in or out
export const onOtherTabSession = (handler) => {
  // The user is stored and removed after the token, so both are up to date by then
  const listen = (e) => {
    if (e.key === USER_KEY || e.key === null) handler(api.getStoredUser());
  };
  window.addEventListener("storage", listen);
  return () => window.removeEventListener("storage", listen);
};

export const api = {
  // Get stored authentication state
  getStoredToken() {
    return storage.get(TOKEN_KEY);
  },

  getStoredUser() {
    try {
      const userStr = storage.get(USER_KEY);
      return userStr ? JSON.parse(userStr) : null;
    } catch {
      return null;
    }
  },

  setAuthSession(token, user) {
    if (token) storage.set(TOKEN_KEY, token);
    if (user) storage.set(USER_KEY, JSON.stringify(user));
  },

  clearAuthSession() {
    storage.remove(TOKEN_KEY);
    storage.remove(USER_KEY);
  },

  // ==========================================
  // Authentication Endpoints
  // ==========================================
  async register({ name, email, password, signal }) {
    try {
      const res = await fetch(`${API_BASE}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, password }),
        signal,
      });
      const data = await readJson(res);
      if (!res.ok) {
        throw new Error(data?.error || `Server returned status ${res.status}`);
      }
      signal?.throwIfAborted();
      if (data?.token && data.user) {
        this.setAuthSession(data.token, data.user);
      }
      return data;
    } catch (err) {
      console.error("Register error:", err);
      throw err;
    }
  },

  async login({ email, password, signal }) {
    try {
      const res = await fetch(`${API_BASE}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
        signal,
      });
      const data = await readJson(res);
      if (!res.ok) {
        throw new Error(data?.error || `Server returned status ${res.status}`);
      }
      signal?.throwIfAborted();
      if (data?.token && data.user) {
        this.setAuthSession(data.token, data.user);
      }
      return data;
    } catch (err) {
      console.error("Login error:", err);
      throw err;
    }
  },

  async getMe() {
    const token = this.getStoredToken();
    if (!token) return null;

    try {
      const res = await fetch(`${API_BASE}/api/auth/me`, {
        headers: getAuthHeaders(),
      });
      if ([401, 403, 404].includes(res.status)) {
        // Token is invalid or the account is gone
        expireSession(token);
        return null;
      }
      if (!res.ok) throw new ApiError(`Server returned status ${res.status}`, res.status);
      const data = await res.json();
      if (data.user && this.getStoredToken() === token) {
        storage.set(USER_KEY, JSON.stringify(data.user));
      }
      return data.user;
    } catch (err) {
      // A network or server failure says nothing about the token: stay logged in
      console.warn("Verify session error:", err);
      return this.getStoredUser();
    }
  },

  logout() {
    this.clearAuthSession();
  },

  // Both sign out every other device; this one continues with the new token
  async changePassword({ currentPassword, newPassword }) {
    await this.renewSession("/api/auth/password", { currentPassword, newPassword });
  },

  async logoutOtherDevices() {
    await this.renewSession("/api/auth/logout-others", {});
  },

  async renewSession(path, body) {
    const token = this.getStoredToken();
    const data = await requestJson(path, { method: "POST", body: JSON.stringify(body) });
    // Logged out while waiting: stay logged out
    if (this.getStoredToken() === token) this.setAuthSession(data.token, data.user);
  },

  async deleteAccount(password) {
    await requestJson("/api/auth/delete-account", { method: "POST", body: JSON.stringify({ password }) });
  },

  // ==========================================
  // System Health
  // ==========================================
  async getStatus() {
    try {
      const res = await fetch(`${API_BASE}/api/health`);
      if (!res.ok) throw new Error(`Server returned status ${res.status}`);
      return await res.json();
    } catch (err) {
      console.warn("Backend offline or unreachable:", err.message);
      return { status: "offline" };
    }
  },

  // ==========================================
  // Chat & Threads Endpoints
  // The backend identifies the caller from the Bearer token only.
  // ==========================================
  // Moves a guest chat into the account that is logged in now
  async claimThread(id) {
    await this.getThread(id); // Fails if the server does not have it: the next call would create it, empty
    return requestJson("/api/chats", { method: "POST", body: JSON.stringify({ threadId: id }) });
  },

  async getThreads() {
    return requestJson("/api/chats/threads");
  },

  async getThread(id) {
    return requestJson(`/api/chats/thread/${encodeURIComponent(id)}`);
  },

  async deleteThread(id) {
    const isGuest = !this.getStoredToken();
    try {
      return await requestJson(`/api/chats/thread/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
    } catch (err) {
      // Nothing left to delete for this user: let the UI drop its local entry
      if (err.status === 404 || (err.status === 401 && isGuest)) {
        return { success: true, notFound: true };
      }
      throw err;
    }
  },

  // Real-time streaming via SSE with attachment support.
  // Settles exactly once: onDone(data) on success, onDone({ stopped: true }) when `signal`
  // aborts, or onError(err) on failure.
  async sendMessageStream({
    threadId,
    message,
    attachments = [],
    model,
    modes = {},
    regenerate = false,
    signal,
    onWait,
    onChunk,
    onDone,
    onError,
  }) {
    let settled = false;
    const finish = (data) => {
      if (settled) return;
      settled = true;
      onDone?.(data);
    };
    const fail = (err) => {
      if (settled) return;
      settled = true;
      console.error("Stream failed:", err);
      onError?.(err);
    };

    // Returns true once the server has terminated the stream
    const handleEvent = (event) => {
      const line = event.trim();
      if (!line.startsWith("data:")) return false;
      const dataStr = line.slice(5).trim();

      if (dataStr === "[DONE]") {
        finish();
        return true;
      }

      let parsed;
      try {
        parsed = JSON.parse(dataStr);
      } catch (e) {
        console.warn("SSE parse error:", e);
        return false;
      }

      if (parsed.error) {
        fail(new ApiError(parsed.error));
      } else {
        // The place in line while the AI is at its limit; 0 once it is our turn
        if (Number.isInteger(parsed.waiting) && !settled) onWait?.(parsed.waiting);
        if (parsed.content && !settled) onChunk?.(parsed.content);
        if (parsed.done) finish(parsed);
      }
      return false;
    };

    try {
      const token = this.getStoredToken();
      let res;
      try {
        res = await fetch(`${API_BASE}/api/chats/chat/stream`, {
          method: "POST",
          headers: getAuthHeaders(),
          body: JSON.stringify({
            threadID: threadId,
            threadId: threadId,
            message,
            attachments,
            model,
            reason: modes.reason === true,
            code: modes.code === true,
            regenerate,
          }),
          signal,
        });
      } catch (err) {
        if (signal?.aborted) throw err;
        throw new ApiError(
          import.meta.env.DEV
            ? `Could not reach the server. Make sure the backend is running at ${API_BASE}.`
            : "Could not reach the server. Check your connection and try again."
        );
      }

      if (!res.ok) throw await toApiError(res, token);

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });

        const events = buffer.split(/\r?\n\r?\n/);
        buffer = done ? "" : events.pop(); // Retain incomplete event for next iteration

        for (const event of events) {
          if (handleEvent(event)) return;
        }
        if (done) break;
      }

      // Connection closed without a done/error event
      fail(new ApiError("The response was interrupted. Please try again."));
    } catch (err) {
      if (signal?.aborted) {
        finish({ stopped: true });
        return;
      }
      // A dropped connection surfaces as a raw TypeError from the stream reader
      fail(err instanceof ApiError ? err : new ApiError("The response was interrupted. Please try again."));
    }
  },
};
