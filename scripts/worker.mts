/**
 * Long-running background worker. Run under a process supervisor on a host that
 * keeps it alive (see docs/OPERATIONS.md):
 *   DATABASE_URL=... CONGRESS_API_KEY=... npm run worker
 */
import { startWorker } from "@/jobs/worker";

const url = process.env.DATABASE_URL;
if (!url) { console.error("DATABASE_URL is required"); process.exit(2); }
const w = await startWorker({ databaseUrl: url });
let stopping = false;
for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, async () => {
    if (stopping) return;
    stopping = true;
    await w.stop();
    process.exit(0);
  });
}
