/**
 * Re-run classification and identity resolution over the raw rows already
 * stored (e.g. after approving union aliases), without re-uploading a file.
 */
import type postgres from "postgres";
import { EXPECTED_COLUMNS } from "@/ingestion/connectors/nlrb/electionResultsCsv";
import { importElectionResults, recomputeAggregates } from "@/ingestion/jobs/importElectionResults";

const q = (s: string) => `"${String(s ?? "").replace(/"/g, '""')}"`;

export async function reprocessStoredResults(sql: postgres.Sql, actor: string | null) {
  const rows = await sql<{ raw: Record<string, string> }[]>`select raw from election_results order by result_id`;
  const text = [EXPECTED_COLUMNS.map(q).join(","), ...rows.map((r) => EXPECTED_COLUMNS.map((c) => q(r.raw[c])).join(","))].join("\n");
  const r = await importElectionResults(sql, text, { triggeredBy: actor, allowVolumeDrop: true, recompute: false });
  if (r.status === "succeeded") await recomputeAggregates(sql); // after the import's buffers are released
  return r;
}
