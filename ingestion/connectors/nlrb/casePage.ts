/**
 * Connector: NLRB case page (https://www.nlrb.gov/case/<case-number>).
 *
 * robots.txt (checked 2026-12-01) allows /case/ pages and disallows /search/;
 * this connector only ever requests /case/<number>. Pages are untrusted HTML:
 * parsed with fixed patterns into plain text, never executed or rendered.
 *
 * Structure verified on 14 real pages (Dec 2026): a "Participants" table whose
 * first cell per row is "<b>Side</b><br/>Type<br/>Name<br/>[Firm]<br/>", and a
 * "Docket Activity" table (date, document, issued/filed by; latest 10 rows).
 * If either landmark disappears the parse throws CasePageDriftError, so a
 * layout change stops the crawl instead of being misread as "no counsel".
 */

export class CasePageDriftError extends Error {}

export interface PageParticipant {
  side: string;        // "Petitioner", "Employer", "Intervenor", …
  ptype: string;       // "Legal Representative", "Union", "Employer", "Additional Service", …
  name: string;
  firm: string;        // firm line for legal representatives, '' otherwise
  city: string | null;
  state: string | null;
  /** As listed by NLRB. Only ever stored for the employer side (see syncCasePages). */
  phone: string | null;
}
export interface PageDocketRow { date: string; document: string; filedBy: string | null }
export interface ParsedCasePage { caseNumber: string; participants: PageParticipant[]; docket: PageDocketRow[] }

const decode = (s: string) => s
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"')
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
const text = (s: string) => decode(s.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();

/** The HTML between a section heading and the next <h2> (null if the heading is missing). */
function section(html: string, heading: string): string | null {
  const i = html.indexOf(`>${heading}</h2>`);
  if (i < 0) return null;
  const next = html.indexOf("<h2", i + heading.length + 6);
  return html.slice(i, next < 0 ? undefined : next);
}
/** NLRB shows "<Section> data is not available." when a case has none yet (new filings). */
const notAvailable = (seg: string, heading: string) => new RegExp(`<p>\\s*${heading} data is not available\\.?\\s*</p>`).test(seg);

export function parseCasePage(html: string, caseNumber: string): ParsedCasePage {
  if (!/^\d{2}-[A-Z]{2}-\d{4,7}$/.test(caseNumber)) throw new Error(`Bad case number ${caseNumber}`);
  const parts = section(html, "Participants");
  const partsEmpty = parts !== null && notAvailable(parts, "Participants");
  if (!parts || (!partsEmpty && !/class='Participants /.test(parts))) throw new CasePageDriftError(`${caseNumber}: Participants table not found (page layout changed?)`);

  const participants: PageParticipant[] = [];
  const seen = new Set<string>();
  for (const row of partsEmpty ? [] : parts.match(/<tr>\s*<td><b>[\s\S]*?<\/tr>/g) ?? []) {
    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => m[1]);
    const lines = cells[0].split(/<br\s*\/?>/i).map(text).filter(Boolean);
    if (lines.length < 3) continue; // spacer rows
    const [side, ptype, name, ...rest] = lines;
    const firm = ptype.toLowerCase().includes("legal") ? (rest[0] ?? "") : "";
    const addr = (cells[1] ?? "").split(/<br\s*\/?>/i).map(text).filter(Boolean);
    const cityState = addr.map((l) => /^(.*),\s*([A-Z]{2})$/.exec(l)).find(Boolean);
    const p = { side, ptype, name, firm, city: cityState?.[1] ?? null, state: cityState?.[2] ?? null, phone: normPhone(text(cells[2] ?? "")) };
    const key = `${side}|${ptype}|${name}|${firm}`;
    if (seen.has(key)) continue; // NLRB sometimes lists the same person twice
    seen.add(key);
    participants.push(p);
  }

  const dock = section(html, "Docket Activity");
  const dockEmpty = dock !== null && notAvailable(dock, "Docket Activity");
  if (!dock || (!dockEmpty && !/docket-activity-table/.test(dock))) throw new CasePageDriftError(`${caseNumber}: Docket Activity table not found (page layout changed?)`);
  const docket: PageDocketRow[] = [];
  for (const row of dockEmpty ? [] : dock.match(/<tr>[\s\S]*?<\/tr>/g) ?? []) {
    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => text(m[1]));
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(cells[0] ?? "");
    if (!m || !cells[1]) continue;
    docket.push({ date: `${m[3]}-${m[1]}-${m[2]}`, document: cells[1].replace(/\*$/, "").trim(), filedBy: cells[2] || null });
  }
  return { caseNumber, participants, docket };
}

/** "(510)337-1001" → "(510) 337-1001"; keeps an extension; null if no 10-digit US number. */
export function normPhone(s: string): string | null {
  const m = /\(?(\d{3})\)?[\s.-]*(\d{3})[\s.-]*(\d{4})(?:\s*(?:x|ext\.?)\s*(\d{1,6}))?/i.exec(s);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}${m[4] ? ` x${m[4]}` : ""}` : null;
}

/* ---------- identities ---------- */

const SUFFIX = /\b(l\.?l\.?p|l\.?l\.?c|p\.?c|p\.?a|p\.?l\.?l\.?c|ltd|inc|incorporated|co|company|corp|corporation|plc|chartered|attorneys at law|law offices?|law firm|law group)\b\.?/g;
/** Firm names differ in punctuation and suffixes ("Morgan, Lewis & Bockius LLP" vs "Morgan Lewis & Bockius LLP"). */
export function firmKey(name: string): string {
  return name.toLowerCase().replace(/&/g, " and ").replace(SUFFIX, " ").replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, "-");
}
export const firmId = (name: string) => `firm-${firmKey(name)}`.slice(0, 120);
/** Attorneys are identified by name + firm (same name at different firms are treated as different people). */
export const attorneyId = (name: string, firm: string) =>
  `atty-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}--${firmKey(firm) || "no-firm"}`.slice(0, 160);

export type CounselRole = "employer" | "union" | "other";

/**
 * Which party each side label stands for, from who is listed on that side.
 * The "Petitioner" is the union in RC cases, the employer in RM cases and usually
 * an individual employee in RD cases, so the label alone is not enough: a side
 * that lists the Employer is employer-side, one that lists a Union is union-side,
 * and anything else (individual petitioner, or a side listing both) is "other",
 * which is never credited to an employer- or union-side record. A side listing
 * neither falls back to its label only when that label is "Employer" or "Union".
 */
export function sideRoles(participants: PageParticipant[]): Map<string, CounselRole> {
  const roles = new Map<string, CounselRole>();
  for (const side of new Set(participants.map((p) => p.side))) {
    const types = new Set(participants.filter((p) => p.side === side).map((p) => p.ptype.toLowerCase()));
    const employer = types.has("employer"), union = types.has("union");
    const byLabel = /^employer\b/i.test(side) ? "employer" : /^union\b/i.test(side) ? "union" : "other";
    roles.set(side, employer && !union ? "employer" : union && !employer ? "union" : !employer && !union ? byLabel : "other");
  }
  return roles;
}

/**
 * Sides whose heading contradicts the parties listed under it: an "Employer"
 * heading that lists only a union, or a "Union" heading that lists only an
 * employer. That's an NLRB data-entry mix-up (seen on 18-RC-400197), so counsel
 * under such a side can't be assigned to either party without a person checking.
 */
export function conflictingSides(participants: PageParticipant[]): Set<string> {
  const out = new Set<string>();
  for (const side of new Set(participants.map((p) => p.side))) {
    const types = new Set(participants.filter((p) => p.side === side).map((p) => p.ptype.toLowerCase()));
    const employer = types.has("employer"), union = types.has("union");
    if ((/^employer\b/i.test(side) && union && !employer) || (/^union\b/i.test(side) && employer && !union)) out.add(side);
  }
  return out;
}

/** Docket kind (procedural unless the document is a tally or certification). */
export function docketKind(document: string): "procedural" | "tally" | "certification" {
  const d = document.toLowerCase();
  if (d.includes("tally")) return "tally";
  if (d.includes("certification of")) return "certification";
  return "procedural";
}
