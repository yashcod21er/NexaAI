import { gemini, startApp } from "./helpers.js";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { deflateRawSync } from "node:zlib";
import { documentText, MAX_DOCUMENT_CHARS } from "../services/documents.js";

afterEach(() => gemini.reset());

// A minimal .docx: a zip with the three parts a reader needs
const docx = (body) => {
  const types = "http://schemas.openxmlformats.org/package/2006/content-types";
  const rels = "http://schemas.openxmlformats.org/package/2006/relationships";
  const office = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument";
  const word = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  const parts = {
    "[Content_Types].xml": `<Types xmlns="${types}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
    "_rels/.rels": `<Relationships xmlns="${rels}"><Relationship Id="r1" Type="${office}" Target="word/document.xml"/></Relationships>`,
    "word/document.xml": `<w:document xmlns:w="${word}"><w:body>${body}</w:body></w:document>`,
  };
  const files = [];
  const directory = [];
  let offset = 0;
  for (const [name, content] of Object.entries(parts)) {
    const packed = deflateRawSync(content);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(content.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    local.copy(central, 10, 8, 30);
    central.writeUInt32LE(offset, 42);
    files.push(local, Buffer.from(name), packed);
    directory.push(central, Buffer.from(name));
    offset += 30 + name.length + packed.length;
  }
  const size = directory.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(3, 8);
  end.writeUInt16LE(3, 10);
  end.writeUInt32LE(size, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...files, ...directory, end]);
};

const paragraph = (text) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;

const attached = (name, data) => ({ name, type: "", dataUrl: `data:application/octet-stream;base64,${data.toString("base64")}`, textContent: "" });

const UNREADABLE = /could not be read/;

test("the text of a Word file is read", async () => {
  const file = docx(paragraph("Rent is due on the first.") + paragraph("Notice: 60 days."));
  assert.equal(await documentText(attached("lease.docx", file)), "Rent is due on the first.\n\nNotice: 60 days.");
});

test("a small Word file that unpacks to a huge one does not bring the server down", { timeout: 60_000 }, async () => {
  const tooManyParts = docx(paragraph("a").repeat(1_200_000)); // within the size limit, too much to hold once parsed
  const tooLarge = docx(paragraph("a".repeat(60 * 1024 * 1024)));
  assert.ok(tooManyParts.length < 1024 * 1024 && tooLarge.length < 1024 * 1024);

  for (const bomb of [tooManyParts, tooLarge]) {
    assert.match(await documentText(attached("bomb.docx", bomb)), UNREADABLE);
  }
  // The next person's file is still read
  assert.equal(await documentText(attached("ok.docx", docx(paragraph("Still here")))), "Still here");
});

test("files that are not what their name says are reported as unreadable", async () => {
  for (const name of ["fake.docx", "fake.pdf"]) {
    assert.match(await documentText(attached(name, Buffer.from("PK\x05\x06 nothing"))), UNREADABLE);
  }
});

test("long texts are cut", async () => {
  const text = await documentText({ name: "log.txt", textContent: "x".repeat(MAX_DOCUMENT_CHARS + 10) });
  assert.equal(text.length, MAX_DOCUMENT_CHARS);
});

test("the text of a PDF is read", async () => {
  const content = "BT /F1 24 Tf 72 700 Td (Invoice 42) Tj ET";
  const objects = [
    "<</Type/Catalog/Pages 2 0 R>>",
    "<</Type/Pages/Kids[3 0 R]/Count 1>>",
    "<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>",
    `<</Length ${content.length}>>stream\n${content}\nendstream`,
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
  ];
  const pdf = `%PDF-1.4\n${objects.map((o, i) => `${i + 1} 0 obj\n${o}\nendobj\n`).join("")}trailer<</Root 1 0 R/Size 6>>\n%%EOF`;
  assert.match(await documentText(attached("invoice.pdf", Buffer.from(pdf))), /Invoice 42/);
});

test("a chat stores a document's text, sends it to the model, and not the file itself", async () => {
  const app = await startApp();
  try {
    const threadId = `thread_${randomUUID()}`;
    const attachments = [attached("lease.docx", docx(paragraph("Notice: 60 days.")))];
    const sent = await app.request("POST", "/api/chats/chat/stream", { body: { threadId, message: "How long?", attachments } });
    assert.equal(sent.status, 200);
    assert.match(JSON.stringify(gemini.requests.at(-1).messages), /Notice: 60 days/);

    const { thread } = (await app.request("GET", `/api/chats/thread/${threadId}`)).json;
    const [stored] = thread.messages[0].attachments;
    assert.deepEqual([stored.name, stored.textContent, stored.dataUrl], ["lease.docx", "Notice: 60 days.", ""]);
  } finally {
    await app.close();
  }
});

test("chats kept in memory make room for new ones, and an oversized image is refused", async () => {
  const app = await startApp();
  try {
    const image = { name: "a.jpg", type: "image/jpeg", isImage: true, dataUrl: "data:image/jpeg;base64," + "A".repeat(3_900_000) };
    const ids = Array.from({ length: 5 }, () => `thread_${randomUUID()}`);
    for (const threadId of ids) {
      const body = { threadId, message: "x", attachments: [image, image, image, image] };
      assert.equal((await app.request("POST", "/api/chats/chat/stream", { body })).status, 200);
    }
    const statuses = [];
    for (const id of ids) statuses.push((await app.request("GET", `/api/chats/thread/${id}`)).status);
    assert.deepEqual(statuses, [404, 404, 200, 200, 200]);

    const huge = { ...image, dataUrl: image.dataUrl + "A".repeat(200_000) };
    const body = { threadId: ids[4], message: "x", attachments: [huge] };
    assert.equal((await app.request("POST", "/api/chats/chat/stream", { body })).status, 400);
  } finally {
    await app.close();
  }
});
