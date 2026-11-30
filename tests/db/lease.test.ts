import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import { ADMIN_URL, freshDatabase } from "./helpers";
import { acquireLease, LeaseHeldError, LeaseLostError } from "@/ingestion/jobs/lease";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe.skipIf(!ADMIN_URL)("job leases", () => {
  let sql: postgres.Sql; let drop: () => Promise<void>;
  beforeAll(async () => { ({ sql, drop } = await freshDatabase()); });
  afterAll(async () => { await drop?.(); });

  it("allows one holder at a time and frees the lease on release", async () => {
    const a = await acquireLease(sql, "t1", { ttlSeconds: 60 });
    await expect(acquireLease(sql, "t1", { ttlSeconds: 60 })).rejects.toBeInstanceOf(LeaseHeldError);
    await a.release();
    const b = await acquireLease(sql, "t1", { ttlSeconds: 60 });
    expect(b.holder).not.toBe(a.holder);
    await b.release();
  });

  it("a crashed holder's lease expires and can be taken over (no manual cleanup)", async () => {
    // Simulate a killed process: take the lease, never renew or release it.
    await acquireLease(sql, "t2", { ttlSeconds: 1, renewEverySeconds: 3600 });
    await expect(acquireLease(sql, "t2", { ttlSeconds: 1 })).rejects.toBeInstanceOf(LeaseHeldError);
    await wait(1300);
    const next = await acquireLease(sql, "t2", { ttlSeconds: 60 });
    next.assertHeld();
    await next.release();
  });

  it("renewal keeps a live holder's lease beyond its TTL", async () => {
    const a = await acquireLease(sql, "t3", { ttlSeconds: 1, renewEverySeconds: 0.2 });
    await wait(1600);
    await expect(acquireLease(sql, "t3", { ttlSeconds: 1 })).rejects.toBeInstanceOf(LeaseHeldError);
    a.assertHeld();
    await a.release();
  });

  it("a holder that lost its lease finds out before committing", async () => {
    const stuck = await acquireLease(sql, "t4", { ttlSeconds: 1, renewEverySeconds: 1 });
    // Simulate a stall: renewals are late, the lease expires and another run takes it.
    await sql`update job_leases set expires_at = now() - interval '1 second' where name = 't4'`;
    const other = await acquireLease(sql, "t4", { ttlSeconds: 60 });
    await wait(1300); // the stuck holder's next renewal finds the lease gone
    expect(() => stuck.assertHeld()).toThrow(LeaseLostError);
    await stuck.release(); // must not remove the new holder's lease
    await expect(acquireLease(sql, "t4", { ttlSeconds: 60 })).rejects.toBeInstanceOf(LeaseHeldError);
    await other.release();
  });
});
