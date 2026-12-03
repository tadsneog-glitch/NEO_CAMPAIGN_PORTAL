/**
 * Tap-to-call and tap-to-email links. On a phone, a tel: link opens the dialer and a
 * mailto: link opens the mail app. Hrefs are built only from validated digits or a
 * validated address, so untrusted text can't inject another URL scheme.
 */

/** tel: href for a North American or international number; null when it isn't a phone number. */
export function telHref(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const m = raw.trim().match(/^(.*?)(?:\s*(?:x|ext\.?|extension|#)\s*(\d{1,6}))?\s*$/i);
  const main = m?.[1] ?? "", ext = m?.[2] ?? null;
  const plus = main.trim().startsWith("+");
  let digits = main.replace(/\D/g, "");
  if (!plus && digits.length === 11 && digits.startsWith("1")) digits = digits.slice(1);
  let num: string;
  if (!plus && digits.length === 10) num = `+1${digits}`;
  else if (plus && digits.length >= 8 && digits.length <= 15) num = `+${digits}`;
  else return null;
  // A comma makes the phone pause, then dial the extension.
  return `tel:${num}${ext ? `,${ext}` : ""}`;
}

const EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;

/** mailto: href for a plain email address; null when it isn't one. */
export function mailHref(raw: string | null | undefined, subject?: string): string | null {
  const e = raw?.trim();
  if (!e || e.length > 254 || !EMAIL.test(e)) return null;
  return `mailto:${e}${subject ? `?subject=${encodeURIComponent(subject)}` : ""}`;
}

export type TextPart = { kind: "text"; text: string } | { kind: "tel" | "email"; text: string; href: string };

// Emails, and phone numbers written the usual ways: (216) 882-4416, 216-882-4416, 216.882.4416,
// +1 216 882 4416, 2168824416, optionally followed by "x123" / "ext. 123".
const FINDER = /([A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})|((?:\+?1[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}(?:\s*(?:x|ext\.?)\s*\d{1,6})?)/gi;

/** Split free text (e.g. a message) into plain text, phone and email parts. */
export function linkifyContacts(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const m of text.matchAll(FINDER)) {
    const start = m.index!, s = m[0];
    // Not part of a longer number or word (e.g. a case number, an ID or a URL path).
    const before = text[start - 1] ?? "", after = text[start + s.length] ?? "";
    if (m[2] && (/[\d\w-]/.test(before) || /[\d\w]/.test(after))) continue;
    const href = m[1] ? mailHref(s) : telHref(s);
    if (!href) continue;
    if (start > last) parts.push({ kind: "text", text: text.slice(last, start) });
    parts.push({ kind: m[1] ? "email" : "tel", text: s, href });
    last = start + s.length;
  }
  if (last < text.length) parts.push({ kind: "text", text: text.slice(last) });
  return parts;
}
