// Imported first by every module that reads process.env, so .env is loaded before
// any of them evaluates (ES-module imports run before the importing module's body).
import "dotenv/config";

// Render sets RENDER=true and NODE_ENV=production for Node services
export const isProduction = () =>
  process.env.NODE_ENV === "production" || Boolean(process.env.RENDER);

// Number of reverse proxies in front of the app. Trusting a proxy that isn't there
// would let clients spoof X-Forwarded-For and dodge rate limits, so default to 0 locally.
export const trustProxyHops = () => {
  const raw = process.env.TRUST_PROXY_HOPS;
  if (raw && /^\d+$/.test(raw)) return Number(raw);
  return isProduction() ? 1 : 0;
};

// Comma-separated allow-list; empty array means "allow all origins"
export const corsOrigins = () =>
  (process.env.CORS_ORIGIN || "")
    .split(",")
    .map((o) => o.trim().replace(/\/+$/, ""))
    .filter(Boolean);
