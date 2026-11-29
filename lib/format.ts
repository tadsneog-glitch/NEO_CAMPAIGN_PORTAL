import { brand } from "@/lib/config/brand";

const TZ = brand.displayTimeZone;

/** Date-only values (YYYY-MM-DD) are shown as calendar dates without TZ shifting. */
export function fmtDate(d: string | null | undefined): string {
  if (!d) return "Unknown";
  if (/^\d{4}-\d{2}-\d{2}$/.test(d)) {
    const [y, m, day] = d.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, day)).toLocaleDateString("en-US", { timeZone: "UTC", year: "numeric", month: "short", day: "numeric" });
  }
  return new Date(d).toLocaleDateString("en-US", { timeZone: TZ, year: "numeric", month: "short", day: "numeric" });
}

export function fmtDateTime(d: string | null | undefined): string {
  if (!d) return "Unknown";
  return new Date(d).toLocaleString("en-US", { timeZone: TZ, year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
}

export function fmtCount(n: number | null | undefined): string {
  return n === null || n === undefined ? "Unknown" : n.toLocaleString("en-US");
}

export function fmtPct(p: number | null): string {
  return p === null ? "N/A" : `${Math.round(p * 100)}%`;
}

/**
 * CSV cell that is safe against formula injection: cells beginning with
 * = + - @ TAB or CR are prefixed with an apostrophe; then RFC 4180 quoting.
 */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
}

export function csvRow(cells: unknown[]): string {
  return cells.map(csvCell).join(",");
}

export const CASE_TYPE_NAMES: Record<string, string> = {
  RC: "RC — Certification petition (union)", RM: "RM — Employer petition", RD: "RD — Decertification",
  UD: "UD — Deauthorization", UC: "UC — Unit clarification", AC: "AC — Amendment of certification",
  CA: "CA — Charge against employer", CB: "CB — Charge against union", CC: "CC — Secondary boycott (union)",
  CD: "CD — Jurisdictional dispute", CE: "CE — Hot cargo", CG: "CG — Health care strike notice", CP: "CP — Recognitional picketing",
};

export const STATUS_LABEL = { open: "Open", closed: "Closed", unknown: "Status unknown" } as const;
