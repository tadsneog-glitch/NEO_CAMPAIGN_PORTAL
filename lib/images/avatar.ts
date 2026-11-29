/**
 * Safe profile-photo processing. Input must be a real JPEG, PNG or WebP
 * (checked by file signature, not by name or declared type). The image is
 * fully decoded and re-encoded to WebP, which drops EXIF/GPS and any
 * embedded payloads. SVG, GIF and everything else are refused.
 */
import sharp from "sharp";

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
export const MAX_INPUT_PIXELS = 25_000_000; // decompression-bomb guard
export const OUTPUT_SIZE = 512;
export const THUMB_SIZE = 128;

export class AvatarError extends Error {}

export function sniffImage(buf: Uint8Array): "jpeg" | "png" | "webp" | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpeg";
  if (buf.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => buf[i] === b)) return "png";
  if (buf.length >= 12 && String.fromCharCode(...buf.slice(0, 4)) === "RIFF" && String.fromCharCode(...buf.slice(8, 12)) === "WEBP") return "webp";
  return null;
}

export async function processAvatar(input: Uint8Array): Promise<{ main: Buffer; thumb: Buffer }> {
  if (input.length === 0) throw new AvatarError("The file is empty.");
  if (input.length > MAX_UPLOAD_BYTES) throw new AvatarError("The photo must be 5 MB or smaller.");
  const kind = sniffImage(input);
  if (!kind) throw new AvatarError("Upload a JPEG, PNG or WebP image.");
  const load = () => sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error", animated: false });
  let meta;
  try { meta = await load().metadata(); } catch { throw new AvatarError("The image could not be read."); }
  if (meta.format !== kind && !(kind === "jpeg" && meta.format === "jpeg")) throw new AvatarError("The file contents do not match an image type we accept.");
  if (!meta.width || !meta.height) throw new AvatarError("The image could not be read.");
  try {
    const main = await load().rotate().resize(OUTPUT_SIZE, OUTPUT_SIZE, { fit: "cover" }).webp({ quality: 82 }).toBuffer();
    const thumb = await sharp(main).resize(THUMB_SIZE, THUMB_SIZE).webp({ quality: 80 }).toBuffer();
    return { main, thumb };
  } catch {
    throw new AvatarError("The image could not be processed.");
  }
}
