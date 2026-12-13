// Runs as its own process (see documents.js): gets one PDF or Word file on stdin, sends back its text
import { createRequire } from "node:module";
import { buffer } from "node:stream/consumers";
import { inflateRawSync } from "node:zlib";

const MAX_UNPACKED = 50 * 1024 * 1024;

// A .docx is a zip, and a few kilobytes can unpack to gigabytes. Unpacks each part with a
// limit and throws once the total is too large; the sizes a zip states about itself can be false.
const checkUnpackedSize = (zip) => {
    const end = zip.lastIndexOf(Buffer.from("PK\x05\x06", "latin1"));
    if (end === -1) throw new Error("not a zip file");

    let left = MAX_UNPACKED;
    let entry = zip.readUInt32LE(end + 16);
    for (let count = zip.readUInt16LE(end + 10); count > 0; count -= 1) {
        const method = zip.readUInt16LE(entry + 10);
        const packedSize = zip.readUInt32LE(entry + 20);
        const header = zip.readUInt32LE(entry + 42);
        const start = header + 30 + zip.readUInt16LE(header + 26) + zip.readUInt16LE(header + 28);
        const packed = zip.subarray(start, start + packedSize);
        // Throws ERR_BUFFER_TOO_LARGE when the part is larger than what is left
        left -= method === 8 ? inflateRawSync(packed, { maxOutputLength: Math.max(1, left) }).length : packed.length;
        if (left <= 0) throw new Error("the file unpacks to too much data");
        entry += 46 + zip.readUInt16LE(entry + 28) + zip.readUInt16LE(entry + 30) + zip.readUInt16LE(entry + 32);
    }
};

const readers = {
    async pdf(data) {
        const { PDFParse } = createRequire(import.meta.url)("pdf-parse");
        return (await new PDFParse({ data }).getText())?.text;
    },
    async docx(data) {
        checkUnpackedSize(data);
        const { default: mammoth } = await import("mammoth");
        return (await mammoth.extractRawText({ buffer: data }))?.value;
    },
};

const [kind, maxChars] = process.argv.slice(2);
const text = await readers[kind](await buffer(process.stdin));
process.send((text ?? "").slice(0, Number(maxChars)), () => process.exit());
