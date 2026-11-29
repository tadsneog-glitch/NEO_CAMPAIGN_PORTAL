/**
 * Minimal, defensive Congress.gov v3 API client.
 *
 *  - Only ever talks to https://api.congress.gov/v3 (pagination `next` links are
 *    re-validated against that origin, so a response cannot redirect us elsewhere).
 *  - The key goes in the X-Api-Key header (never in URLs, so it never lands in logs).
 *  - Client-side rate limit (default 4,500 requests/hour, under the documented 5,000).
 *  - Retries 429 and 5xx with exponential backoff and full jitter; honours Retry-After.
 *  - Per-request timeout; a per-run request budget so one run cannot exhaust the quota.
 */
export const API_ORIGIN = "https://api.congress.gov";
export const API_BASE = `${API_ORIGIN}/v3`;

export class CongressApiError extends Error {
  constructor(message: string, readonly status: number | null, readonly code: string | null = null) { super(message); }
}
export class MissingCredentialsError extends Error {
  constructor() { super("CONGRESS_API_KEY is not set. The Congress.gov connector stays inactive until a key is configured."); }
}
export class BudgetExhaustedError extends Error {
  constructor(readonly used: number) { super(`Request budget of ${used} exhausted for this run.`); }
}

export type FetchLike = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<{
  status: number; headers: { get(name: string): string | null }; json(): Promise<unknown>; text(): Promise<string>;
}>;

export interface ClientOptions {
  apiKey?: string;
  fetch?: FetchLike;
  requestsPerHour?: number;
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  timeoutMs?: number;
  budget?: number;               // max HTTP requests per client instance (one run)
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  now?: () => number;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Resolve a path or a `next` link to a safe API URL, or throw. */
export function safeApiUrl(pathOrUrl: string, params: Record<string, string | number | undefined> = {}): URL {
  const u = pathOrUrl.startsWith("http") ? new URL(pathOrUrl) : new URL(`${API_BASE}/${pathOrUrl.replace(/^\/+/, "")}`);
  if (u.origin !== API_ORIGIN || !u.pathname.startsWith("/v3/") || u.username || u.password) {
    throw new CongressApiError(`Refusing to fetch non-Congress.gov URL: ${u.origin}${u.pathname}`, null, "UNSAFE_URL");
  }
  u.searchParams.delete("api_key"); // never carry a key in a URL
  u.searchParams.set("format", "json");
  for (const [k, v] of Object.entries(params)) if (v !== undefined) u.searchParams.set(k, String(v));
  return u;
}

export class CongressClient {
  private readonly o: Required<Omit<ClientOptions, "apiKey">> & { apiKey: string };
  private stamps: number[] = [];
  requests = 0;

  constructor(opts: ClientOptions = {}) {
    const apiKey = opts.apiKey ?? process.env.CONGRESS_API_KEY ?? "";
    if (!apiKey) throw new MissingCredentialsError();
    this.o = {
      apiKey,
      fetch: opts.fetch ?? (globalThis.fetch as unknown as FetchLike),
      requestsPerHour: opts.requestsPerHour ?? envInt("CONGRESS_REQUESTS_PER_HOUR", 4500),
      maxRetries: opts.maxRetries ?? 5,
      baseDelayMs: opts.baseDelayMs ?? 1000,
      maxDelayMs: opts.maxDelayMs ?? 60_000,
      timeoutMs: opts.timeoutMs ?? 30_000,
      budget: opts.budget ?? envInt("CONGRESS_RUN_BUDGET", 1500),
      sleep: opts.sleep ?? defaultSleep,
      random: opts.random ?? Math.random,
      now: opts.now ?? Date.now,
    };
  }

  /** Sliding one-hour window rate limit. */
  private async throttle() {
    const hour = 3_600_000;
    for (;;) {
      const t = this.o.now();
      this.stamps = this.stamps.filter((s) => t - s < hour);
      if (this.stamps.length < this.o.requestsPerHour) { this.stamps.push(t); return; }
      await this.o.sleep(this.stamps[0] + hour - t + 5);
    }
  }

  async get<T = unknown>(pathOrUrl: string, params: Record<string, string | number | undefined> = {}): Promise<T> {
    const url = safeApiUrl(pathOrUrl, params).toString();
    for (let attempt = 0; ; attempt++) {
      if (this.requests >= this.o.budget) throw new BudgetExhaustedError(this.requests);
      await this.throttle();
      this.requests++;
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), this.o.timeoutMs);
      let status: number | null = null, retryAfter: string | null = null, body: unknown = null, err: string | null = null;
      try {
        const res = await this.o.fetch(url, { headers: { "X-Api-Key": this.o.apiKey, Accept: "application/json" }, signal: ac.signal });
        status = res.status; retryAfter = res.headers.get("retry-after");
        if (status >= 200 && status < 300) return (await res.json()) as T;
        try { body = await res.json(); } catch { body = null; }
      } catch (e) {
        err = (e as Error).name === "AbortError" ? "timeout" : (e as Error).message;
      } finally { clearTimeout(timer); }

      const code = (body as { error?: { code?: string } } | null)?.error?.code ?? null;
      const retryable = status === null || status === 429 || status >= 500;
      if (!retryable || attempt >= this.o.maxRetries) {
        const what = status === null ? `network error (${err})` : `HTTP ${status}${code ? ` ${code}` : ""}`;
        throw new CongressApiError(`Congress.gov request failed: ${what} for ${redact(url)}`, status, code);
      }
      const ra = retryAfter && /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : 0;
      const exp = Math.min(this.o.maxDelayMs, this.o.baseDelayMs * 2 ** attempt);
      await this.o.sleep(Math.max(ra, Math.floor(this.o.random() * exp)));
    }
  }
}

function envInt(name: string, fallback: number): number {
  const v = Number(process.env[name]);
  return Number.isInteger(v) && v > 0 ? v : fallback;
}

const redact = (u: string) => u.replace(/([?&]api_key=)[^&]*/i, "$1REDACTED");
