import { RF_COLUMNS } from "@/ingestion/connectors/nlrb/recentFilingsCsv";

/** Build a synthetic NLRB Recent Filings CSV (fictional region 00 cases). */
export type RfRowIn = Partial<Record<(typeof RF_COLUMNS)[number], string>>;
const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
export function rfCsv(rows: RfRowIn[], header: readonly string[] = RF_COLUMNS) {
  return [header.map(q).join(","), ...rows.map((r) => header.map((h) => q((r as Record<string, string>)[h] ?? "")).join(","))].join("\n");
}
export const filing = (n: number, extra: RfRowIn = {}): RfRowIn => ({
  Name: `Demo Employer ${n}`, "Case Number": `00-RC-${String(n).padStart(6, "0")}`, City: "Sampleton", "States & Territories": "OH",
  "Date Filed": "11/02/2026", "Region Assigned": "Region 00, Demo City, Ohio", Status: "Open", "No. of Employees": "25",
  "Unit Sought": "Included: All full-time and regular part-time production employees.\nExcluded: Guards and supervisors.", ...extra,
});
