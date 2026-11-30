/**
 * Run one job once, in this process, without the queue (operator use and smoke tests).
 *   DATABASE_URL=... npx tsx scripts/run-job.mts congress-bills [--congress 119] [--budget 50]
 *   DATABASE_URL=... npx tsx scripts/run-job.mts nightly-reconcile
 */
import postgres from "postgres";
import { jobByName, JOBS } from "@/jobs/registry";
import { syncCongressBills } from "@/ingestion/jobs/syncCongressBills";

const [name, ...rest] = process.argv.slice(2);
const arg = (k: string) => { const i = rest.indexOf(k); return i >= 0 ? rest[i + 1] : undefined; };
const job = name ? jobByName(name) : undefined;
if (!job || !process.env.DATABASE_URL) {
  console.error(`usage: DATABASE_URL=... tsx scripts/run-job.mts <${JOBS.map((j) => j.name).join("|")}> [--congress N] [--budget N]`);
  process.exit(2);
}
const sql = postgres(process.env.DATABASE_URL, { max: 3, onnotice: () => {} }); // lock session + transaction + 1
let out: unknown;
if (name === "congress-bills" && (arg("--congress") || arg("--budget"))) {
  out = await syncCongressBills(sql, {
    kind: "manual",
    congresses: arg("--congress") ? [Number(arg("--congress"))] : undefined,
    clientOptions: arg("--budget") ? { budget: Number(arg("--budget")) } : undefined,
  });
} else {
  const reason = job.inactiveReason();
  if (reason) { console.error(`${name} is inactive: ${reason}`); process.exit(3); }
  out = await job.run({ sql, jobId: `cli-${Date.now()}`, kind: "manual" });
}
console.log(JSON.stringify(out, null, 2));
await sql.end();
