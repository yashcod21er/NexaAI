import crypto from "node:crypto";
import { isProduction } from "./env.js";

// Values that were published in this repository and therefore are not secrets
const PUBLIC_VALUES = new Set([
  "nexaai_default_secret_jwt_key_2026",
  "your_super_secret_jwt_key_here",
]);

let cachedSecret = null;

// Resolved lazily and cached so signing and verification always share one secret.
// Called at startup by server.js, which makes a missing production secret fatal.
export const getJwtSecret = () => {
  if (cachedSecret) return cachedSecret;

  const configured = (process.env.JWT_SECRET || "").trim();
  if (configured && !PUBLIC_VALUES.has(configured)) {
    cachedSecret = configured;
    return cachedSecret;
  }

  if (isProduction()) {
    throw new Error("JWT_SECRET must be set to a private value in production.");
  }

  console.warn(
    "⚠️ JWT_SECRET is not set (or is a placeholder). Using a random secret for this process; sessions will not survive a restart."
  );
  cachedSecret = crypto.randomBytes(48).toString("hex");
  return cachedSecret;
};
