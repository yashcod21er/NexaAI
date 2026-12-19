import OpenAI from "openai";
import "../config/env.js";
import { createQueue } from "./aiQueue.js";
import { documentText } from "./documents.js";

const queue = createQueue();

// Gemini puts its errors in a list, where the SDK does not find the details: which limit was
// reached, and when to come back
const fetchUnwrapped = async (url, init) => {
    const res = await globalThis.fetch(url, init);
    if (res.ok) return res;
    const text = await res.text();
    let body = text;
    try {
        const parsed = JSON.parse(text);
        if (Array.isArray(parsed) && parsed[0]?.error) body = JSON.stringify(parsed[0]);
    } catch {
        // Not JSON: passed on as it is
    }
    return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
};

// Created on first use so a missing API key fails the request, not server startup
let client = null;
export const getClient = () =>
    (client ??= new OpenAI({
        apiKey: process.env.GEMINI_API_KEY,
        baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/",
        maxRetries: 0, // A failed model is followed by the next one in the list, not by a retry
        fetch: fetchUnwrapped,
    }));

// Helper to format messages for the OpenAI / Gemini API with full attachment & multimodal vision support
const formatMessages = async (messages = []) => {
    const formatted = [];

    for (const m of messages) {
        const content = m.content || m.message || "";
        const sender = (m.sender || m.role || "user").toLowerCase();
        const role = sender === "user" ? "user" : "assistant";
        const attachments = m.attachments || [];

        if (role === "user" && attachments.length > 0) {
            const hasImages = attachments.some((a) => a.isImage && a.dataUrl);

            // Extract document texts from PDFs, Word docs, code files
            const docFiles = attachments.filter((a) => !a.isImage);
            const docTexts = [];

            for (const doc of docFiles) {
                const extracted = await documentText(doc);
                if (extracted) {
                    docTexts.push(`[Attached Document: ${doc.name}]\n\`\`\`\n${extracted}\n\`\`\``);
                }
            }

            if (hasImages) {
                const parts = [];
                let textPart = content || "Please analyze the attached file(s).";
                if (docTexts.length > 0) {
                    textPart += "\n\n" + docTexts.join("\n\n");
                }
                parts.push({ type: "text", text: textPart });

                for (const att of attachments) {
                    if (att.isImage && att.dataUrl) {
                        parts.push({
                            type: "image_url",
                            image_url: { url: att.dataUrl },
                        });
                    }
                }

                formatted.push({ role, content: parts });
            } else {
                let combined = content || "Please analyze the attached document(s).";
                if (docTexts.length > 0) {
                    combined += "\n\n" + docTexts.join("\n\n");
                }
                formatted.push({ role, content: combined });
            }
        } else {
            formatted.push({ role, content: String(content) });
        }
    }

    return formatted.filter((m) => {
        if (Array.isArray(m.content)) return m.content.length > 0;
        return typeof m.content === "string" && m.content.trim().length > 0;
    });
};

// High-speed verified models with high free-tier quotas and multimodal vision
const FAST_MODELS = [
    "gemini-3.5-flash-lite",
    "gemini-flash-lite-latest",
    "gemini-3.1-flash-lite",
    "gemini-3.6-flash",
    "gemini-flash-latest",
];

// User-selectable models, mapped to the Gemini models to try first
const PREFERRED_MODELS = new Map([
    ["nexa-4", []],
    ["gemini-3.6", ["gemini-3.6-flash"]],
]);

// Ordered list of Gemini models to try; unknown values use the default order
export const resolveModelOrder = (model) => {
    const preferred = PREFERRED_MODELS.get(model) ?? [];
    return [...new Set([...preferred, ...FAST_MODELS])];
};

const BASE_PROMPT =
    "You are NexaAI, a helpful AI assistant. Answer clearly and directly, in the language the user writes in. " +
    "When the user attaches a file, base your answer on what it actually says. If you are not sure about something, say so.";

const CODE_PROMPT =
    "The user has turned on Code mode. Lead with complete, runnable code in fenced blocks labelled with the language. " +
    "Keep the explanation short, and point out anything the user must install, configure or check.";

const systemMessageFor = ({ code } = {}) => ({
    role: "system",
    content: code ? `${BASE_PROMPT}\n\n${CODE_PROMPT}` : BASE_PROMPT,
});

// Request settings for the modes chosen in the message box
const requestOptionsFor = ({ reason } = {}) => (reason ? { reasoning_effort: "high" } : {});

// How long a model may take to start its reply before the next one is tried. The SDK's own
// limit is 10 minutes, which leaves the visitor in front of an empty chat.
const startLimitFor = ({ reason } = {}) => (reason ? 60_000 : 8_000);

// What the visitor is told when generation fails. Provider errors name keys, quotas and
// internal settings, so they are logged but never sent to the browser.
export const publicErrorMessage = (error) => {
    const message = error?.message || "";
    if (error?.status === 401 || error?.status === 403 || /credentials|api key/i.test(message)) {
        return "The AI service is not set up correctly yet. Please try again later.";
    }
    if (error?.status === 429) return "The AI service has reached its usage limit. Please try again in a few minutes.";
    if (error?.status === 503) return "The AI service is very busy right now. Please try again in a moment.";
    return "The reply could not be finished. Please try again.";
};

// Helper to create non-streaming completion with automatic fallback
const createCompletionWithFallback = async (messages, requestedModel, modes) => {
    const completion = await queue.run(resolveModelOrder(requestedModel), (model) =>
        getClient().chat.completions.create({
            model,
            messages,
            ...requestOptionsFor(modes),
        }, { timeout: 60_000 })
    );
    return completion.choices[0]?.message?.content || "";
};

// Streaming Response Generator (Character-by-character / Token-by-token).
// onWait is told the place in line while every model is at its limit, and 0 once one answers.
export const getOpenAIStreamResponse = async (
    messages,
    { model: requestedModel, signal, modes, onWait, startLimit = startLimitFor(modes) } = {}
) => {
    const formatted = await formatMessages(messages);
    const conversation = [systemMessageFor(modes), ...formatted];

    return queue.run(
        resolveModelOrder(requestedModel),
        (model) =>
            getClient().chat.completions.create({
                model,
                messages: conversation,
                stream: true,
                ...requestOptionsFor(modes),
            }, { signal, timeout: startLimit }),
        { signal, onWait }
    );
};

// Non-streaming Gemini response via OpenAI SDK
export const getOpenAIResponse = async (messages) => {
    try {
        const formatted = await formatMessages(messages);
        if (formatted.length === 0) {
            return { content: "No message provided." };
        }

        const reply = await createCompletionWithFallback(formatted);
        return { content: reply || "No response received." };
    } catch (error) {
        console.error("Gemini/OpenAI Service Error:", error.message);
        return {
            content: `Error generating Gemini response: ${error.message}`,
        };
    }
};

// Non-streaming NexaAI response (with custom persona / instructions)
export const getNexaaiResponse = async (messages, { model: requestedModel, modes } = {}) => {
    try {
        const formatted = await formatMessages(messages);
        if (formatted.length === 0) {
            return { content: "No message provided." };
        }

        const reply = await createCompletionWithFallback(
            [systemMessageFor(modes), ...formatted],
            requestedModel,
            modes
        );
        return { content: reply || "No response received from NexaAI." };
    } catch (error) {
        console.error("NexaAI Service Error:", error.message);
        return {
            content: publicErrorMessage(error),
            failed: true,
        };
    }
};

export default getOpenAIResponse;
