/**
 * In-memory stand-in for the Congress.gov v3 API (test fixture only — the data is
 * synthetic and never written outside test databases). Mirrors documented
 * behavior: updateDate window filtering, updateDate+asc sort, offset/limit paging
 * with pagination.count/next, bill detail and text endpoints.
 */
import type { FetchLike } from "@/ingestion/connectors/congress/client";

export interface FakeBill {
  congress: number; type: string; number: string; title: string; updateDate: string;
  policyArea?: string | null; introducedDate?: string; sponsor?: string;
  laws?: { type: string; number: string }[]; latestAction?: { actionDate: string; text: string };
  texts?: { type: string; date: string }[];
}

export interface FakeOptions {
  failOn?: (url: URL, call: number) => { status: number; body?: unknown; retryAfter?: string } | null;
  mutateList?: (body: Record<string, unknown>) => unknown;
}

export function fakeBill(n: number, o: Partial<FakeBill> = {}): FakeBill {
  return {
    congress: 119, type: "HR", number: String(n), title: `Synthetic Workplace Bill ${n}`,
    updateDate: `2026-11-${String(10 + (n % 15)).padStart(2, "0")}T12:00:${String(n % 60).padStart(2, "0")}Z`,
    policyArea: "Labor and Employment", introducedDate: "2026-02-03", sponsor: `Rep. Example, Test ${n} [D-OH-1]`,
    latestAction: { actionDate: "2026-03-01", text: "Referred to the Committee on Education and Workforce." },
    texts: [{ type: "Introduced in House", date: "2026-02-03T05:00:00Z" }],
    ...o,
  };
}

export function congressFake(bills: FakeBill[], opts: FakeOptions = {}) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const res = (status: number, body: unknown, retryAfter?: string) => ({
    status, headers: { get: (h: string) => (h.toLowerCase() === "retry-after" ? retryAfter ?? null : null) },
    json: async () => body, text: async () => JSON.stringify(body),
  });
  const fetch: FetchLike = async (raw, init) => {
    calls.push({ url: raw, headers: init.headers });
    const url = new URL(raw);
    const fail = opts.failOn?.(url, calls.length);
    if (fail) return res(fail.status, fail.body ?? { error: { code: "FAKE", message: "injected" } }, fail.retryAfter);
    const parts = url.pathname.replace(/^\/v3\//, "").split("/");
    if (parts[0] !== "bill") return res(404, { error: "not found" });
    const [, congress, type, number, sub] = parts;
    if (!type) {
      const from = url.searchParams.get("fromDateTime"), to = url.searchParams.get("toDateTime");
      const offset = Number(url.searchParams.get("offset") ?? 0), limit = Math.min(250, Number(url.searchParams.get("limit") ?? 20));
      const all = bills.filter((b) => String(b.congress) === congress && (!from || b.updateDate >= from) && (!to || b.updateDate <= to))
        .sort((a, b) => a.updateDate.localeCompare(b.updateDate) || a.number.localeCompare(b.number));
      const page = all.slice(offset, offset + limit);
      const next = offset + limit < all.length ? `https://api.congress.gov/v3/bill/${congress}?offset=${offset + limit}&limit=${limit}&format=json` : undefined;
      const body: Record<string, unknown> = {
        bills: page.map((b) => ({
          congress: b.congress, type: b.type, number: b.number, title: b.title, updateDate: b.updateDate,
          originChamber: "House", url: `https://api.congress.gov/v3/bill/${b.congress}/${b.type.toLowerCase()}/${b.number}?format=json`,
          latestAction: b.latestAction,
        })),
        pagination: { count: all.length, ...(next ? { next } : {}) },
        request: { congress, contentType: "application/json", format: "json" },
      };
      return res(200, opts.mutateList ? opts.mutateList(body) : body);
    }
    const b = bills.find((x) => String(x.congress) === congress && x.type.toLowerCase() === type && x.number === number);
    if (!b) return res(404, { error: "not found" });
    const base = `https://api.congress.gov/v3/bill/${b.congress}/${type}/${b.number}`;
    if (sub === "text") {
      return res(200, { textVersions: (b.texts ?? []).map((t) => ({
        type: t.type, date: t.date,
        formats: [
          { type: "Formatted Text", url: `https://www.congress.gov/${b.congress}/bills/${type}${b.number}/BILLS-${b.congress}${type}${b.number}ih.htm` },
          { type: "PDF", url: `https://www.congress.gov/${b.congress}/bills/${type}${b.number}/BILLS-${b.congress}${type}${b.number}ih.pdf` },
        ],
      })) });
    }
    return res(200, { bill: {
      congress: b.congress, type: b.type, number: b.number, title: b.title, introducedDate: b.introducedDate, updateDate: b.updateDate,
      originChamber: "House", latestAction: b.latestAction, policyArea: b.policyArea ? { name: b.policyArea } : undefined,
      sponsors: b.sponsor ? [{ fullName: b.sponsor, bioguideId: "X000001" }] : [],
      ...(b.laws ? { laws: b.laws } : {}),
      textVersions: { count: (b.texts ?? []).length, url: `${base}/text?format=json` },
    } });
  };
  return { fetch, calls };
}

export const noSleep = async () => {};
