import { startApp } from "./helpers.js";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";

let app;
before(async () => {
  app = await startApp();
});
after(() => app.close());

const THREAD = "thread_3f2b8c1e-6a4d-4e0f-9b7a-1c2d3e4f5a6b";

test("an expired or invalid token is rejected on thread routes, never downgraded to guest", async () => {
  const expired = jwt.sign({ userId: "user_x" }, process.env.JWT_SECRET, { expiresIn: -10 });

  for (const token of [expired, "not-a-token"]) {
    const attempts = [
      ["GET", "/api/chats/threads"],
      ["GET", `/api/chats/thread/${THREAD}`],
      ["DELETE", `/api/chats/thread/${THREAD}`],
      ["POST", "/api/chats/new-thread", {}],
      ["POST", "/api/chats/chat/stream", { threadId: THREAD, message: "hi" }],
    ];
    for (const [method, path, body] of attempts) {
      const res = await app.request(method, path, { token, body });
      assert.equal(res.status, 401, `${method} ${path}`);
    }
  }

  // Nothing was stored under the id
  assert.equal((await app.request("GET", `/api/chats/thread/${THREAD}`)).status, 404);
});

test("no token still means guest", async () => {
  const res = await app.request("POST", "/api/chats/chat/stream", {
    body: { threadId: THREAD, message: "hi" },
  });
  assert.equal(res.status, 200);
});
