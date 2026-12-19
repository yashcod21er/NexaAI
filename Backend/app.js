import { trustProxyHops, corsOrigins } from "./config/env.js";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import cors from "cors";
import { rateLimit } from "express-rate-limit";
import { GoogleGenAI } from "@google/genai";
import chatRoutes from "./routes/chats.js";
import authRoutes from "./routes/auth.js";
import { requireAuth } from "./utils/authMiddleware.js";
import { securityHeaders } from "./utils/securityHeaders.js";
import { getClient, publicErrorMessage } from "./services/openaiService.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDistPath = path.resolve(__dirname, "../Frontend/dist");

const DEFAULT_CHAT_MODEL = "gemini-flash-latest";
const MINUTE = 60 * 1000;

// Official Google Gen AI client, created on first use
let genAI = null;
const getGenAI = () => (genAI ??= new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY }));

const limiter = (windowMs, limit, error, options = {}) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { success: false, error },
    ...options,
  });

// Only wrong attempts count towards a limit, not successes or our own failures
const onlyFailedAttempts = {
  skipSuccessfulRequests: true,
  requestWasSuccessful: (req, res) => res.statusCode < 400 || res.statusCode >= 500,
};

const status = () => ({
  status: "online",
  message: "NexaAI Backend is running with Gemini API!",
  models: ["gemini-flash-latest", "gemini-3.6-flash", "gemini-flash-lite-latest"],
});

// Validates the raw chat endpoints' input; returns an error message or null
const invalidChatInput = ({ messages, message, model }) => {
  if (messages != null && !Array.isArray(messages)) return "messages must be an array";
  if (message != null && typeof message !== "string") return "message must be a string";
  if (model != null && typeof model !== "string") return "model must be a string";
  return null;
};

// The limits are parameters so that tests can exercise and relax them.
// Sign-ups and chat messages have room for a class or an office behind one shared IP address.
const createApp = ({
  authLimit = 10,
  accountLimit = 5,
  registerLimit = 100,
  chatLimit = 200,
  aiLimit = 20,
  threadLimit = 300,
} = {}) => {
  const app = express();

  app.set("trust proxy", trustProxyHops());

  // Middleware
  app.use(securityHeaders(frontendDistPath));
  const origins = corsOrigins();
  app.use(origins.length > 0 ? cors({ origin: origins }) : cors());

  // Rate limits, per client IP. They run before body parsing so rejected requests stay cheap.
  const tooManyAttempts = "Too many attempts. Please try again in a few minutes.";
  const tooManyRequests = "Too many requests. Please slow down and try again shortly.";
  app.use(
    ["/api/auth/login", "/api/auth/password", "/api/auth/delete-account"],
    limiter(15 * MINUTE, authLimit, tooManyAttempts, onlyFailedAttempts)
  );
  app.use("/api/auth/register", limiter(15 * MINUTE, registerLimit, tooManyAttempts));
  app.use("/api/chats/chat", limiter(MINUTE, chatLimit, tooManyRequests));
  app.use("/api/chats", limiter(MINUTE, threadLimit, tooManyRequests));
  // The raw AI endpoints also authenticate before the body is read
  app.post(["/api/chat", "/api/chat/stream", "/api/gemini"], limiter(MINUTE, aiLimit, tooManyRequests), requireAuth);

  // Chat accepts attachments: the frontend allows 25 MB per file, ~34 MB once base64-encoded
  app.use("/api/chats/chat", express.json({ limit: "50mb" }));
  // Both formats are read here, or the limit below would not see the email of a form-encoded login
  app.use("/api/auth", express.json({ limit: "100kb" }), express.urlencoded({ extended: false, limit: "100kb" }));
  // Wrong passwords per email address, from any number of IPs. It treats unknown addresses
  // the same, so being locked out says nothing about whether an account exists.
  app.post(
    "/api/auth/login",
    limiter(15 * MINUTE, accountLimit, "Too many wrong passwords for this email. Please try again in 15 minutes.", {
      ...onlyFailedAttempts,
      keyGenerator: (req) => (typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : ""),
    })
  );
  // The same for guesses made with a stolen session
  app.post(
    ["/api/auth/password", "/api/auth/delete-account"],
    requireAuth,
    limiter(15 * MINUTE, accountLimit, "Too many wrong passwords. Please try again in 15 minutes.", {
      skipSuccessfulRequests: true,
      requestWasSuccessful: (req, res) => res.statusCode !== 403,
      keyGenerator: (req) => req.userId,
    })
  );
  app.use(express.json({ limit: "10mb" }));
  app.use(express.urlencoded({ extended: true, limit: "1mb" }));

  // Routes
  app.use("/api/auth", authRoutes);
  app.use("/api/chats", chatRoutes);

  // Health check endpoint
  app.get("/api/health", (req, res) => {
    res.json(status());
  });

  // Chat endpoint using OpenAI SDK (compatible with ChatGPT/OpenAI frontend callers)
  app.post("/api/chat", async (req, res) => {
    try {
      const body = req.body ?? {};
      const invalid = invalidChatInput(body);
      if (invalid) return res.status(400).json({ success: false, error: invalid });

      const { messages, message, model } = body;
      const completion = await getClient().chat.completions.create({
        model: model || DEFAULT_CHAT_MODEL,
        messages: messages || [{ role: "user", content: message || "Hello" }],
      });

      res.json({
        success: true,
        reply: completion.choices[0].message.content,
        raw: completion,
      });
    } catch (error) {
      console.error("OpenAI Chat API error:", error);
      res.status(500).json({
        success: false,
        error: publicErrorMessage(error),
      });
    }
  });

  // Streaming Chat endpoint using OpenAI SDK
  app.post("/api/chat/stream", async (req, res) => {
    // Aborts the upstream generation as soon as the client goes away
    const controller = new AbortController();
    res.on("close", () => {
      if (!res.writableFinished) controller.abort();
    });

    try {
      const body = req.body ?? {};
      const invalid = invalidChatInput(body);
      if (invalid) return res.status(400).json({ success: false, error: invalid });

      const { messages, message, model } = body;

      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");

      const stream = await getClient().chat.completions.create(
        {
          model: model || DEFAULT_CHAT_MODEL,
          messages: messages || [{ role: "user", content: message || "Hello" }],
          stream: true,
        },
        { signal: controller.signal }
      );

      for await (const chunk of stream) {
        if (controller.signal.aborted) return;
        const content = chunk.choices[0]?.delta?.content || "";
        if (content) {
          res.write(`data: ${JSON.stringify({ content })}\n\n`);
        }
      }
      if (controller.signal.aborted) return;

      res.write("data: [DONE]\n\n");
      res.end();
    } catch (error) {
      if (controller.signal.aborted) return;
      console.error("OpenAI Stream API error:", error);
      if (!res.headersSent) {
        res.status(500).json({ success: false, error: publicErrorMessage(error) });
      } else {
        res.write("data: [DONE]\n\n");
        res.end();
      }
    }
  });

  // Alternative endpoint using native Google GenAI Interactions API
  app.post("/api/gemini", async (req, res) => {
    try {
      const { prompt, model } = req.body ?? {};
      const isOptionalString = (v) => v == null || typeof v === "string";
      if (!isOptionalString(prompt) || !isOptionalString(model)) {
        return res.status(400).json({ success: false, error: "prompt and model must be strings" });
      }

      const interaction = await getGenAI().interactions.create({
        model: model || DEFAULT_CHAT_MODEL,
        input: prompt || "Explain how AI works in a few words",
      });

      res.json({
        success: true,
        reply: interaction.output_text,
      });
    } catch (error) {
      console.error("GoogleGenAI API error:", error);
      res.status(500).json({
        success: false,
        error: publicErrorMessage(error),
      });
    }
  });

  // Unknown API routes get JSON, never the SPA
  app.use("/api", (req, res) => {
    res.status(404).json({ success: false, error: "API route not found" });
  });

  // Serve static frontend build if present: "/" is the website, "/chat" the app
  app.use(express.static(frontendDistPath, { extensions: ["html"] }));

  // Root handler: the website if built, otherwise a status document
  app.get("/", (req, res) => {
    res.sendFile(path.join(frontendDistPath, "index.html"), (err) => {
      if (err && !res.headersSent) {
        res.json(status());
      }
    });
  });

  // Missing files are 404s; any other unknown address opens the website
  app.get("/{*splat}", (req, res, next) => {
    if (path.extname(req.path)) return next();
    const page = req.path.startsWith("/chat/") ? "chat.html" : "index.html";
    res.sendFile(path.join(frontendDistPath, page), (err) => {
      if (err && !res.headersSent) next();
    });
  });

  // JSON errors, including malformed (400) and oversized (413) request bodies.
  // Express identifies error handlers by their four parameters.
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const code = err.status >= 400 && err.status < 500 ? err.status : 500;
    if (code === 500) console.error("Unhandled error:", err);
    res.status(code).json({
      success: false,
      error: code === 500 ? "Internal server error" : err.message,
    });
  });

  return app;
};

export default createApp;
