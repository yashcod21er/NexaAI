export const MAX_FILE_MB = 10;
export const MAX_FILES = 10;

export const ACCEPTED_FILES =
  "image/*,.pdf,.docx,.txt,.csv,.json,.js,.jsx,.ts,.tsx,.py,.html,.css,.scss,.md,.xml,.yaml,.yml,.c,.cpp,.h,.java,.sql,.sh,.log";

// Read in the browser; PDF and Word files are read on the server
const TEXT_FILE = /\.(txt|md|csv|json|jsx?|tsx?|py|html|s?css|xml|ya?ml|c|cpp|h|java|sql|sh|bat|log)$/i;
const SERVER_READ_FILE = /\.(pdf|docx)$/i;
const MAX_TEXT_CHARS = 30000;
const MAX_IMAGE_SIDE = 1200;

// The server takes 50 MB in one message; this leaves room for the text
const MAX_UPLOAD_CHARS = 48 * 1024 * 1024;

export const fitsInOneMessage = (attachments) =>
  attachments.reduce((sum, a) => sum + (a.dataUrl || a.textContent || "").length, 0) <= MAX_UPLOAD_CHARS;

export const formatFileSize = (bytes) => {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const readAsDataUrl = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

// Large photos are scaled down before they are sent
const shrinkImage = async (file) => {
  const dataUrl = await readAsDataUrl(file);
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(img.width, img.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(img.width * scale));
  canvas.height = Math.max(1, Math.round(img.height * scale));
  const ctx = canvas.getContext("2d");
  // JPEG has no transparency: without this, clear areas turn black
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.82);
};

// Turns a File into an attachment, or throws an Error whose message can be shown
export const toAttachment = async (file) => {
  if (file.size > MAX_FILE_MB * 1024 * 1024) {
    throw new Error(`“${file.name}” is larger than ${MAX_FILE_MB} MB.`);
  }
  const base = {
    id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    name: file.name,
    size: file.size,
    type: file.type || "application/octet-stream",
    isImage: file.type.startsWith("image/"),
  };
  const isText = TEXT_FILE.test(file.name) || file.type.startsWith("text/");
  if (!base.isImage && !isText && !SERVER_READ_FILE.test(file.name)) {
    throw new Error(`“${file.name}” can’t be read. Use an image, PDF, Word (.docx), text or code file.`);
  }
  try {
    if (base.isImage) return { ...base, dataUrl: await shrinkImage(file) };
    if (!isText) return { ...base, dataUrl: await readAsDataUrl(file) };
    const text = await file.text();
    const textContent =
      text.length > MAX_TEXT_CHARS
        ? `${text.slice(0, MAX_TEXT_CHARS)}\n\n[The file continues. Only its first ${MAX_TEXT_CHARS} characters were sent.]`
        : text;
    return { ...base, textContent };
  } catch {
    throw new Error(`“${file.name}” couldn’t be opened.`);
  }
};
