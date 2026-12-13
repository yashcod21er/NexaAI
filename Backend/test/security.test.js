import { startApp } from "./helpers.js";
import { after, before, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import User from "../models/user.js";
import Thread from "../models/thread.js";
import { passwordProblem } from "../utils/password.js";

const PASSWORD = "correct-horse-9";
const NEW_PASSWORD = "battery-staple-4";

describe("account security", () => {
  let app;
  before(async () => {
    app = await startApp();
  });
  after(() => app.close());

  const login = (email, password) => app.request("POST", "/api/auth/login", { body: { email, password } });
  const me = async (token) => (await app.request("GET", "/api/auth/me", { token })).status;

  it("refuses weak passwords", () => {
    for (const weak of ["short1", "password1", "Password123!", "12345678", "aaaaaaaaaa", "QWERTY2026", "x".repeat(73)]) {
      assert.ok(passwordProblem(weak), weak);
    }
    const owner = { email: "ada.lovelace@example.com", name: "Ada Lovelace" };
    for (const own of ["ada.lovelace@example.com", "ada.lovelace", "AdaLovelace1815"]) {
      assert.match(passwordProblem(own, owner), /name or email/, own);
    }
    for (const fine of [PASSWORD, "tr4in to leipzig", "नमस्तेदुनिया"]) assert.equal(passwordProblem(fine, owner), null, fine);
  });

  it("refuses weak passwords and malformed emails at sign-up", async () => {
    const body = { name: "Weak", email: "weak@example.com", password: "password1" };
    assert.equal((await app.request("POST", "/api/auth/register", { body })).status, 400);
    const badEmail = { ...body, email: "not-an-email", password: PASSWORD };
    assert.equal((await app.request("POST", "/api/auth/register", { body: badEmail })).status, 400);
  });

  it("changes the password and signs out the other devices", async () => {
    const user = await app.register();
    const other = (await login(user.email, PASSWORD)).json.token;
    const change = (body) => app.request("POST", "/api/auth/password", { token: user.token, body });

    assert.equal((await change({ currentPassword: "wrong-password", newPassword: NEW_PASSWORD })).status, 403);
    assert.equal((await change({ currentPassword: PASSWORD, newPassword: "short" })).status, 400);
    assert.equal((await change({ currentPassword: PASSWORD, newPassword: PASSWORD })).status, 400);
    assert.equal((await change({ currentPassword: { $ne: "" }, newPassword: NEW_PASSWORD })).status, 400);
    assert.equal(await me(other), 200);

    const changed = await change({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD });
    assert.equal(changed.status, 200);
    assert.equal(changed.json.user.password, undefined);
    assert.deepEqual([await me(changed.json.token), await me(user.token), await me(other)], [200, 401, 401]);
    assert.equal((await login(user.email, PASSWORD)).status, 401);
    assert.equal((await login(user.email, NEW_PASSWORD)).status, 200);
  });

  it("logs out the other devices only", async () => {
    const user = await app.register();
    const res = await app.request("POST", "/api/auth/logout-others", { token: user.token });
    assert.deepEqual([await me(res.json.token), await me(user.token)], [200, 401]);
    // A signed-out session can't use the chats either
    assert.equal((await app.request("GET", "/api/chats/threads", { token: user.token })).status, 401);
  });

  it("deletes the account with its chats", async () => {
    const user = await app.register();
    const { thread } = (await app.request("POST", "/api/chats/new-thread", { token: user.token, body: {} })).json;
    const remove = (password) => app.request("POST", "/api/auth/delete-account", { token: user.token, body: { password } });

    assert.equal((await remove("wrong-password")).status, 403);
    assert.equal(await me(user.token), 200);
    assert.equal((await remove(PASSWORD)).status, 200);
    assert.equal(await me(user.token), 401);
    assert.equal((await login(user.email, PASSWORD)).status, 401);
    assert.equal((await app.request("GET", `/api/chats/thread/${thread.threadId}`)).status, 404);
  });

  it("needs a session for every account change", async () => {
    for (const path of ["password", "logout-others", "delete-account"]) {
      assert.equal((await app.request("POST", `/api/auth/${path}`, { body: {} })).status, 401, path);
    }
  });

  it("sends security headers", async () => {
    const { headers } = await app.request("GET", "/api/health");
    const csp = headers.get("content-security-policy");
    assert.match(csp, /frame-ancestors 'none'/);
    assert.doesNotMatch(csp.match(/script-src [^;]*/)[0], /unsafe/);
    assert.equal(headers.get("x-content-type-options"), "nosniff");
    assert.equal(headers.get("x-frame-options"), "DENY");
    assert.equal(headers.get("x-powered-by"), null);
  });
});

describe("password guessing", () => {
  it("locks one email after repeated wrong passwords, known or not, and leaves others alone", async () => {
    const app = await startApp({ authLimit: 1000, accountLimit: 3, aiLimit: 1000, threadLimit: 1000 });
    try {
      const [target, other] = [await app.register(), await app.register()];
      const login = async (email, password) =>
        (await app.request("POST", "/api/auth/login", { body: { email, password } })).status;

      for (const email of [target.email, "nobody@example.com"]) {
        for (let i = 0; i < 3; i += 1) assert.equal(await login(email, "wrong-password"), 401);
        assert.equal(await login(` ${email.toUpperCase()} `, "wrong-password"), 429);
      }
      assert.equal(await login(target.email, PASSWORD), 429);
      assert.equal(await login(other.email, PASSWORD), 200);
    } finally {
      await app.close();
    }
  });
});

describe("account changes and the database", () => {
  let state = 0;

  it("stores changes in the database, and refuses them while it is down", async () => {
    const rows = new Map();
    const deletedThreadsOf = [];
    mock.method(User, "findOne", async (f) => [...rows.values()].find((u) => u.userId === f.userId || u.email === f.email) || null);
    mock.method(User, "create", async (data) => {
      const row = { _id: "id", ...data };
      rows.set(row.userId, row);
      return row;
    });
    mock.method(User, "updateOne", async ({ userId }, { $set }) => rows.set(userId, { ...rows.get(userId), ...$set }));
    mock.method(User, "deleteOne", async ({ userId }) => rows.delete(userId));
    mock.method(Thread, "deleteMany", async ({ userId }) => deletedThreadsOf.push(userId));
    mock.getter(mongoose.connection, "readyState", () => state);

    const app = await startApp();
    try {
      state = 1;
      const user = await app.register();
      const post = (path, token, body = {}) => app.request("POST", `/api/auth/${path}`, { token, body });

      state = 0;
      const change = { currentPassword: PASSWORD, newPassword: NEW_PASSWORD };
      assert.equal((await post("password", user.token, change)).status, 503);
      assert.equal((await post("delete-account", user.token, { password: PASSWORD })).status, 503);
      assert.equal((await app.request("GET", "/api/auth/me", { token: user.token })).status, 200);

      state = 1;
      const { json } = await post("password", user.token, change);
      assert.equal(rows.get(user.userId).tokenVersion, 1);
      assert.equal((await app.request("GET", "/api/auth/me", { token: user.token })).status, 401);

      assert.equal((await post("delete-account", json.token, { password: NEW_PASSWORD })).status, 200);
      assert.equal(rows.size, 0);
      assert.deepEqual(deletedThreadsOf, [user.userId]);
      assert.equal((await app.request("GET", "/api/auth/me", { token: json.token })).status, 401);
    } finally {
      state = 0;
      await app.close();
    }
  });
});
