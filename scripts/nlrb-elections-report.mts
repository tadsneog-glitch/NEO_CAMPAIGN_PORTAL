/**
 * Dry-run an NLRB Election Results CSV through the connector and print a
 * reconciliation report plus the top union records for a year. Writes nothing.
 *   npx tsx scripts/nlrb-elections-report.mts <file.csv> [year]
 */
import { readFileSync } from "node:fs";
import { aliasCandidates, normalize } from "@/ingestion/connectors/nlrb/electionResultsCsv";
import { unionRecord, formatRecord } from "@/lib/records/methodology";

const [file, yearArg] = process.argv.slice(2);
if (!file) { console.error("usage: tsx scripts/nlrb-elections-report.mts <file.csv> [year]"); process.exit(2); }
const year = Number(yearArg ?? new Date().getFullYear());
const { elections, report } = normalize(readFileSync(file, "utf8"));
console.log(JSON.stringify(report, null, 2));

const parents = new Map<string, string>();
for (const e of elections) for (const u of e.unionsOnBallot) if (u.parent) parents.set(u.parent.id, u.parent.name);
const recs = [...parents].map(([id, name]) => unionRecord(id, name, "parent", elections, year)).filter((r) => r.denominator > 0)
  .sort((a, b) => b.denominator - a.denominator).slice(0, 10);
console.log(`\nTop parent-level union records, ${year} (${recs[0]?.basis ?? ""}):`);
for (const r of recs) console.log(`  ${formatRecord(r).padEnd(24)} ${r.subjectLabel}`);

const cands = aliasCandidates(elections, 20);
console.log(`\nCandidate duplicate parent names for admin review (${cands.length}, first 12):`);
for (const c of cands.slice(0, 12)) console.log(`  ${c.a}  <->  ${c.b}`);
