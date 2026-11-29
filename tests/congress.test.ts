import { describe, expect, it } from "vitest";
import { CongressApiError, CongressClient, BudgetExhaustedError, MissingCredentialsError, safeApiUrl } from "@/ingestion/connectors/congress/client";
import { BillDetailSchema, CongressSchemaDriftError, billKey, billStatus, currentCongress, normalizeBill, normalizeVersions, parse, relevance } from "@/ingestion/connectors/congress/bills";
import { congressFake, fakeBill, noSleep } from "./support/congressFake";

const client = (fetch: ReturnType<typeof congressFake>["fetch"], o = {}) => new CongressClient({ apiKey: "test-key", fetch, sleep: noSleep, random: () => 0.5, ...o });

describe("Congress.gov client", () => {
  it("requires a key and never puts it in the URL", async () => {
    expect(() => new CongressClient({ apiKey: "" })).toThrow(MissingCredentialsError);
    const f = congressFake([fakeBill(1)]);
    await client(f.fetch).get("bill/119", { limit: 5 });
    expect(f.calls[0].headers["X-Api-Key"]).toBe("test-key");
    expect(f.calls[0].url).not.toMatch(/api_key/);
    expect(safeApiUrl("https://api.congress.gov/v3/bill/119?api_key=leak").search).not.toMatch(/leak/);
  });

  it("refuses non-Congress.gov URLs, including hostile pagination links", () => {
    for (const u of ["https://evil.example/v3/bill", "http://api.congress.gov/v3/bill", "https://api.congress.gov.evil.example/v3/x",
      "https://user:pw@api.congress.gov/v3/bill", "https://api.congress.gov/admin"]) {
      expect(() => safeApiUrl(u), u).toThrow(CongressApiError);
    }
  });

  it("retries 429/5xx with backoff honoring Retry-After, then succeeds", async () => {
    const slept: number[] = [];
    const f = congressFake([fakeBill(1)], { failOn: (_u, n) => (n === 1 ? { status: 429, retryAfter: "7" } : n === 2 ? { status: 503 } : null) });
    const r = await client(f.fetch, { sleep: async (ms: number) => { slept.push(ms); } }).get<{ bills: unknown[] }>("bill/119");
    expect(r.bills).toHaveLength(1);
    expect(slept[0]).toBe(7000);
    expect(f.calls).toHaveLength(3);
  });

  it("does not retry auth errors and reports the API error code", async () => {
    const f = congressFake([], { failOn: () => ({ status: 403, body: { error: { code: "API_KEY_INVALID", message: "x" } } }) });
    await expect(client(f.fetch).get("bill/119")).rejects.toMatchObject({ status: 403, code: "API_KEY_INVALID" });
    expect(f.calls).toHaveLength(1);
  });

  it("gives up after maxRetries on persistent 5xx", async () => {
    const f = congressFake([], { failOn: () => ({ status: 500 }) });
    await expect(client(f.fetch, { maxRetries: 2 }).get("bill/119")).rejects.toMatchObject({ status: 500 });
    expect(f.calls).toHaveLength(3);
  });

  it("enforces the per-run request budget", async () => {
    const f = congressFake([fakeBill(1)]);
    const c = client(f.fetch, { budget: 2 });
    await c.get("bill/119"); await c.get("bill/119");
    await expect(c.get("bill/119")).rejects.toBeInstanceOf(BudgetExhaustedError);
  });

  it("throttles to the hourly limit", async () => {
    let t = 0; const slept: number[] = [];
    const f = congressFake([fakeBill(1)]);
    const c = client(f.fetch, { requestsPerHour: 2, now: () => t, sleep: async (ms: number) => { slept.push(ms); t += ms; } });
    await c.get("bill/119"); await c.get("bill/119"); await c.get("bill/119");
    expect(slept.length).toBe(1);
    expect(slept[0]).toBeGreaterThanOrEqual(3_600_000);
  });
});

describe("bill normalization", () => {
  const detail = (o: Record<string, unknown> = {}) => parse(BillDetailSchema, { bill: {
    congress: 119, type: "HR", number: "42", title: " Workplace Example Act ", introducedDate: "2026-02-03", updateDate: "2026-11-20T10:00:00Z",
    policyArea: { name: "Labor and Employment" }, sponsors: [{ fullName: "Rep. Example [D-OH-1]" }],
    latestAction: { actionDate: "2026-03-01", text: "Referred to committee." }, ...o } }, "test").bill;

  it("builds official identifiers and congress.gov links", () => {
    expect(billKey(119, "hr", "42")).toMatchObject({ id: "us-hr-119-42", officialId: "H.R. 42 (119th Congress)",
      pageUrl: "https://www.congress.gov/bill/119th-congress/house-bill/42", apiPath: "bill/119/hr/42" });
    expect(billKey(112, "SJRES", "3").officialId).toBe("S.J.Res. 3 (112th Congress)");
    expect(billKey(111, "S", "1").officialId).toBe("S. 1 (111th Congress)");
    expect(() => billKey(119, "XX", "1")).toThrow();
    expect(() => billKey(119, "HR", "1; drop")).toThrow();
  });

  it("derives the Congress in session, switching on January 3 of odd years", () => {
    expect(currentCongress(new Date("2026-11-29T00:00:00Z"))).toBe(119);
    expect(currentCongress(new Date("2027-01-02T12:00:00Z"))).toBe(119);
    expect(currentCongress(new Date("2027-01-03T12:00:00Z"))).toBe(120);
    expect(currentCongress(new Date("2025-06-01T00:00:00Z"))).toBe(119);
  });

  it("calls a bill law only when the API lists a law", () => {
    expect(billStatus(detail(), 119)).toBe("Pending in Congress (not enacted)");
    expect(billStatus(detail({ congress: 118 }), 119)).toBe("Not enacted in the 118th Congress");
    expect(billStatus(detail({ latestAction: { actionDate: "2026-05-01", text: "Became Public Law No: 119-99." } }), 119)).toBe("Pending in Congress (not enacted)");
    expect(billStatus(detail({ laws: [{ type: "Public Law", number: "119-21" }] }), 119)).toBe("Became Public Law 119-21");
  });

  it("publishes official policy-area matches; holds keyword-only matches for review", () => {
    expect(relevance(detail())).toMatchObject({ include: true, publish: true });
    expect(relevance(detail({ policyArea: { name: "Taxation" }, title: "To amend the National Labor Relations Act" }))).toMatchObject({ include: true, publish: false });
    expect(relevance(detail({ policyArea: { name: "Taxation" }, title: "Tax Simplification Act" }))).toMatchObject({ include: false });
    expect(relevance(detail({ policyArea: null, title: "Overtime Pay for Truckers Act" }))).toMatchObject({ include: true, publish: false });
  });

  it("normalizes with a stable hash that ignores raw-only changes", () => {
    const a = normalizeBill(detail(), { include: true, publish: true, reason: "r" }, new Date("2026-11-29T00:00:00Z"));
    expect(a).toMatchObject({ id: "us-hr-119-42", title: "Workplace Example Act", sponsor: "Rep. Example [D-OH-1]", introduced_on: "2026-02-03",
      subjects: ["Labor and Employment"], latest_action: { date: "2026-03-01", text: "Referred to committee." } });
    const b = normalizeBill(detail({ updateDate: "2026-11-21T00:00:00Z", cosponsors: { count: 3 } }), { include: true, publish: true, reason: "r" }, new Date("2026-11-29T00:00:00Z"));
    expect(b.source_hash).toBe(a.source_hash);
    const c = normalizeBill(detail({ latestAction: { actionDate: "2026-04-01", text: "Passed House." } }), { include: true, publish: true, reason: "r" }, new Date("2026-11-29T00:00:00Z"));
    expect(c.source_hash).not.toBe(a.source_hash);
  });

  it("orders text versions, marks the latest current, and rejects off-site links", () => {
    const v = normalizeVersions([
      { type: "Engrossed in House", date: "2026-05-01T04:00:00Z", formats: [{ type: "PDF", url: "https://www.congress.gov/a.pdf" }, { type: "Formatted Text", url: "https://www.congress.gov/a.htm" }] },
      { type: "Introduced in House", date: "2026-02-03T05:00:00Z", formats: [{ type: "Formatted Text", url: "https://www.congress.gov/i.htm" }] },
      { type: "Odd", date: "2026-06-01T00:00:00Z", formats: [{ type: "Formatted Text", url: "https://evil.example/x" }] },
      { type: "Undated", date: null, formats: [{ type: "PDF", url: "https://www.congress.gov/u.pdf" }] },
    ]);
    expect(v.map((x) => [x.label, x.version_date, x.url, x.is_current])).toEqual([
      ["Introduced in House", "2026-02-03", "https://www.congress.gov/i.htm", false],
      ["Engrossed in House", "2026-05-01", "https://www.congress.gov/a.htm", true],
    ]);
  });

  it("treats missing core fields as schema drift", () => {
    expect(() => parse(BillDetailSchema, { bill: { congress: 119, type: "HR" } }, "x")).toThrow(CongressSchemaDriftError);
    expect(() => parse(BillDetailSchema, { bills: [] }, "x")).toThrow(/schema drift/);
  });
});
