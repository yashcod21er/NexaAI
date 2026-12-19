import { gemini, startApp, events, waitFor } from "./helpers.js";
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createQueue, pauseAfter } from "../services/aiQueue.js";

const refused = (pause) => Object.assign(new Error("refused"), { status: 429, pause });
const broken = () => Object.assign(new Error("broken"), { status: 400 });
const queueOf = (options) => createQueue({ announceEvery: 5, pauseFor: (e) => e.pause ?? 0, ...options });
const quotaError = (quotaId, retryDelay) => ({
  status: 429,
  error: { details: [{ violations: [{ quotaId }] }, ...(retryDelay ? [{ retryDelay }] : [])] },
});

afterEach(() => gemini.reset());

describe("pause after an error", () => {
  it("follows the delay the provider names, within bounds", () => {
    assert.equal(pauseAfter(quotaError("GenerateRequestsPerMinutePerProjectPerModel-FreeTier", "17.2s")), 17_700);
    assert.equal(pauseAfter({ status: 429, message: "Please retry in 8.5s." }), 9_000);
    assert.equal(pauseAfter(quotaError("PerMinute", "900s")), 60_500);
    assert.equal(pauseAfter({ status: 429, message: "no details" }), 15_000);
  });

  it("does not wait for a daily limit, and not at all for other errors", () => {
    assert.ok(pauseAfter(quotaError("GenerateRequestsPerDayPerProjectPerModel-FreeTier", "5s")) > 180_000);
    assert.equal(pauseAfter(broken()), 0);
    assert.equal(pauseAfter(new Error("timeout")), 0);
  });
});

describe("waiting line", () => {
  it("retries refused requests in order until all are answered", { timeout: 5000 }, async () => {
    const queue = queueOf({ maxStarting: 2 });
    let allowed = 3;
    const refill = setInterval(() => (allowed = 3), 40);
    const answered = [];
    const places = [];
    await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        queue
          .run(["a"], async () => {
            if (allowed <= 0) throw refused(30);
            allowed -= 1;
          }, { onWait: (place) => i === 11 && places.push(place) })
          .then(() => answered.push(i))
      )
    );
    clearInterval(refill);
    assert.equal(answered.length, 12);
    assert.ok(answered.indexOf(0) < 3 && answered.indexOf(11) >= 9, `order: ${answered}`);
    assert.equal(places.at(-1), 0);
    assert.ok(places.length > 2 && places.every((p, i) => i === 0 || p <= places[i - 1]), `places: ${places}`);
  });

  it("never starts more than the maximum at once", async () => {
    const queue = queueOf({ maxStarting: 3 });
    let now = 0;
    let most = 0;
    await Promise.all(
      Array.from({ length: 10 }, () =>
        queue.run(["a"], async () => {
          most = Math.max(most, (now += 1));
          await new Promise((r) => setTimeout(r, 5));
          now -= 1;
        })
      )
    );
    assert.equal(most, 3);
  });

  it("skips a paused model and one that failed for good", async () => {
    const queue = queueOf();
    const asked = [];
    const attempt = async (model) => {
      asked.push(model);
      if (model === "a") throw refused(1000);
      if (model === "b") throw broken();
      return model;
    };
    assert.equal(await queue.run(["a", "b", "c"], attempt), "c");
    assert.equal(await queue.run(["a", "b", "c"], attempt), "c");
    assert.deepEqual(asked, ["a", "b", "c", "b", "c"]);
  });

  it("gives up at once when no model will be free in time, and after the longest wait", { timeout: 5000 }, async () => {
    const queue = queueOf({ maxWait: 60 });
    const began = Date.now();
    await assert.rejects(queue.run(["a"], async () => { throw refused(10_000); }), { status: 429 });
    await assert.rejects(queue.run(["a"], async () => assert.fail("a is paused")), { status: 429 });
    assert.ok(Date.now() - began < 50);
    await assert.rejects(queue.run(["b"], async () => { throw refused(5); }), { status: 429 });
    await assert.rejects(queue.run(["c"], async () => { throw broken(); }), { status: 400 });
  });

  it("lets someone leave the line, and refuses more than it can hold", async () => {
    const queue = queueOf({ maxWaiting: 2 });
    const attempt = async () => { throw refused(100_000 / 1000); };
    const leaving = new AbortController();
    const staying = new AbortController();
    const first = queue.run(["a"], attempt, { signal: leaving.signal });
    const second = queue.run(["a"], attempt, { signal: staying.signal });
    await new Promise((r) => setTimeout(r, 20));
    await assert.rejects(queue.run(["a"], attempt), { status: 503 });
    leaving.abort();
    await assert.rejects(first, { name: "AbortError" });
    staying.abort();
    await assert.rejects(second, { name: "AbortError" });
  });
});

describe("chat while the AI is at its limit", () => {
  // As Gemini sends it: a list with one error
  const limitReached = (quotaId, retryDelay) =>
    Response.json([{ error: { code: 429, message: "Quota exceeded", details: [{ violations: [{ quotaId }] }, { retryDelay }] } }], {
      status: 429,
    });
  const ask = (app) =>
    app.request("POST", "/api/chats/chat/stream", { body: { threadId: `thread_${randomUUID()}`, message: "hi" } });

  it("tells the place in line, then streams the reply", { timeout: 10_000 }, async () => {
    const app = await startApp();
    try {
      const until = Date.now() + 1000;
      gemini.refuse = () => (Date.now() < until ? limitReached("PerMinute", "1s") : undefined);
      const list = events((await ask(app)).text);
      assert.equal(list[0].waiting, 1);
      assert.ok(list.some((e) => e.waiting === 0));
      assert.equal(list.at(-1).fullReply, "Hello there");
      // Five models refused it once; the first one free again answered
      await waitFor(() => gemini.requestedModels.length === 6);
    } finally {
      await app.close();
    }
  });

  it("says so at once when the limit per day is used up", { timeout: 5000 }, async () => {
    const app = await startApp();
    try {
      gemini.refuse = () => limitReached("GenerateRequestsPerDayPerProjectPerModel-FreeTier", "3s");
      const list = events((await ask(app)).text);
      assert.match(list.at(-1).error, /usage limit/);
      assert.equal(list.some((e) => e.waiting), false);
    } finally {
      await app.close();
    }
  });
});
