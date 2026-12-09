/**
 * Connector: NLRB "Recent Charges and Petitions Filings" web page
 * (https://www.nlrb.gov/reports/graphs-data/recent-filings).
 *
 * Contract verified 2026-12-09 against the live page: newest filings first,
 * `f[0]=case_type:R` (representation: RC/RD/RM/UC/UD…) or `case_type:C` (charges),
 * `number=100` rows per page, `page=N` (0-based), and a "Displaying a - b of N"
 * total. Each filing is a `rer-content` block with: name (h3), Case Number,
 * Date Filed, Status, No Employees, Location ("City, ST"), Region Assigned and,
 * when given, Unit Sought. Date Closed, Reason Closed, eligible voters and the
 * certified representative are not on the page and stay blank.
 *
 * The page is untrusted data: text only, entities decoded, tags stripped.
 * Any change to that layout raises RecentFilingsPageDriftError and nothing is written.
 */
import type { RfRow } from "@/ingestion/connectors/nlrb/recentFilingsCsv";

export const RFP_ORIGIN = "https://www.nlrb.gov";
export type FilingKind = "R" | "C";

export class RecentFilingsPageDriftError extends Error {}

export function recentFilingsPageUrl(kind: FilingKind, page: number, perPage = 100): string {
  if (!Number.isInteger(page) || page < 0 || page > 1000) throw new Error(`Bad page ${page}`);
  return `${RFP_ORIGIN}/reports/graphs-data/recent-filings?f%5B0%5D=case_type%3A${kind}&number=${perPage}&page=${page}`;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };
export function pageText(s: string): string {
  return s
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e: string) => {
      if (e[0] === "#") {
        const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : "";
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

function field(block: string, label: string): string | null {
  const re = new RegExp(`<b>\\s*${label}\\s*</b>\\s*:\\s*([\\s\\S]*?)</div>`, "i");
  const m = re.exec(block);
  return m ? pageText(m[1]) : null;
}

/** "Chicago, IL" → city and state; splits on the last comma. */
export function splitLocation(loc: string): { city: string; state: string } {
  const i = loc.lastIndexOf(",");
  return i < 0 ? { city: loc.trim(), state: "" } : { city: loc.slice(0, i).trim(), state: loc.slice(i + 1).trim() };
}

export interface ParsedFilingsPage { total: number; from: number; to: number; rows: RfRow[] }

export function parseRecentFilingsPage(html: string): ParsedFilingsPage {
  const disp = /Displaying\s+([\d,]+)\s*-\s*([\d,]+)\s+of\s+([\d,]+)/i.exec(html);
  if (!disp) throw new RecentFilingsPageDriftError('The "Displaying … of …" count is missing.');
  const num = (s: string) => Number(s.replace(/,/g, ""));
  const [from, to, total] = [num(disp[1]), num(disp[2]), num(disp[3])];
  const blocks = html.split(/<div class=['"]rer-content['"]>/).slice(1);
  if (to >= from && blocks.length === 0) throw new RecentFilingsPageDriftError("The page reports filings but none could be read.");
  const rows: RfRow[] = blocks.map((b, i) => {
    const name = /<div class=['"]rer-head['"]>\s*<h3>([\s\S]*?)<\/h3>/i.exec(b);
    const caseNumber = field(b, "Case Number"), filed = field(b, "Date Filed"), status = field(b, "Status");
    if (!name || caseNumber === null || filed === null || status === null) {
      throw new RecentFilingsPageDriftError(`Filing ${i + 1} is missing its name, case number, filing date or status.`);
    }
    const loc = splitLocation(field(b, "Location") ?? "");
    return {
      Name: pageText(name[1]), "Case Number": caseNumber, City: loc.city, "States & Territories": loc.state,
      "Date Filed": filed, "Region Assigned": field(b, "Region Assigned") ?? "", Status: status,
      "Date Closed": "", "Reason Closed": "", "No. of Eligible Voters": "",
      "No. of Employees": field(b, "No Employees") ?? "", "Certified Representative": "",
      "Unit Sought": field(b, "Unit Sought") ?? "",
    };
  });
  return { total, from, to, rows };
}
