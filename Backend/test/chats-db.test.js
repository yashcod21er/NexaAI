// Runs the chat routes down their MongoDB path, with the model's queries stubbed
import { events, gemini, startApp } from "./helpers.js";
import { after, before, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import User from "../models/user.js";

const store = new Map(); // String(_id) -> raw data
let app, alice, bob, Thread;

const matches = (raw, query) =>
  Object.entries(query).every(([key, value]) => {
    assert.ok(typeof value === "string" || value instanceof mongoose.Types.ObjectId, `${key} must be a plain value`);
    return String(raw[key]) === String(value);
  });
const select = (query) => [...store.values()].filter((raw) => matches(raw, query)).map((raw) => Thread.hydrate(raw));

before(async () => {
  app = await startApp();
  alice = await app.register();
  bob = await app.register();
  ({ default: Thread } = await import("../models/thread.js"));
  // Accounts were registered before the database "connected": they are found in memory
  mock.method(User, "findOne", async () => null);
  mock.method(Thread, "findOne", async (query) => select(query)[0] ?? null);
  mock.method(Thread, "find", (query) => ({ sort: async () => select(query) }));
  mock.method(Thread, "deleteOne", async ({ _id }) => store.delete(String(_id)));
  mock.method(Thread.prototype, "save", async function () {
    await this.validate();
    store.set(String(this._id), this.toObject());
    return this;
  });
  mock.getter(mongoose.connection, "readyState", () => 1);
});
// The mocks are not restored: readyState cannot be redefined, and node --test runs each
// file in its own process
after(() => app.close());
beforeEach(() => {
  store.clear();
  gemini.reset();
});

const get = (id, token) => app.request("GET", `/api/chats/thread/${id}`, { token });
const post = (path, body, token) => app.request("POST", `/api/chats/${path}`, { body, token });

describe("thread ownership with MongoDB", () => {
  it("restricts an owned thread to its owner, by threadId and by _id", async () => {
    const { thread } = (await post("new-thread", { userId: bob.userId }, alice.token)).json;
    assert.equal(thread.userId, alice.userId);

    for (const id of [thread.threadId, thread._id]) {
      assert.equal((await get(id, alice.token)).status, 200);
      for (const token of [bob.token, undefined]) {
        assert.equal((await get(id, token)).status, 404);
        assert.equal((await app.request("DELETE", `/api/chats/thread/${id}`, { token })).status, 404);
      }
    }
    for (const path of ["", "chat", "chat/stream"]) {
      const body = { threadId: thread.threadId, message: "x", userId: alice.userId };
      assert.equal((await post(path, body, bob.token)).status, 404);
    }
    assert.equal(store.size, 1);
    assert.equal(store.get(thread._id).messages.length, 0);

    const list = async (token) => (await app.request("GET", `/api/chats/threads?userId=${alice.userId}`, { token })).json.threads;
    assert.equal((await list(alice.token)).length, 1);
    assert.equal((await list(bob.token)).length, 0);
    assert.equal((await list()).length, 0);

    const del = await app.request("DELETE", `/api/chats/thread/${thread._id}`, { token: alice.token });
    assert.equal(del.status, 200);
    assert.equal(store.size, 0);
  });

  it("does not expose guest threads by ObjectId or legacy guessable id", async () => {
    const legacy = new Thread({ threadId: "thread_1700000000000", messages: [] });
    await legacy.save();
    const { thread } = (await post("new-thread", {})).json;

    for (const id of [String(legacy._id), legacy.threadId, thread._id]) {
      for (const token of [undefined, bob.token]) {
        assert.equal((await get(id, token)).status, 404);
      }
    }
    assert.equal((await get(thread.threadId)).status, 200);

    // Posting to the legacy id starts a separate thread instead of joining it
    for (const token of [undefined, bob.token]) {
      const res = await post("chat/stream", { threadId: legacy.threadId, message: "x" }, token);
      assert.notEqual(events(res.text).at(-1).threadId, legacy.threadId);
    }
    assert.equal(store.get(String(legacy._id)).messages.length, 0);
  });

  it("persists conversations and lets a signed-in user claim a guest thread", async () => {
    const threadId = `thread_${randomUUID()}`;
    await post("chat/stream", { threadId, message: "one" });
    await post("chat/stream", { threadId, message: "two" }, alice.token);

    assert.equal(store.size, 1);
    const [raw] = store.values();
    assert.equal(raw.userId, alice.userId);
    assert.deepEqual(raw.messages.map((m) => m.content), ["one", "Hello there", "two", "Hello there"]);
    assert.equal((await get(threadId)).status, 404);
  });

  it("does not persist an empty assistant message", async () => {
    gemini.tokens = [];
    await post("chat/stream", { threadId: `thread_${randomUUID()}`, message: "hi" });
    const [raw] = store.values();
    assert.deepEqual(raw.messages.map((m) => m.role), ["user"]);
  });
});
