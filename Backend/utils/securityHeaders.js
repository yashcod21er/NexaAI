import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import helmet from "helmet";

// The built pages hold a few small inline scripts. Allowing exactly those by their hash
// keeps every other inline script, such as an injected one, from running.
const inlineScriptHashes = (dir) => {
  let pages = [];
  try {
    pages = readdirSync(dir).filter((name) => name.endsWith(".html"));
  } catch {
    return []; // The frontend is not built
  }
  const hashes = pages.flatMap((page) =>
    [...readFileSync(path.join(dir, page), "utf8").matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
      // Browsers hash the script with its line endings read as \n
      ([, code]) => `'sha256-${createHash("sha256").update(code.replace(/\r\n?/g, "\n")).digest("base64")}'`
    )
  );
  return [...new Set(hashes)];
};

export const securityHeaders = (frontendDir) =>
  helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", ...inlineScriptHashes(frontendDir)],
        scriptSrcAttr: ["'none'"],
        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
        fontSrc: ["'self'", "https://fonts.gstatic.com"],
        // No pictures from other sites: an address in a reply could carry the chat out with it
        imgSrc: ["'self'", "data:", "blob:"],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
      },
    },
    xFrameOptions: { action: "deny" },
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },
  });
