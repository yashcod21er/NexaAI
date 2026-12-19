import { gemini, startApp } from "./helpers.js";
import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { randomUUID } from "node:crypto";

beforeEach(() => gemini.reset());

describe("app", () => {
  let app;
  before(async () => {
    app = await startApp();
  });
  after(() => app.close());

  it("serves the health check", async () => {
    const res = await app.request("GET", "/api/health");
    assert.equal(res.status, 200);
    assert.equal(res.json.status, "online");
  });

  it("requires auth on the endpoints that spend Gemini quota", async () => {
    for (const path of ["/api/chat", "/api/chat/stream", "/api/gemini", "/api/chat/", "/API/CHAT"]) {
      for (const token of [undefined, "invalid"]) {
        const res = await app.request("POST", path, { token, body: { message: "hi" } });
        assert.equal(res.status, 401, path);
        assert.equal(res.json.success, false);
      }
    }
    assert.deepEqual(gemini.requestedModels, []);
  });

  it("serves those endpoints to signed-in users", async () => {
    const { token } = await app.register();
    const chat = await app.request("POST", "/api/chat", { token, body: { message: "hi" } });
    assert.equal(chat.json.reply, "Hello there");
    const stream = await app.request("POST", "/api/chat/stream", { token, body: { message: "hi" } });
    assert.match(stream.text, /\{"content":"Hello"\}/);
    assert.ok(stream.text.endsWith("data: [DONE]\n\n"));
    const bad = await app.request("POST", "/api/chat", { token, body: { message: { a: 1 } } });
    assert.equal(bad.status, 400);
  });

  it("returns JSON 404 for unknown API routes", async () => {
    for (const [method, path] of [
      ["GET", "/api"],
      ["GET", "/api/nope"],
      ["GET", "/api/chat/nope"],
      ["POST", "/api/nope"],
      ["DELETE", "/api/chats/nope"],
      ["GET", "/api/auth/nope"],
    ]) {
      const res = await app.request(method, path);
      assert.equal(res.status, 404, `${method} ${path}`);
      assert.deepEqual(res.json, { success: false, error: "API route not found" });
    }
  });

  it("serves the SPA for client routes when built", async () => {
    const built = existsSync(new URL("../../Frontend/dist/index.html", import.meta.url));
    const root = await app.request("GET", "/");
    assert.equal(root.status, 200);
    const deep = await app.request("GET", "/some/client/route");
    assert.equal(deep.status, built ? 200 : 404);
    if (built) {
      assert.match(deep.headers.get("content-type"), /text\/html/);
    } else {
      assert.equal(root.json.status, "online");
    }
  });

  it("returns JSON 413 for oversized auth bodies", async () => {
    const res = await app.request("POST", "/api/auth/login", {
      body: { email: "a@example.com", password: "x".repeat(200 * 1024) },
    });
    assert.equal(res.status, 413);
    assert.equal(res.json.success, false);
  });
});

describe("rate limits", () => {
  it("limit failed logins, registrations and AI calls", async () => {
    const app = await startApp({ authLimit: 2, registerLimit: 2, chatLimit: 2, threadLimit: 1000 });
    try {
      const statuses = async (path, body) => {
        const out = [];
        for (let i = 0; i < 3; i++) out.push(await app.request("POST", path, { body }));
        assert.equal(out[2].json.success, false);
        return out.map((r) => r.status);
      };
      const creds = { email: "nobody@example.com", password: "password1" };
      assert.deepEqual(await statuses("/api/auth/login", creds), [401, 401, 429]);
      assert.deepEqual(await statuses("/api/auth/register", {}), [400, 400, 429]);
      assert.deepEqual(
        await statuses("/api/chats/chat/stream", { threadId: `thread_${randomUUID()}`, message: "x" }),
        [200, 200, 429]
      );
      // Other routes are unaffected
      assert.equal((await app.request("GET", "/api/health")).status, 200);
    } finally {
      await app.close();
    }
  });

  it("let 100 people behind one IP address sign up and chat, but not guess passwords", async () => {
    const app = await startApp({ accountLimit: 1000 }); // The limit per email is tested elsewhere
    try {
      // Sends one request more than the limit; only that one may be refused
      const refusedAfter = async (limit, path, body) => {
        for (let i = 0; i < limit; i++) {
          assert.notEqual((await app.request("POST", path, { body })).status, 429, `${path} refused request ${i + 1}`);
        }
        assert.equal((await app.request("POST", path, { body })).status, 429);
      };
      // Invalid bodies count as well and need no password hashing or AI reply
      await refusedAfter(100, "/api/auth/register", {});
      await refusedAfter(200, "/api/chats/chat/stream", {});
      await refusedAfter(20, "/api/chat", {});
      await refusedAfter(10, "/api/auth/login", {});
    } finally {
      await app.close();
    }
  });

  it("limit the authenticated AI endpoints too", async () => {
    const app = await startApp({ authLimit: 10, aiLimit: 1, threadLimit: 1000 });
    try {
      assert.equal((await app.request("POST", "/api/gemini", { body: {} })).status, 401);
      assert.equal((await app.request("POST", "/api/chat", { body: {} })).status, 429);
    } finally {
      await app.close();
    }
  });
});

describe("environment options", () => {
  const withEnv = async (env, fn) => {
    Object.assign(process.env, env);
    const app = await startApp();
    try {
      await fn(app);
    } finally {
      await app.close();
      for (const name of Object.keys(env)) delete process.env[name];
    }
  };
  const allowedOrigin = async (app, origin) =>
    (await fetch(`${app.base}/api/health`, { headers: { Origin: origin } })).headers.get("access-control-allow-origin");

  it("allows every origin by default and only CORS_ORIGIN when set", async () => {
    await withEnv({}, async (app) => {
      assert.equal(await allowedOrigin(app, "https://any.example"), "*");
    });
    await withEnv({ CORS_ORIGIN: "https://a.example/, https://b.example" }, async (app) => {
      assert.equal(await allowedOrigin(app, "https://a.example"), "https://a.example");
      assert.equal(await allowedOrigin(app, "https://b.example"), "https://b.example");
      assert.equal(await allowedOrigin(app, "https://evil.example"), null);
    });
  });

  it("trusts one proxy hop on Render and none locally", async () => {
    const { trustProxyHops } = await import("../config/env.js");
    assert.equal(trustProxyHops(), 0);
    await withEnv({ RENDER: "true" }, async () => assert.equal(trustProxyHops(), 1));
    await withEnv({ TRUST_PROXY_HOPS: "2" }, async () => assert.equal(trustProxyHops(), 2));
  });
});
