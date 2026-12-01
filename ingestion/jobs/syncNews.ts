/**
 * Sync official news: NLRB RSS feeds and the Federal Register (every 2 hours).
 *
 * Each source runs independently: if one is blocked or down (e.g. it returns an
 * HTML error page instead of RSS/JSON), that source is marked failing and the
 * others still update. Items are upserted by (source, external id); nothing is
 * deleted or unpublished because a feed no longer lists it (RSS feeds only show
 * their 10 most recent items).
 *
 * Publishing: these are official, verified factual records, so they publish
 * automatically (CLAUDE.md: routine verified factual updates). No analysis or
 * characterisation is generated; decisions are listed as "issued", nothing more.
 */
import type postgres from "postgres";
import { acquireLease, LeaseHeldError, type Lease } from "@/ingestion/jobs/lease";
import { federalRegisterUrls, FeedDriftError, NLRB_FEEDS, parseFederalRegister, parseNlrbRss, type NewsItem } from "@/ingestion/connectors/news/officialFeeds";

const LEASE = "sync:news";
const USER_AGENT = "NEO-Campaign-Portal/1.0 (+https://neo-campaign-portal.onrender.com/methodology)";
export class NewsLockedError extends Error { constructor() { super("A news sync is already running."); } }

export type Fetcher = (url: string) => Promise<{ status: number; contentType: string; text: () => Promise<string> }>;
const defaultFetch: Fetcher = async (url) => {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 30_000);
  try {
    const r = await fetch(url, { headers: { "User-Agent": USER_AGENT }, signal: ac.signal });
    return { status: r.status, contentType: r.headers.get("content-type") ?? "", text: () => r.text() };
  } finally { clearTimeout(t); }
};

export interface SourceResult { sourceId: string; ok: boolean; fetched: number; inserted: number; updated: number; error: string | null }

export async function syncNews(sql: postgres.Sql, opts: { fetch?: Fetcher; now?: Date; frLookbackDays?: number; sleep?: (ms: number) => Promise<void> } = {}) {
  const doFetch = opts.fetch ?? defaultFetch;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = opts.now ?? new Date();
  let lease: Lease;
  try { lease = await acquireLease(sql, LEASE); }
  catch (e) { if (e instanceof LeaseHeldError) throw new NewsLockedError(); throw e; }
  const results: SourceResult[] = [];
  try {
    // NLRB RSS: all feeds count as one source.
    results.push(await runSource(sql, "nlrb-rss", now, async () => {
      const items: NewsItem[] = [];
      for (const [i, f] of NLRB_FEEDS.entries()) {
        if (i > 0) await sleep(1500);
        const r = await doFetch(f.url);
        if (r.status !== 200) throw new Error(`${f.key}: HTTP ${r.status}`);
        items.push(...parseNlrbRss(await r.text(), f));
      }
      return items;
    }));
    // Federal Register: the last N days (default 45), following pagination.
    const since = new Date(now.getTime() - (opts.frLookbackDays ?? 45) * 86_400_000).toISOString().slice(0, 10);
    results.push(await runSource(sql, "federal-register", now, async () => {
      const items: NewsItem[] = [];
      for (const start of federalRegisterUrls(since)) {
        let url: string | null = start, pages = 0;
        while (url && pages++ < 10) {
          const r = await doFetch(url);
          const body = await r.text();
          if (r.status !== 200 || !/json/.test(r.contentType)) throw new Error(`HTTP ${r.status}${/json/.test(r.contentType) ? "" : ` (not JSON: ${body.replace(/\s+/g, " ").slice(0, 80)})`}`);
          const parsed = parseFederalRegister(JSON.parse(body));
          items.push(...parsed.items);
          url = parsed.next && parsed.next.startsWith("https://www.federalregister.gov/api/v1/") ? parsed.next : null;
          if (url) await sleep(1000);
        }
      }
      return items;
    }));
  } finally {
    await lease.release();
  }
  return { results, ok: results.every((r) => r.ok) };
}

async function runSource(sql: postgres.Sql, sourceId: string, now: Date, load: () => Promise<NewsItem[]>): Promise<SourceResult> {
  const [{ id: runId }] = await sql<{ id: number }[]>`insert into ingestion_runs (source_id, kind, status) values (${sourceId}, 'scheduled', 'running') returning id`;
  await sql`update sources set last_attempted_at = ${now} where id = ${sourceId}`;
  const res: SourceResult = { sourceId, ok: false, fetched: 0, inserted: 0, updated: 0, error: null };
  try {
    const all = await load();
    if (all.length === 0) throw new Error("No items returned; nothing changed (an empty feed is not treated as removal).");
    // The same item can appear in more than one feed (e.g. a press release also under Announcements):
    // keep the first, in feed order, so repeated runs don't flip it between versions.
    const seen = new Set<string>();
    const items = all.filter((i) => (seen.has(i.id) ? false : (seen.add(i.id), true)));
    res.fetched = items.length;
    await sql.begin(async (tx) => {
      const nums = [...new Set(items.flatMap((i) => i.caseNumbers))];
      const known = new Set((await tx<{ case_number: string }[]>`select case_number from cases where case_number = any(${nums})`).map((r) => r.case_number));
      for (const it of items) {
        const [r] = await tx<{ inserted: boolean }[]>`
          insert into articles (id, title, summary, category, jurisdiction, event_date, published_at, verified_at, sources, relevance,
            related_case_numbers, verification, published, is_demo, source_id, external_id, raw, updated_at)
          values (${it.id}, ${it.title}, ${it.summary}, ${it.category}, 'US', ${it.eventDate}, ${it.eventDate}, ${now},
            ${tx.json(it.sources as never)}, ${it.relevance}, ${it.caseNumbers.filter((n) => known.has(n))}, 'verified', true, false,
            ${it.sourceId}, ${it.externalId}, ${tx.json(it.raw as never)}, ${now})
          on conflict (id) do update set title = excluded.title, summary = excluded.summary, category = excluded.category,
            event_date = excluded.event_date, published_at = excluded.published_at, verified_at = excluded.verified_at,
            sources = excluded.sources, relevance = excluded.relevance, related_case_numbers = excluded.related_case_numbers,
            raw = excluded.raw, updated_at = excluded.updated_at
          where (articles.title, articles.summary, articles.sources, articles.related_case_numbers)
             is distinct from (excluded.title, excluded.summary, excluded.sources, excluded.related_case_numbers)
          returning (xmax = 0) as inserted`;
        if (r?.inserted) res.inserted++; else if (r) res.updated++;
      }
    });
    res.ok = true;
    await sql`update sources set state = 'active', last_succeeded_at = ${now}, data_as_of = ${now} where id = ${sourceId}`;
  } catch (e) {
    res.error = e instanceof FeedDriftError ? `Feed format changed: ${e.message}` : (e as Error).message;
    await sql`update sources set state = 'failing' where id = ${sourceId}`;
  }
  await sql`update ingestion_runs set status = ${res.ok ? "succeeded" : "failed"}, finished_at = now(), rows_in = ${res.fetched},
    inserted = ${res.inserted}, updated = ${res.updated}, unchanged = ${Math.max(0, res.fetched - res.inserted - res.updated)}, error = ${res.error} where id = ${runId}`;
  return res;
}
