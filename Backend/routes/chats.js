import { randomUUID } from "node:crypto";
import express from "express";
import mongoose from "mongoose";
import Thread from "../models/thread.js";
import { optionalAuth } from "../utils/authMiddleware.js";
import { documentText } from "../services/documents.js";
import { getNexaaiResponse, getOpenAIStreamResponse, publicErrorMessage } from "../services/openaiService.js";

const router = express.Router();

// Identity for every route below comes from the verified token only (req.userId).
// Any userId in the body or query string is ignored.
router.use(optionalAuth);

const GUEST_ID = "guest_user";

// High-speed in-memory fallback store when MongoDB Atlas is offline or connecting
const memThreads = new Map();

// The oldest chats make room once the ones in memory hold more than this many characters
const MAX_MEMORY = 60_000_000;
const sizeOf = (thread) =>
    thread.messages.reduce(
        (sum, m) =>
            sum +
            500 +
            (m.content?.length ?? 0) * 2 +
            (m.attachments ?? []).reduce((n, a) => n + (a.dataUrl?.length ?? 0) + (a.textContent?.length ?? 0), 0),
        500
    );

const keepInMemory = (thread) => {
    memThreads.delete(thread.threadId); // A Map keeps its order, so this one becomes the newest
    memThreads.set(thread.threadId, thread);
    let total = 0;
    for (const t of memThreads.values()) total += sizeOf(t);
    for (const [id, t] of memThreads) {
        if (total <= MAX_MEMORY || id === thread.threadId) break;
        memThreads.delete(id);
        total -= sizeOf(t);
    }
};

// Helper to check if MongoDB connection is active
const isDbConnected = () => mongoose.connection.readyState === 1;

// ==========================================
// Identity, ids and access control
// ==========================================
const callerOf = (req) => req.userId || GUEST_ID;

// Threads without an owner are guest threads
const ownerOf = (thread) => thread.userId || GUEST_ID;

const isGuestThread = (thread) => ownerOf(thread) === GUEST_ID;

const newThreadId = () => `thread_${randomUUID()}`;

const isValidThreadId = (id) => typeof id === "string" && /^[\w-]{1,128}$/.test(id);

// Holding the id is what grants access to a guest thread, so only random ids qualify:
// a v4 UUID, or 32+ hex digits (the frontend's fallback outside secure contexts)
const isUnguessableId = (id) =>
    /^(thread_)?([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|[0-9a-f]{32,})$/i.test(id);

// Helper to get a thread from DB or Memory. No access checks.
const findThread = async (id, caller) => {
    if (isDbConnected()) {
        try {
            const byThreadId = await Thread.findOne({ threadId: id });
            if (byThreadId) return byThreadId;
            // ObjectIds are predictable, so they only address threads the caller owns
            if (caller !== GUEST_ID && mongoose.isObjectIdOrHexString(id)) {
                const byId = await Thread.findOne({ _id: id, userId: caller });
                if (byId) return byId;
            }
        } catch (e) {
            console.warn("DB findThread fallback to memory:", e.message);
        }
    }
    return memThreads.get(id) || null;
};

const DENIED = Symbol("denied");

// Returns the thread if the caller may use it, DENIED if it belongs to another user,
// or null if it does not exist. DENIED must look the same as "not found" to clients.
const locateThread = async (req, id) => {
    const caller = callerOf(req);
    const thread = await findThread(id, caller);
    if (!thread) return null;
    if (!isGuestThread(thread)) return ownerOf(thread) === caller ? thread : DENIED;
    // A guest thread stored under a guessable id: knowing the id proves nothing
    return isUnguessableId(id) ? thread : null;
};

const threadNotFound = (res) => res.status(404).json({ success: false, error: "Thread not found" });

// Plain data for a thread that does not exist yet. The client's id is replaced when it is
// guessable and ownership would not protect it, or when it is already taken.
const buildThread = async (req, requestedId, title) => {
    const caller = callerOf(req);
    const keepId =
        isUnguessableId(requestedId) ||
        (caller !== GUEST_ID && !(await findThread(requestedId, caller)));

    return {
        userId: caller,
        title,
        threadId: keepId ? requestedId : newThreadId(),
        messages: [],
        createdAt: new Date(),
        updatedAt: new Date(),
    };
};

// Saves a thread to the DB when connected, otherwise (or on failure) to memory.
// `thread` is either a mongoose document or a plain in-memory object.
const storeThread = async (thread) => {
    if (isDbConnected()) {
        try {
            const doc = thread instanceof Thread ? thread : new Thread(thread);
            await doc.save();
            memThreads.delete(doc.threadId);
            return doc;
        } catch (e) {
            console.warn("DB thread save failed, saving to memory:", e.message);
        }
    }
    const plain = thread instanceof Thread ? thread.toObject() : thread;
    keepInMemory(plain);
    return plain;
};

// Used when an account is deleted. Throws if the database could not delete them.
export const deleteThreadsOf = async (userId) => {
    if (isDbConnected()) await Thread.deleteMany({ userId });
    for (const [id, thread] of memThreads) {
        if (thread.userId === userId) memThreads.delete(id);
    }
};

// ==========================================
// Thread routes
// ==========================================

// Create / Associate a thread with the signed-in user (claims a guest thread)
router.post("/", async (req, res) => {
    try {
        const { threadId } = req.body ?? {};

        if (!isValidThreadId(threadId)) {
            return res.status(400).json({ success: false, error: "A valid threadId is required" });
        }

        let thread = await locateThread(req, threadId);
        if (thread === DENIED) return threadNotFound(res);

        if (!thread) {
            thread = await buildThread(req, threadId, "New Chat");
        } else if (isGuestThread(thread)) {
            thread.userId = callerOf(req);
        }

        res.json({ success: true, thread: await storeThread(thread) });
    } catch (error) {
        console.error("Thread associate error:", error);
        res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
    }
});

// Create a new thread
router.post("/new-thread", async (req, res) => {
    try {
        const { title } = req.body ?? {};
        if (title != null && typeof title !== "string") {
            return res.status(400).json({ success: false, error: "title must be a string" });
        }

        const thread = await buildThread(req, newThreadId(), title?.slice(0, 200) || "New Chat");
        res.json({ success: true, thread: await storeThread(thread) });
    } catch (error) {
        console.error("Create thread error:", error);
        res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
    }
});

// Get all threads for the signed-in user (guests have no server-side list)
router.get("/threads", async (req, res) => {
    try {
        const caller = callerOf(req);
        if (caller === GUEST_ID) {
            return res.json({ success: true, threads: [] });
        }

        let dbThreads = [];
        if (isDbConnected()) {
            try {
                dbThreads = await Thread.find({ userId: caller }).sort({ updatedAt: -1 });
            } catch (dbErr) {
                console.warn("Fetch threads from DB failed, using memory:", dbErr.message);
            }
        }

        const memUserThreads = Array.from(memThreads.values()).filter((t) => t.userId === caller);

        // Merge DB threads with in-memory threads without duplicates
        const threadMap = new Map();
        for (const t of [...dbThreads, ...memUserThreads]) {
            const id = t.threadId || String(t._id);
            if (!threadMap.has(id)) {
                threadMap.set(id, t);
            }
        }

        const merged = Array.from(threadMap.values()).sort(
            (a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt)
        );

        res.json({ success: true, threads: merged });
    } catch (error) {
        console.error("Thread fetch error:", error);
        res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
    }
});

// Get a single thread by id
router.get("/thread/:id", async (req, res) => {
    try {
        const thread = await locateThread(req, req.params.id);
        if (!thread || thread === DENIED) return threadNotFound(res);

        res.json({ success: true, thread });
    } catch (error) {
        console.error("Thread fetch error:", error);
        res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
    }
});

// Delete a thread by id
router.delete("/thread/:id", async (req, res) => {
    try {
        const thread = await locateThread(req, req.params.id);
        if (!thread || thread === DENIED) return threadNotFound(res);

        if (thread instanceof Thread) {
            await Thread.deleteOne({ _id: thread._id });
        }
        // Also drop an in-memory copy left over from a DB outage
        const memCopy = memThreads.get(thread.threadId);
        if (memCopy && ownerOf(memCopy) === ownerOf(thread)) {
            memThreads.delete(thread.threadId);
        }

        res.json({ success: true, message: "Thread deleted successfully", thread });
    } catch (error) {
        console.error("Thread delete error:", error);
        res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
    }
});

// ==========================================
// Chat
// ==========================================
const MAX_ATTACHMENTS = 20;
// The app scales images down to a fraction of this before it sends them
const MAX_IMAGE_CHARS = 4_000_000;

// Returns attachments reduced to known, correctly typed fields, or null if malformed
const parseAttachments = (value) => {
    if (value == null) return [];
    if (!Array.isArray(value) || value.length > MAX_ATTACHMENTS) return null;

    const attachments = [];
    for (const att of value) {
        if (!att || typeof att !== "object" || Array.isArray(att)) return null;
        const clean = { size: Number(att.size) || 0, isImage: att.isImage === true };
        for (const field of ["id", "name", "type", "dataUrl", "textContent"]) {
            const fieldValue = att[field] ?? "";
            if (typeof fieldValue !== "string") return null;
            clean[field] = fieldValue;
        }
        if (clean.isImage && clean.dataUrl.length > MAX_IMAGE_CHARS) return null;
        attachments.push(clean);
    }
    return attachments;
};

// Only a document's text is stored, not the file: the text is all the model gets, and whole
// files would soon pass the 16 MB MongoDB allows for one chat.
const readDocuments = async (attachments) => {
    for (const att of attachments) {
        if (att.isImage) continue;
        att.textContent = await documentText(att);
        att.dataUrl = "";
    }
};

const badRequest = (res, error) => {
    res.status(400).json({ success: false, error });
    return null;
};

const isUserMessage = (m) => (m.sender || m.role || "user").toLowerCase() === "user";

const textOf = (m) => m.content || m.message || "";

// Validates a chat request, checks access, and stores the user's message.
// With `regenerate`, the last question is answered again instead of being asked twice.
// Responds itself and returns null when the request is rejected.
const beginChat = async (req, res) => {
    const { threadID, threadId, message, attachments: rawAttachments, model, regenerate } = req.body ?? {};
    // Only exact booleans switch a mode on
    const modes = { reason: req.body?.reason === true, code: req.body?.code === true };
    const targetThreadId = threadID || threadId;

    if (targetThreadId && !isValidThreadId(targetThreadId)) {
        return badRequest(res, "threadID is invalid");
    }
    if (message != null && typeof message !== "string") {
        return badRequest(res, "message must be a string");
    }
    const attachments = parseAttachments(rawAttachments);
    if (!attachments) {
        return badRequest(res, "attachments are invalid");
    }
    if (!targetThreadId || (!message && attachments.length === 0)) {
        return badRequest(res, "threadID and either message or attachments are required");
    }

    let thread = await locateThread(req, targetThreadId);
    if (thread === DENIED) {
        threadNotFound(res);
        return null;
    }

    if (!thread) {
        const title = message
            ? (message.length > 30 ? message.slice(0, 30) + "..." : message)
            : (attachments[0].name ? `File: ${attachments[0].name}` : "New Chat");
        thread = await buildThread(req, targetThreadId, title);
    } else if (isGuestThread(thread)) {
        // A signed-in user continuing a guest thread claims it
        thread.userId = callerOf(req);
    }

    // The question may never have reached us (a network failure), or may have been lost with the
    // in-memory store; it is then stored below like any new message.
    const lastQuestion = thread.messages.findLastIndex(isUserMessage);
    if (regenerate === true && lastQuestion !== -1 && textOf(thread.messages[lastQuestion]) === (message || "")) {
        return {
            thread,
            model,
            modes,
            context: thread.messages.slice(0, lastQuestion + 1),
            // The old answer stays stored until there is a new one to put in its place
            replaceFrom: lastQuestion + 1,
        };
    }

    await readDocuments(attachments);
    thread.messages.push({
        sender: "user",
        role: "user",
        message: message || "",
        content: message || "",
        attachments,
        timestamp: new Date(),
    });
    thread.updatedAt = new Date();

    const stored = await storeThread(thread);
    return { thread: stored, model, modes, context: stored.messages };
};

// Stores the assistant's reply. Empty replies are never persisted.
const saveReply = async ({ thread, replaceFrom }, content) => {
    if (!content || !content.trim()) return;

    const reply = {
        sender: "nexaAI",
        role: "model",
        message: content,
        content,
        timestamp: new Date(),
    };
    if (replaceFrom === undefined) {
        thread.messages.push(reply);
    } else {
        let end = replaceFrom;
        while (end < thread.messages.length && !isUserMessage(thread.messages[end])) end += 1;
        thread.messages.splice(replaceFrom, end - replaceFrom, reply);
    }
    thread.updatedAt = new Date();

    if (thread instanceof Thread) {
        try {
            await thread.save();
        } catch (err) {
            console.warn("Saving AI reply to DB failed:", err.message);
        }
    }
};

// STREAMING CHAT (Character-by-character / SSE real-time streaming)
router.post("/chat/stream", async (req, res) => {
    // Aborts the upstream generation as soon as the client goes away
    const controller = new AbortController();
    res.on("close", () => {
        if (!res.writableFinished) controller.abort();
    });

    let chat = null;
    let fullReply = "";

    try {
        chat = await beginChat(req, res);
        if (!chat) return;

        // SSE streaming headers
        res.setHeader("Content-Type", "text/event-stream");
        res.setHeader("Cache-Control", "no-cache");
        res.setHeader("Connection", "keep-alive");
        if (res.flushHeaders) res.flushHeaders();

        // Stream AI response tokens in real-time
        const stream = await getOpenAIStreamResponse(chat.context, {
            model: chat.model,
            modes: chat.modes,
            signal: controller.signal,
            onWait: (place) => {
                if (!controller.signal.aborted) res.write(`data: ${JSON.stringify({ waiting: place })}\n\n`);
            },
        });

        for await (const chunk of stream) {
            if (controller.signal.aborted) break;
            const token = chunk.choices[0]?.delta?.content || "";
            if (token) {
                fullReply += token;
                res.write(`data: ${JSON.stringify({ content: token })}\n\n`);
            }
        }
    } catch (error) {
        if (!controller.signal.aborted) {
            console.error("Streaming error:", error);
            // Keep whatever was generated before the failure
            if (chat) await saveReply(chat, fullReply);
            if (!res.headersSent) {
                res.status(500).json({ success: false, error: publicErrorMessage(error) });
            } else {
                res.write(`data: ${JSON.stringify({ error: publicErrorMessage(error) })}\n\n`);
                res.write("data: [DONE]\n\n");
                res.end();
            }
            return;
        }
    }

    // Reached on success and on client disconnect; a partial reply is kept either way
    if (!chat) return;
    await saveReply(chat, fullReply);
    if (controller.signal.aborted) return;

    // Signal stream completion
    res.write(`data: ${JSON.stringify({ done: true, fullReply, threadId: chat.thread.threadId })}\n\n`);
    res.write("data: [DONE]\n\n");
    res.end();
});

// Non-streaming chat endpoint (fallback)
router.post("/chat", async (req, res) => {
    try {
        const chat = await beginChat(req, res);
        if (!chat) return;

        const { content, failed } = await getNexaaiResponse(chat.context, { model: chat.model, modes: chat.modes });
        // An error notice is shown, but it is not part of the conversation
        if (failed) return res.status(502).json({ success: false, error: content });
        await saveReply(chat, content);

        res.json({
            success: true,
            thread: chat.thread,
            nexaAIresponse: content,
        });
    } catch (error) {
        console.error("Chat error:", error);
        res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
    }
});

export default router;
