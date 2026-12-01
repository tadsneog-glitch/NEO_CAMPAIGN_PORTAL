/**
 * Message attachments: what we accept and how files are checked.
 * Type is decided from the file's CONTENTS (signature), never its name or the
 * browser's claimed type. Images are fully decoded and re-encoded (drops EXIF/GPS
 * and anything embedded). Office files must be real OOXML zip packages without
 * macros. Text must be valid UTF-8 without control bytes. Everything else
 * (executables, SVG, HTML, macro-enabled Office files, archives…) is refused.
 * Note: there is no antivirus scan; downloads are always served as attachments.
 */
import sharp from "sharp";

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export class AttachmentError extends Error {}

export type Accepted = { mime: string; ext: string; data: Buffer };

const startsWith = (b: Uint8Array, sig: number[]) => sig.every((x, i) => b[i] === x);
const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.slice(from, to));

/** Display/storage name: base name only (no folders), the real extension for the checked type, safe characters. */
export function safeFileName(name: string, ext: string): string {
  const baseName = name.normalize("NFKC").split(/[\\/]/).pop() ?? "";
  const stripped = baseName.replace(/\.[A-Za-z0-9]{1,10}$/, "");
  const noExt = stripped.replace(/^[.\s]+/, "") ? stripped : baseName; // ".hidden" is a name, not an extension
  const base = noExt.replace(/[^\w .()-]+/g, "_").replace(/^[.\s]+/, "").replace(/\s+/g, " ").trim().slice(0, 120) || "file";
  return `${base}.${ext}`;
}

export async function checkAttachment(input: Uint8Array): Promise<Accepted> {
  if (input.length === 0) throw new AttachmentError("The file is empty.");
  if (input.length > MAX_ATTACHMENT_BYTES) throw new AttachmentError("Files can be at most 10 MB.");
  const buf = Buffer.from(input);

  if (ascii(input, 0, 5) === "%PDF-") return { mime: "application/pdf", ext: "pdf", data: buf };

  const isJpeg = startsWith(input, [0xff, 0xd8, 0xff]);
  const isPng = startsWith(input, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const isWebp = ascii(input, 0, 4) === "RIFF" && ascii(input, 8, 12) === "WEBP";
  if (isJpeg || isPng || isWebp) {
    try {
      const img = sharp(input, { limitInputPixels: 40_000_000, failOn: "error", animated: false });
      const meta = await img.metadata();
      if (!meta.width || !meta.height) throw new Error("no size");
      const out = await img.rotate().resize(2400, 2400, { fit: "inside", withoutEnlargement: true }).webp({ quality: 85 }).toBuffer();
      return { mime: "image/webp", ext: "webp", data: out };
    } catch { throw new AttachmentError("The image could not be read."); }
  }

  if (startsWith(input, [0x50, 0x4b, 0x03, 0x04])) {
    // OOXML: a zip whose entries include [Content_Types].xml and word/ or xl/. Refuse macro projects.
    const names = zipEntryNames(input);
    if (!names.includes("[Content_Types].xml")) throw new AttachmentError("Zip files aren't accepted. Attach Word (.docx) or Excel (.xlsx) files directly.");
    if (names.some((n) => /vbaProject\.bin$/i.test(n))) throw new AttachmentError("Files with macros aren't accepted.");
    if (names.some((n) => n.startsWith("word/"))) return { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ext: "docx", data: buf };
    if (names.some((n) => n.startsWith("xl/"))) return { mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ext: "xlsx", data: buf };
    throw new AttachmentError("Only Word (.docx) and Excel (.xlsx) Office files are accepted.");
  }

  // Plain text / CSV: valid UTF-8, no NUL or other control bytes besides tab/newline/CR.
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(input); } catch { throw new AttachmentError(UNSUPPORTED); }
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text)) throw new AttachmentError(UNSUPPORTED);
  if (/^\s*<(!doctype|html|svg|script|\?xml)/i.test(text)) throw new AttachmentError(UNSUPPORTED);
  const firstLine = text.split(/\r?\n/, 1)[0];
  const isCsv = (firstLine.match(/,/g)?.length ?? 0) >= 1 && text.split(/\r?\n/).slice(0, 5).every((l) => l === "" || (l.match(/,/g)?.length ?? 0) >= 1);
  return isCsv ? { mime: "text/csv", ext: "csv", data: buf } : { mime: "text/plain", ext: "txt", data: buf };
}
const UNSUPPORTED = "This file type isn't accepted. Use PDF, Word (.docx), Excel (.xlsx), JPEG/PNG/WebP images, or text/CSV.";

/** File names from a zip's central directory (no extraction). */
export function zipEntryNames(b: Uint8Array): string[] {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 66000); i--) if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) return [];
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const names: string[] = [];
  for (let k = 0; k < count && p + 46 <= b.length; k++) {
    if (view.getUint32(p, true) !== 0x02014b50) break;
    const nl = view.getUint16(p + 28, true), el = view.getUint16(p + 30, true), cl = view.getUint16(p + 32, true);
    names.push(new TextDecoder().decode(b.slice(p + 46, p + 46 + nl)));
    p += 46 + nl + el + cl;
  }
  return names;
}
