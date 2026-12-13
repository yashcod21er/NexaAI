import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";

// Enough for a long report; more would not fit in a question to the model anyway
export const MAX_DOCUMENT_CHARS = 200_000;

const READ_TIMEOUT = 15_000;
const READER = fileURLToPath(new URL("./documentReader.js", import.meta.url));

// A separate process, not a thread: a thread that runs out of memory can take the server with it
const readInOwnProcess = (kind, data) =>
    new Promise((resolve, reject) => {
        const reader = fork(READER, [kind, MAX_DOCUMENT_CHARS], {
            execArgv: ["--max-old-space-size=160"],
            env: {}, // It handles untrusted files, so it gets none of our secrets
            stdio: ["pipe", "ignore", "ignore", "ipc"],
        });
        const timer = setTimeout(() => reader.kill("SIGKILL"), READ_TIMEOUT);
        reader.once("message", resolve);
        reader.once("error", reject);
        // After a message this changes nothing
        reader.once("exit", () => {
            clearTimeout(timer);
            reject(new Error("the reader gave up on it"));
        });
        reader.stdin.on("error", () => {}); // It stopped before it had read everything
        reader.stdin.end(data);
    });

// One file at a time, so that many uploads at once can't add up to too much memory
let queue = Promise.resolve();
const readDocument = (kind, data) => {
    const reading = queue.then(() => readInOwnProcess(kind, data));
    queue = reading.catch(() => {});
    return reading;
};

const kindOf = ({ name, type }) => {
    const lowerName = (name || "").toLowerCase();
    if (lowerName.endsWith(".pdf") || type === "application/pdf") return "pdf";
    return lowerName.endsWith(".docx") ? "docx" : null;
};

// The text of an attached file. Untrusted PDF and Word files are read in a separate process
// with a time and memory limit: a malicious one stops that process, not the server.
export const documentText = async (att) => {
    // Already read, by the browser or by us
    if (att.textContent && !att.textContent.startsWith("[Attached Document:")) {
        return att.textContent.slice(0, MAX_DOCUMENT_CHARS);
    }
    if (!att.dataUrl) return att.textContent || `[File: ${att.name}]`;

    const data = Buffer.from(att.dataUrl.replace(/^data:[^,]*,/, ""), "base64");
    const kind = kindOf(att);
    if (kind) {
        try {
            const text = (await readDocument(kind, data)).trim();
            if (text) return text;
        } catch (err) {
            console.warn(`Could not read an attached ${kind}:`, err.message);
        }
    } else {
        const text = data.toString("utf8").slice(0, MAX_DOCUMENT_CHARS);
        if (/^[\x20-\x7E\s\u00A0-\uFFFC]+$/.test(text.slice(0, 500))) return text;
    }
    return `[The text of "${att.name}" could not be read. Tell the user.]`;
};
