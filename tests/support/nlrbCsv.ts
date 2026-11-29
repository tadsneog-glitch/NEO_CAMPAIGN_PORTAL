import { EXPECTED_COLUMNS } from "@/ingestion/connectors/nlrb/electionResultsCsv";

/** Build a synthetic NLRB Election Results CSV (fictional region 00 cases). */
export type Row = Partial<Record<(typeof EXPECTED_COLUMNS)[number], string>>;
const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
export function csv(rows: Row[], header: readonly string[] = EXPECTED_COLUMNS) {
  return [header.map(q).join(","), ...rows.map((r) => header.map((h) => q((r as Record<string, string>)[h] ?? "")).join(","))].join("\n");
}
export const base: Row = {
  Region: "Region 00, Demo City, Ohio", "Case Name": "Demo Co", Status: "Closed", "Date Filed": "01/05/2026", City: "Sampleton",
  "States & Territories": "OH", "Unit ID": "A", "Ballot Type": "Single Labor Organization", "Tally Type": "Initial",
  "Tally Date": "02/10/2026", "No of Eligible Voters": "20", "Labor Union1": "Demo Workers Union, Local 12, AFL-CIO",
  "Voting Unit (Unit A)": "All production employees",
};
export const won = (n: number, extra: Row = {}): Row => ({ ...base, "Case Number": `00-RC-${String(n).padStart(6, "0")}`, "Date Closed": "02/20/2026",
  "Reason Closed": "Certific. of Representative", "Votes for Labor Union1": "12", "Votes Against": "6", "Total Ballots Counted": "18",
  "Union to Certify": "Demo Workers Union, Local 12, AFL-CIO", ...extra });
export const lost = (n: number, extra: Row = {}): Row => ({ ...base, "Case Number": `00-RC-${String(n).padStart(6, "0")}`, "Date Closed": "02/20/2026",
  "Reason Closed": "Certification of Results", "Votes for Labor Union1": "5", "Votes Against": "13", "Total Ballots Counted": "18", ...extra });
