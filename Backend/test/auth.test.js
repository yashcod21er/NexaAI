import { startApp } from "./helpers.js";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import jwt from "jsonwebtoken";

const backendDir = fileURLToPath(new URL("..", import.meta.url));

describe("auth", () => {
  let app;
  before(async () => {
    app = await startApp();
  });
  after(() => app.close());

  it("registers, logs in and returns the profile", async () => {
    const email = "ada@example.com";
    const reg = await app.request("POST", "/api/auth/register", {
      body: { name: " Ada ", email: "Ada@Example.com ", password: "correct-horse-9" },
    });
    assert.equal(reg.status, 201);
    assert.equal(reg.json.user.email, email);
    assert.equal(reg.json.user.name, "Ada");
    assert.equal(reg.json.user.password, undefined);

    const login = await app.request("POST", "/api/auth/login", { body: { email, password: "correct-horse-9" } });
    assert.equal(login.status, 200);
    assert.equal(login.json.user.userId, reg.json.user.userId);

    const me = await app.request("GET", "/api/auth/me", { token: login.json.token });
    assert.equal(me.status, 200);
    assert.equal(me.json.user.email, email);
  });

  it("rejects duplicate emails and wrong passwords", async () => {
    const body = { name: "Bob", email: "bob@example.com", password: "correct-horse-9" };
    assert.equal((await app.request("POST", "/api/auth/register", { body })).status, 201);
    assert.equal((await app.request("POST", "/api/auth/register", { body })).status, 409);
    const wrong = await app.request("POST", "/api/auth/login", { body: { ...body, password: "nope-nope" } });
    assert.equal(wrong.status, 401);
  });

  it("rejects non-string credentials", async () => {
    const valid = { name: "Eve", email: "eve@example.com", password: "correct-horse-9" };
    for (const field of ["name", "email", "password"]) {
      for (const value of [{ $ne: null }, ["abcdefgh"], 12345678, null]) {
        const res = await app.request("POST", "/api/auth/register", { body: { ...valid, [field]: value } });
        assert.equal(res.status, 400, `register ${field}=${JSON.stringify(value)}`);
      }
    }
    for (const field of ["email", "password"]) {
      const res = await app.request("POST", "/api/auth/login", { body: { ...valid, [field]: { $gt: "" } } });
      assert.equal(res.status, 400, `login ${field}`);
    }
  });

  it("handles missing and malformed bodies as 400", async () => {
    assert.equal((await app.request("POST", "/api/auth/login")).status, 400);
    const res = await fetch(`${app.base}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{not json",
    });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).success, false);
  });

  it("rejects tokens signed with another secret, unsigned, or without a userId", async () => {
    const forged = [
      jwt.sign({ userId: "user_x" }, "nexaai_default_secret_jwt_key_2026"),
      jwt.sign({ userId: "user_x" }, null, { algorithm: "none" }),
      jwt.sign({ userId: { $ne: null } }, process.env.JWT_SECRET),
      jwt.sign({ email: "a@example.com" }, process.env.JWT_SECRET),
      jwt.sign({ userId: "user_x" }, process.env.JWT_SECRET, { expiresIn: -1 }),
      "garbage",
    ];
    for (const token of forged) {
      assert.equal((await app.request("GET", "/api/auth/me", { token })).status, 401);
    }
  });
});

describe("JWT secret configuration", () => {
  const run = (code, env) =>
    spawnSync(process.execPath, ["--input-type=module", "-e", code], {
      cwd: backendDir,
      encoding: "utf8",
      env: { ...process.env, JWT_SECRET: "", ...env },
    });
  const print = 'import { getJwtSecret as g } from "./config/jwt.js"; console.log(g() === g(), g());';

  it("fails startup in production when missing or a published placeholder", () => {
    for (const JWT_SECRET of ["", "your_super_secret_jwt_key_here"]) {
      const res = run('await import("./server.js");', { NODE_ENV: "production", PORT: "0", JWT_SECRET });
      assert.equal(res.status, 1);
      assert.match(res.stderr, /JWT_SECRET must be set/);
    }
  });

  it("uses a stable random secret per process in development", () => {
    const [a, b] = [run(print), run(print)];
    assert.match(a.stdout, /true [0-9a-f]{96}/);
    assert.match(a.stderr, /JWT_SECRET/);
    assert.notEqual(a.stdout, b.stdout);
  });
});

describe("database configuration", () => {
  it("warns once and does not retry when no URI is configured", () => {
    const res = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        'import c from "./config/db.js"; await c(); await c();' +
          'if (process.getActiveResourcesInfo().includes("Timeout")) process.exit(3); process.exit(0);',
      ],
      {
        cwd: backendDir,
        encoding: "utf8",
        env: { ...process.env, MONGODB_URI: "your_mongodb_atlas_connection_string_here" },
      }
    );
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stderr.match(/MONGODB_URI is not set/g)?.length, 1);
  });
});
