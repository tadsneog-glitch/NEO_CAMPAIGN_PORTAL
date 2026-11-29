/**
 * Fixed-window rate limiter keyed by a salted hash of the client address.
 * In-memory: correct for a single server instance. For multiple instances,
 * replace the store with Postgres or Redis (see docs/DEPLOYMENT.md).
 */
import { createHash } from "node:crypto";
import { headers } from "next/headers";

const windows = new Map<string, { start: number; count: number }>();

export async function clientKey(): Promise<string> {
  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "unknown";
  return createHash("sha256").update(`${process.env.RATE_LIMIT_SALT ?? "dev-salt"}:${ip}`).digest("hex").slice(0, 32);
}

export function hit(bucket: string, key: string, limit: number, windowMs: number, now = Date.now()): boolean {
  const k = `${bucket}:${key}`;
  const w = windows.get(k);
  if (!w || now - w.start >= windowMs) { windows.set(k, { start: now, count: 1 }); return true; }
  w.count++;
  if (windows.size > 50_000) for (const [kk, v] of windows) if (now - v.start >= windowMs) windows.delete(kk);
  return w.count <= limit;
}

export async function allow(bucket: string, limit: number, windowMs: number): Promise<boolean> {
  return hit(bucket, await clientKey(), limit, windowMs);
}
