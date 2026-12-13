// Overlapping account changes, database outages and ways around the password-guessing limits
import { startApp } from "./helpers.js";
import { after, before, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import User from "../models/user.js";
import Thread from "../models/thread.js";
import { deleteUser, findUser } from "../services/userStore.js";
import { checkPassword } from "../utils/password.js";

const PASSWORD = "correct-horse-9";
const NEW_PASSWORD = "battery-staple-4";

// A users collection with the parts of MongoDB the store relies on
const rows = new Map(); // userId -> row
let state = 0;
const versionMatches = (row, wanted) =>
  wanted?.$in ? wanted.$in.includes(row.tokenVersion ?? null) : row.tokenVersion === wanted;

let app;
before(async () => {
  mock.method(User, "findOne", async (f) => {
    const row = [...rows.values()].find((u) => u.userId === f.userId || u.email === f.email);
    return row ? { ...row } : null;
  });
  mock.method(User, "create", async (data) => {
    const row = { _id: `id-${data.userId}`, ...data };
    rows.set(row.userId, row);
    return { ...row };
  });
  mock.method(User, "updateOne", async ({ userId, tokenVersion }, { $set }) => {
    const row = rows.get(userId);
    if (!row || !versionMatches(row, tokenVersion)) return { matchedCount: 0 };
    Object.assign(row, $set);
    return { matchedCount: 1 };
  });
  mock.method(User, "deleteOne", async ({ userId }) => rows.delete(userId));
  mock.method(Thread, "deleteMany", async () => {});
  mock.getter(mongoose.connection, "readyState", () => state);
  app = await startApp();
});
after(() => app.close());
beforeEach(() => {
  state = 0;
  delete process.env.MONGODB_URI;
});

const post = (path, { token, ...body } = {}, on = app) => on.request("POST", `/api/auth/${path}`, { token, body });
const me = async (token) => (await app.request("GET", "/api/auth/me", { token })).status;
const statuses = (responses) => responses.map((r) => r.status).sort();

describe("overlapping requests", () => {
  for (const [place, dbState] of [["memory", 0], ["the database", 1]]) {
    it(`a session can't outlive a password change made at the same moment, in ${place}`, async () => {
      state = dbState;
      const user = await app.register();
      // As for an account from before tokenVersion existed
      if (dbState) delete rows.get(user.userId).tokenVersion;

      const results = await Promise.all([
        post("password", { token: user.token, currentPassword: PASSWORD, newPassword: NEW_PASSWORD }),
        post("logout-others", { token: user.token }),
      ]);
      assert.deepEqual(statuses(results), [200, 401]);

      const winner = results.find((r) => r.status === 200);
      assert.deepEqual([await me(winner.json.token), await me(user.token)], [200, 401]);
    });
  }

  it("one email can't be registered twice", async () => {
    const body = { name: "Twin", email: "twin@example.com", password: PASSWORD };
    assert.deepEqual(statuses(await Promise.all([post("register", body), post("register", body)])), [201, 409]);
  });

  it("a slow lookup does not bring back a deleted account", async () => {
    state = 1;
    const { userId } = await app.register();
    const account = await findUser({ userId });

    const { promise, resolve } = Promise.withResolvers();
    User.findOne.mock.mockImplementationOnce(() => promise);
    const lookup = findUser({ userId });
    await deleteUser(account);
    resolve(account);
    await lookup;

    state = 0;
    assert.equal(await findUser({ userId }), null);
  });
});

describe("database outages", () => {
  it("an account found to be gone stays gone", async () => {
    state = 1;
    const user = await app.register();
    rows.delete(user.userId); // By another server, for example
    assert.equal(await me(user.token), 401);
    state = 0;
    assert.equal(await me(user.token), 401);
  });

  it("login says so instead of calling the password wrong, and does not count it as a guess", async () => {
    process.env.MONGODB_URI = "mongodb://127.0.0.1:1/never-connected";
    const limited = await startApp({ authLimit: 1, accountLimit: 1, aiLimit: 1000, threadLimit: 1000 });
    try {
      const user = await app.register(); // With the database down: known to this server
      assert.equal((await post("login", { email: user.email, password: PASSWORD }, limited)).status, 200);
      for (let i = 0; i < 3; i += 1) {
        const res = await post("login", { email: "elsewhere@example.com", password: PASSWORD }, limited);
        assert.equal(res.status, 503);
      }
    } finally {
      await limited.close();
    }
  });

  it("a refused account deletion leaves the chats alone", async () => {
    state = 1;
    const { token } = await app.register();
    state = 0;
    const { thread } = (await app.request("POST", "/api/chats/new-thread", { token, body: {} })).json;
    assert.equal((await post("delete-account", { token, password: PASSWORD })).status, 503);
    assert.equal((await app.request("GET", `/api/chats/thread/${thread.threadId}`, { token })).status, 200);
  });
});

describe("guessing limits", () => {
  let limited;
  before(async () => {
    limited = await startApp({ authLimit: 1000, accountLimit: 3, aiLimit: 1000, threadLimit: 1000 });
  });
  after(() => limited.close());

  it("count form-encoded logins towards the same email", async () => {
    const { email } = await app.register();
    const formLogin = async () =>
      (await fetch(`${limited.base}/api/auth/login`, {
        method: "POST",
        body: new URLSearchParams({ email, password: "wrong-password" }),
      })).status;

    for (let i = 0; i < 3; i += 1) assert.equal((await post("login", { email, password: "wrong" }, limited)).status, 401);
    assert.equal(await formLogin(), 429);
  });

  it("stop a stolen session from guessing the password, for that account only", async () => {
    const [target, other] = [await app.register(), await app.register()];
    const change = async ({ token }, currentPassword, newPassword = NEW_PASSWORD) =>
      (await post("password", { token, currentPassword, newPassword }, limited)).status;

    // A new password that is refused is not a guess
    for (let i = 0; i < 4; i += 1) assert.equal(await change(target, PASSWORD, "short"), 400);
    for (let i = 0; i < 3; i += 1) assert.equal(await change(target, "wrong-password"), 403);
    assert.equal(await change(target, PASSWORD), 429);
    assert.equal((await post("delete-account", { token: target.token, password: PASSWORD }, limited)).status, 429);
    assert.equal(await change(other, PASSWORD), 200);
  });
});

it("an account without a password can't be logged in to", async () => {
  // The text behind the stand-in hash that unknown accounts are compared with
  assert.equal(await checkPassword("no such account", { userId: "user_x" }), false);
  assert.equal(await checkPassword("no such account", null), false);
});
