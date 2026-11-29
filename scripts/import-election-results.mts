/**
 * Import an NLRB Election Results CSV into the database (same job the admin UI uses).
 *   DATABASE_URL=... npx tsx scripts/import-election-results.mts <file.csv> [--allow-volume-drop]
 */
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { importElectionResults } from "@/ingestion/jobs/importElectionResults";

const file = process.argv[2];
if (!file || !process.env.DATABASE_URL) { console.error("usage: DATABASE_URL=... tsx scripts/import-election-results.mts <file.csv>"); process.exit(2); }
const sql = postgres(process.env.DATABASE_URL, { max: 4, onnotice: () => {} });
const t = Date.now();
const r = await importElectionResults(sql, readFileSync(file, "utf8"), { allowVolumeDrop: process.argv.includes("--allow-volume-drop") });
console.log(JSON.stringify({ ...r, report: undefined, seconds: (Date.now() - t) / 1000 }, null, 2));
await sql.end();
process.exit(r.status === "succeeded" ? 0 : 1);
