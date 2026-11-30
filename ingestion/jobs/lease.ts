/**
 * Expiring leases for "one run at a time" jobs.
 *
 * A lease is a row in job_leases with an expiry. The holder renews it on a timer;
 * if the process dies (OOM kill, cancel, crash) renewals stop and the lease
 * expires, so the next run can start. Unlike session advisory locks, nothing is
 * left behind if a pooled database session outlives its client.
 *
 * Callers should check `lease.assertHeld()` before committing work: if renewals
 * failed for longer than the TTL another run may have taken over.
 */
import os from "node:os";
import { randomBytes } from "node:crypto";
import type postgres from "postgres";

export class LeaseHeldError extends Error {
  constructor(readonly name: string, readonly holder: string, readonly expiresAt: Date) {
    super(`Job "${name}" is already running (held by ${holder} until ${expiresAt.toISOString()}).`);
  }
}
export class LeaseLostError extends Error {
  constructor(name: string) { super(`Lost the "${name}" lease (not renewed in time); stopping so another run can continue safely.`); }
}

export interface Lease {
  name: string;
  holder: string;
  /** Throws LeaseLostError if renewal failed or another holder took over. */
  assertHeld(): void;
  release(): Promise<void>;
}

export interface LeaseOptions { ttlSeconds?: number; renewEverySeconds?: number; holder?: string }

const newHolder = () => `${os.hostname()}:${process.pid}:${randomBytes(4).toString("hex")}`;

/** Take the lease if it's free or expired; otherwise throw LeaseHeldError. */
export async function acquireLease(sql: postgres.Sql, name: string, opts: LeaseOptions = {}): Promise<Lease> {
  const ttl = opts.ttlSeconds ?? 300;
  const every = opts.renewEverySeconds ?? Math.max(1, Math.floor(ttl / 5)); // seconds (fractions allowed)
  const holder = opts.holder ?? newHolder();
  const [row] = await sql<{ holder: string }[]>`
    insert into job_leases (name, holder, expires_at) values (${name}, ${holder}, now() + make_interval(secs => ${ttl}))
    on conflict (name) do update set holder = excluded.holder, acquired_at = now(), renewed_at = now(), expires_at = excluded.expires_at
      where job_leases.expires_at < now()
    returning holder`;
  if (!row) {
    const [cur] = await sql<{ holder: string; expires_at: Date }[]>`select holder, expires_at from job_leases where name = ${name}`;
    throw new LeaseHeldError(name, cur?.holder ?? "unknown", cur?.expires_at ?? new Date());
  }

  let lost = false, released = false;
  const renew = async () => {
    try {
      const r = await sql`update job_leases set renewed_at = now(), expires_at = now() + make_interval(secs => ${ttl})
        where name = ${name} and holder = ${holder} returning 1`;
      if (r.length === 0) lost = true;
    } catch {
      // A transient DB error: keep trying; if it lasts past the TTL the next renew finds the lease gone.
    }
  };
  const timer = setInterval(() => { if (!released) void renew(); }, every * 1000);
  timer.unref?.();

  return {
    name, holder,
    assertHeld() { if (lost) throw new LeaseLostError(name); },
    async release() {
      if (released) return;
      released = true;
      clearInterval(timer);
      await sql`delete from job_leases where name = ${name} and holder = ${holder}`;
    },
  };
}
