/**
 * Suggest law-firm records that are probably the same firm (owner review decides).
 * Firm ids are "firm-<key>" where key = firmKey(name) (punctuation and suffixes
 * like LLP / P.C. already removed). Signals:
 *  - prefix: one key's words are the leading words of the other ("ogletree-deakins"
 *    vs "ogletree-deakins-nash-smoak-and-stewart"), at least 2 words;
 *  - typo: same number of words and an edit distance ≤ 2 (keys of 10+ characters);
 *  - shared attorney: the same attorney name has been listed under both firms.
 */
export interface FirmInfo { id: string; name: string; attorneys: string[] }
export type MergeReason = "prefix" | "typo" | "shared_attorney";
export interface MergeCandidate { a: FirmInfo; b: FirmInfo; reasons: MergeReason[] }

const keyOf = (id: string) => id.replace(/^firm-/, "");

export function editDistance(a: string, b: string, max = 3): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      rowMin = Math.min(rowMin, cur[j]);
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

export function firmMergeCandidates(firms: FirmInfo[]): MergeCandidate[] {
  const out: MergeCandidate[] = [];
  const byAttorney = new Map<string, Set<number>>();
  firms.forEach((f, i) => f.attorneys.forEach((a) => byAttorney.set(a, (byAttorney.get(a) ?? new Set()).add(i))));
  const shared = new Set<string>();
  for (const idx of byAttorney.values()) {
    const xs = [...idx];
    for (let i = 0; i < xs.length; i++) for (let j = i + 1; j < xs.length; j++) shared.add(`${Math.min(xs[i], xs[j])}|${Math.max(xs[i], xs[j])}`);
  }
  for (let i = 0; i < firms.length; i++) {
    const ka = keyOf(firms[i].id), wa = ka.split("-");
    for (let j = i + 1; j < firms.length; j++) {
      const kb = keyOf(firms[j].id), wb = kb.split("-");
      const reasons: MergeReason[] = [];
      const [short, long] = wa.length <= wb.length ? [wa, wb] : [wb, wa];
      if (short.length >= 2 && short.length < long.length && short.every((w, k) => long[k] === w)) reasons.push("prefix");
      if (wa.length === wb.length && Math.min(ka.length, kb.length) >= 10 && editDistance(ka, kb, 2) <= 2) reasons.push("typo");
      if (shared.has(`${i}|${j}`)) reasons.push("shared_attorney");
      if (reasons.length) out.push({ a: firms[i], b: firms[j], reasons });
    }
  }
  return out;
}

/** Stable review-item reference for a pair (order-independent). */
export const pairRef = (x: string, y: string) => (x < y ? `${x}|${y}` : `${y}|${x}`);
