// Imported first by every test file: pins the environment before any app module loads,
// and replaces the network so tests never reach Gemini or MongoDB.

// Keep dotenv away from the real .env
process.env.DOTENV_PATH = process.env.DOTENV_CONFIG_PATH = "test/does-not-exist.env";
process.env.JWT_SECRET = "test-secret-test-secret-test-secret";
process.env.GEMINI_API_KEY = "dummy";
for (const name of ["MONGODB_URI", "MONGODB_FALLBACK_URI", "CORS_ORIGIN", "NODE_ENV", "RENDER", "TRUST_PROXY_HOPS"]) {
  delete process.env[name];
}

const realFetch = globalThis.fetch;

const sse = (tokens) =>
  tokens.map((t) => `data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`).join("");

// Fake Gemini backend. Tests adjust these fields; reset() restores the defaults.
export const gemini = {
  requestedModels: [],
  requests: [], // full request bodies, in order
  failModels: new Set(),
  silentModels: new Set(), // never answer
  refuse: null, // (model) => response or undefined, asked before anything else
  tokens: ["Hello", " there"],
  hang: false, // keep streams open after the tokens
  aborted: false, // set once a hanging stream is cancelled by the app
  reset() {
    this.requestedModels = [];
    this.requests = [];
    this.failModels = new Set();
    this.silentModels = new Set();
    this.refuse = null;
    this.tokens = ["Hello", " there"];
    this.hang = false;
    this.aborted = false;
  },
};

globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : (input.url ?? input));
  if (url.hostname === "127.0.0.1") return realFetch(input, init);
  if (url.hostname !== "generativelanguage.googleapis.com") {
    throw new Error(`Unexpected network call to ${url.hostname}`);
  }

  const body = JSON.parse(init.body);
  gemini.requestedModels.push(body.model);
  gemini.requests.push(body);
  const refusal = gemini.refuse?.(body.model);
  if (refusal) return refusal;
  if (gemini.failModels.has(body.model)) {
    return Response.json({ error: { message: "unavailable" } }, { status: 400 });
  }
  if (gemini.silentModels.has(body.model)) {
    return new Promise((_, reject) => {
      init.signal.addEventListener("abort", () => reject(init.signal.reason));
    });
  }
  if (!body.stream) {
    return Response.json({ choices: [{ message: { role: "assistant", content: gemini.tokens.join("") } }] });
  }

  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(sse(gemini.tokens)));
      if (gemini.hang) {
        init.signal.addEventListener("abort", () => {
          gemini.aborted = true;
          controller.error(init.signal.reason);
        });
      } else {
        controller.enqueue(new TextEncoder().encode("data: [DONE]\n\n"));
        controller.close();
      }
    },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream" } });
};

// Starts the app on a free port and returns a small JSON client for it
const RELAXED = {
  authLimit: 1000,
  accountLimit: 1000,
  registerLimit: 1000,
  chatLimit: 1000,
  aiLimit: 1000,
  threadLimit: 1000,
};

export const startApp = async (limits = RELAXED) => {
  const { default: createApp } = await import("../app.js");
  const server = await new Promise((resolve) => {
    const s = createApp(limits).listen(0, "127.0.0.1", () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;

  const request = async (method, path, { body, token, signal } = {}) => {
    const headers = {};
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(base + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      // Not JSON (SSE or HTML)
    }
    return { status: res.status, headers: res.headers, text, json };
  };

  let counter = 0;
  const register = async () => {
    counter += 1;
    const res = await request("POST", "/api/auth/register", {
      body: { name: "Test User", email: `user${counter}-${Date.now()}@example.com`, password: "correct-horse-9" },
    });
    return { token: res.json.token, ...res.json.user };
  };

  const close = () => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  };

  return { base, request, register, close };
};

// Parses an SSE body into its JSON events
export const events = (text) =>
  text
    .split("\n\n")
    .map((e) => e.replace(/^data: /, "").trim())
    .filter((e) => e && e !== "[DONE]")
    .map((e) => JSON.parse(e));

export const waitFor = async (condition, timeoutMs = 3000) => {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error("waitFor timed out");
    await new Promise((r) => setTimeout(r, 20));
  }
};
