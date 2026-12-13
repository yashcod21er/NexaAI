import { events, gemini, startApp, waitFor } from "./helpers.js";
import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";

const uuidId = () => `thread_${randomUUID()}`;

let app, alice, bob;
before(async () => {
  app = await startApp();
  alice = await app.register();
  bob = await app.register();
});
after(() => app.close());
beforeEach(() => gemini.reset());

const newThread = async (token) =>
  (await app.request("POST", "/api/chats/new-thread", { token, body: { title: "T" } })).json.thread;
const getThread = (id, token) => app.request("GET", `/api/chats/thread/${id}`, { token });
const post = (path, body, token) => app.request("POST", `/api/chats/${path}`, { body, token });

describe("thread ownership", () => {
  it("lets the owner read, post to and delete a thread", async () => {
    const { threadId } = await newThread(alice.token);
    assert.equal((await getThread(threadId, alice.token)).status, 200);
    assert.equal((await post("chat/stream", { threadId, message: "hi" }, alice.token)).status, 200);
    assert.equal((await getThread(threadId, alice.token)).json.thread.messages.length, 2);

    const del = await app.request("DELETE", `/api/chats/thread/${threadId}`, { token: alice.token });
    assert.equal(del.status, 200);
    assert.equal((await getThread(threadId, alice.token)).status, 404);
  });

  it("hides a thread from other users and guests with the same 404 as a missing thread", async () => {
    const { threadId } = await newThread(alice.token);
    const missing = await getThread(uuidId(), bob.token);
    assert.equal(missing.status, 404);

    // Invalid tokens get a uniform 401 instead: see expired-token.test.js
    for (const token of [bob.token, undefined]) {
      const attempts = [
        await getThread(threadId, token),
        await app.request("DELETE", `/api/chats/thread/${threadId}`, { token }),
        await post("", { threadId, userId: alice.userId }, token),
        await post("chat", { threadId, message: "x", userId: alice.userId }, token),
        await post("chat/stream", { threadID: threadId, message: "x", userId: alice.userId }, token),
      ];
      for (const res of attempts) {
        assert.equal(res.status, 404);
        assert.deepEqual(res.json, missing.json);
      }
    }

    const { thread } = (await getThread(threadId, alice.token)).json;
    assert.equal(thread.userId, alice.userId);
    assert.equal(thread.messages.length, 0);
    assert.deepEqual(gemini.requestedModels, []);
  });

  it("lists only the token user's threads and ignores a forged userId", async () => {
    const { threadId } = await newThread(alice.token);
    const list = (token, query = "") => app.request("GET", `/api/chats/threads${query}`, { token });

    const own = (await list(alice.token)).json.threads;
    assert.ok(own.some((t) => t.threadId === threadId));
    assert.ok(own.every((t) => t.userId === alice.userId));

    const forged = await list(bob.token, `?userId=${alice.userId}`);
    assert.ok(forged.json.threads.every((t) => t.userId === bob.userId));
  });

  it("returns an empty list to guests", async () => {
    await newThread();
    for (const query of ["", "?userId=guest_user", `?userId=${alice.userId}`, "?userId[$ne]=x"]) {
      const res = await app.request("GET", `/api/chats/threads${query}`);
      assert.equal(res.status, 200);
      assert.deepEqual(res.json, { success: true, threads: [] });
    }
  });

  it("ignores userId in bodies when creating threads", async () => {
    const created = await app.request("POST", "/api/chats/new-thread", {
      token: bob.token,
      body: { userId: alice.userId },
    });
    assert.equal(created.json.thread.userId, bob.userId);

    const threadId = uuidId();
    await post("chat/stream", { threadId, message: "hi", userId: alice.userId });
    assert.equal((await getThread(threadId)).json.thread.userId, "guest_user");
  });
});

describe("guest threads", () => {
  it("get random ids and are reachable by id", async () => {
    const thread = await newThread();
    assert.match(thread.threadId, /^thread_[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
    assert.equal((await getThread(thread.threadId)).status, 200);
  });

  it("keep the frontend's random ids across messages", async () => {
    for (const threadId of [uuidId(), `thread_${randomBytes(16).toString("hex")}`]) {
      for (const message of ["one", "two"]) {
        const res = await post("chat/stream", { threadID: threadId, threadId, message });
        assert.equal(events(res.text).at(-1).threadId, threadId);
      }
      assert.equal((await getThread(threadId)).json.thread.messages.length, 4);
    }
  });

  it("never live under a guessable id", async () => {
    const weak = `thread_${Date.now()}`;
    const res = await post("chat/stream", { threadId: weak, message: "secret" });
    const { threadId } = events(res.text).at(-1);
    assert.notEqual(threadId, weak);
    assert.equal((await getThread(weak)).status, 404);
    assert.equal((await getThread(threadId)).status, 200);
  });

  it("can be claimed by a signed-in user, after which only they have access", async () => {
    const claims = [
      (threadId) => post("", { threadId, userId: bob.userId }, alice.token),
      (threadId) => post("chat/stream", { threadId, message: "mine now" }, alice.token),
      (threadId) => post("chat", { threadId, message: "mine now" }, alice.token),
    ];
    for (const claim of claims) {
      const threadId = uuidId();
      await post("chat/stream", { threadId, message: "as guest" });
      assert.equal((await claim(threadId)).status, 200);
      assert.equal((await getThread(threadId, alice.token)).json.thread.userId, alice.userId);
      assert.equal((await getThread(threadId)).status, 404);
      assert.equal((await getThread(threadId, bob.token)).status, 404);
    }
  });

  it("are not claimed by a signed-in user merely reading them", async () => {
    const { threadId } = await newThread();
    assert.equal((await getThread(threadId, alice.token)).status, 200);
    assert.equal((await getThread(threadId)).json.thread.userId, "guest_user");
  });
});

describe("signed-in users", () => {
  it("may use a client-chosen legacy id, which stays private", async () => {
    const threadId = `thread_${Date.now()}`;
    await post("chat/stream", { threadId, message: "hi" }, alice.token);
    assert.equal((await getThread(threadId, alice.token)).status, 200);
    assert.equal((await getThread(threadId)).status, 404);
    assert.equal((await post("chat/stream", { threadId, message: "x" }, bob.token)).status, 404);
  });
});

describe("input validation", () => {
  it("rejects non-string ids, messages, titles and malformed attachments", async () => {
    const threadId = uuidId();
    const bad = [
      { threadId: { $ne: null }, message: "x" },
      { threadID: ["a"], message: "x" },
      { threadId: "../etc", message: "x" },
      { threadId, message: { $gt: "" } },
      { threadId, message: 5 },
      { threadId },
      { message: "x" },
      { threadId, message: "x", attachments: "nope" },
      { threadId, message: "x", attachments: [null] },
      { threadId, message: "x", attachments: [{ name: "a", textContent: { $ne: 1 } }] },
    ];
    for (const body of bad) {
      for (const path of ["chat", "chat/stream"]) {
        assert.equal((await post(path, body)).status, 400, `${path} ${JSON.stringify(body)}`);
      }
    }
    for (const id of [undefined, { $ne: null }, 5]) {
      assert.equal((await post("", { threadId: id }, alice.token)).status, 400);
    }
    assert.equal((await post("new-thread", { title: { a: 1 } })).status, 400);
    assert.equal((await post("chat")).status, 400);
    assert.deepEqual(gemini.requestedModels, []);
  });

  it("accepts a large attachment", async () => {
    const threadId = uuidId();
    const attachments = [{ id: "a", name: "big.bin", size: 1, type: "text/plain", textContent: "x".repeat(34 * 1024 * 1024) }];
    assert.equal((await post("chat/stream", { threadId, message: "", attachments })).status, 200);
  });

  it("always stores the client's message as the user's", async () => {
    const threadId = uuidId();
    await post("chat", { threadId, message: "x", sender: "nexaAI" });
    assert.equal((await getThread(threadId)).json.thread.messages[0].sender, "user");
  });
});

describe("model selection", () => {
  const DEFAULT = "gemini-3.5-flash-lite";
  const cases = [
    [undefined, DEFAULT],
    ["nexa-4", DEFAULT],
    ["gemini-3.6", "gemini-3.6-flash"],
    ["unknown", DEFAULT],
    ["__proto__", DEFAULT],
    [{ $ne: 1 }, DEFAULT],
  ];

  for (const path of ["chat", "chat/stream"]) {
    it(`maps the model on /${path}`, async () => {
      for (const [model, expected] of cases) {
        gemini.reset();
        const res = await post(path, { threadId: uuidId(), message: "hi", model });
        assert.equal(res.status, 200);
        assert.deepEqual(gemini.requestedModels, [expected]);
      }
    });
  }

  it("falls back through the remaining models exactly once each", async () => {
    const { resolveModelOrder } = await import("../services/openaiService.js");
    const order = resolveModelOrder("gemini-3.6");
    assert.deepEqual([...order].sort(), [...resolveModelOrder()].sort());

    gemini.failModels = new Set(order.slice(0, -1));
    const res = await post("chat/stream", { threadId: uuidId(), message: "hi", model: "gemini-3.6" });
    assert.deepEqual(gemini.requestedModels, order);
    assert.equal(events(res.text).at(-1).fullReply, "Hello there");
  });
});

describe("streaming", () => {
  it("streams tokens, then a done event and the terminator", async () => {
    const threadId = uuidId();
    const res = await post("chat/stream", { threadId, message: "hi" });
    assert.match(res.headers.get("content-type"), /text\/event-stream/);
    assert.deepEqual(events(res.text), [
      { content: "Hello" },
      { content: " there" },
      { done: true, fullReply: "Hello there", threadId },
    ]);
    assert.ok(res.text.endsWith("data: [DONE]\n\n"));
  });

  it("does not persist an empty assistant message", async () => {
    gemini.tokens = [];
    const threadId = uuidId();
    assert.equal((await post("chat/stream", { threadId, message: "hi" })).status, 200);
    const { messages } = (await getThread(threadId)).json.thread;
    assert.deepEqual(messages.map((m) => m.role), ["user"]);
  });

  for (const [name, tokens, roles] of [
    ["keeps the partial reply", ["Partial"], ["user", "model"]],
    ["stores nothing if there was no reply", [], ["user"]],
  ]) {
    it(`stops generating on client disconnect and ${name}`, async () => {
      gemini.tokens = tokens;
      gemini.hang = true;
      const threadId = uuidId();
      const controller = new AbortController();
      const res = await fetch(`${app.base}/api/chats/chat/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ threadId, message: "hi" }),
        signal: controller.signal,
      });
      if (tokens.length > 0) await res.body.getReader().read();
      else await waitFor(() => gemini.requestedModels.length === 1);
      controller.abort();

      await waitFor(() => gemini.aborted);
      await waitFor(async () => (await getThread(threadId)).json.thread.messages.length === roles.length);
      assert.deepEqual((await getThread(threadId)).json.thread.messages.map((m) => m.role), roles);
      // A disconnect is not a model failure: no other model is tried
      assert.equal(gemini.requestedModels.length, 1);
    });
  }
});

describe("regenerating a reply", () => {
  const texts = async (threadId) =>
    (await getThread(threadId)).json.thread.messages.map((m) => `${m.role}:${m.content}`);

  for (const path of ["chat", "chat/stream"]) {
    it(`replaces the last reply and never repeats the question on /${path}`, async () => {
      const threadId = uuidId();
      await post(path, { threadId, message: "first" });
      await post(path, { threadId, message: "second" });
      gemini.reset();
      gemini.tokens = ["New answer"];

      assert.equal((await post(path, { threadId, message: "second", regenerate: true })).status, 200);
      assert.deepEqual(await texts(threadId), [
        "user:first",
        "model:Hello there",
        "user:second",
        "model:New answer",
      ]);
      // The model is asked again without seeing the answer being replaced
      assert.deepEqual(gemini.requests[0].messages.slice(1).map((m) => m.content), ["first", "Hello there", "second"]);
    });
  }

  it("keeps the old reply when the new one fails", async () => {
    const { resolveModelOrder } = await import("../services/openaiService.js");
    const threadId = uuidId();
    await post("chat/stream", { threadId, message: "hi" });
    gemini.failModels = new Set(resolveModelOrder());
    await post("chat/stream", { threadId, message: "hi", regenerate: true });
    assert.deepEqual(await texts(threadId), ["user:hi", "model:Hello there"]);
  });

  it("asks the question normally when the server never received it", async () => {
    const threadId = uuidId();
    await post("chat/stream", { threadId, message: "hi", regenerate: true });
    assert.deepEqual(await texts(threadId), ["user:hi", "model:Hello there"]);
    await post("chat/stream", { threadId, message: "lost", regenerate: true });
    assert.deepEqual(await texts(threadId), ["user:hi", "model:Hello there", "user:lost", "model:Hello there"]);
  });

  it("cannot be used on another user's thread", async () => {
    const owner = await app.register();
    const other = await app.register();
    const threadId = uuidId();
    await post("chat", { threadId, message: "private" }, owner.token);
    gemini.reset();
    const res = await post("chat", { threadId, message: "private", regenerate: true }, other.token);
    assert.equal(res.status, 404);
    assert.equal(gemini.requests.length, 0);
  });
});

describe("modes", () => {
  it("are off unless switched on with an exact true", async () => {
    for (const body of [{}, { reason: "true", code: 1 }]) {
      gemini.reset();
      await post("chat/stream", { threadId: uuidId(), message: "hi", ...body });
      assert.equal(gemini.requests[0].reasoning_effort, undefined);
      assert.doesNotMatch(gemini.requests[0].messages[0].content, /Code mode/);
    }
  });

  for (const path of ["chat", "chat/stream"]) {
    it(`reach the model on /${path} without changing the stored message`, async () => {
      const threadId = uuidId();
      await post(path, { threadId, message: "hi", reason: true, code: true });
      assert.equal(gemini.requests[0].reasoning_effort, "high");
      assert.match(gemini.requests[0].messages[0].content, /Code mode/);
      assert.equal((await getThread(threadId)).json.thread.messages[0].content, "hi");
    });
  }
});

describe("AI failures", () => {
  it("never show provider details to the visitor or store them as a reply", async () => {
    const { resolveModelOrder, publicErrorMessage } = await import("../services/openaiService.js");
    gemini.failModels = new Set(resolveModelOrder());
    const threadId = uuidId();

    const streamed = events((await post("chat/stream", { threadId, message: "hi" })).text).at(-1);
    assert.equal(streamed.error, "The reply could not be finished. Please try again.");

    const plain = await post("chat", { threadId, message: "again" });
    assert.equal(plain.status, 502);
    assert.equal(plain.json.error, streamed.error);
    assert.deepEqual((await getThread(threadId)).json.thread.messages.map((m) => m.role), ["user", "user"]);

    const missingKey = publicErrorMessage(new Error("Missing credentials. Please pass an `apiKey`"));
    assert.doesNotMatch(missingKey, /apiKey|credentials/);
    assert.match(publicErrorMessage({ status: 429 }), /usage limit/);
  });
});
