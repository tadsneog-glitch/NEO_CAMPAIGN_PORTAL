/**
 * Public case-list query: parsing, validation, filtering, sorting, paging.
 * Query strings contain only public criteria. Unknown parameters are dropped.
 */
import type { CaseStatus, NlrbCase } from "@/lib/domain/types";

export const SORT_KEYS = ["employer", "union", "employees", "location", "counsel", "unionRecord", "counselRecord", "filed"] as const;
export type SortKey = (typeof SORT_KEYS)[number];

export const CASE_TYPE_GROUPS = {
  RC: { label: "RC — Union petitions for certification", types: ["RC"] },
  R_ALL: { label: "All representation cases (RC, RM, RD, UD, UC, AC)", types: ["RC", "RM", "RD", "UD", "UC", "AC"] },
  ULP: { label: "Unfair labor practice cases (CA, CB, CC, CD, CE, CG, CP)", types: ["CA", "CB", "CC", "CD", "CE", "CG", "CP"] },
  ALL: { label: "All NLRB case types", types: null },
} as const;
export type CaseTypeGroup = keyof typeof CASE_TYPE_GROUPS;

export interface CaseQuery {
  q: string;
  group: CaseTypeGroup;
  status: CaseStatus | "all";
  state: string | null;
  sort: SortKey;
  dir: "asc" | "desc";
  page: number;
  pageSize: number;
  year: number | null;
}

export const DEFAULT_QUERY: Omit<CaseQuery, "year"> = {
  q: "", group: "RC", status: "open", state: null, sort: "filed", dir: "desc", page: 1, pageSize: 25,
};

type Raw = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export function parseCaseQuery(raw: Raw): CaseQuery {
  const q = (one(raw.q) ?? "").slice(0, 120);
  const g = one(raw.type);
  const group = (g && g in CASE_TYPE_GROUPS ? g : DEFAULT_QUERY.group) as CaseTypeGroup;
  const s = one(raw.status);
  const status = s === "open" || s === "closed" || s === "unknown" || s === "all" ? s : DEFAULT_QUERY.status;
  const st = one(raw.state)?.toUpperCase();
  const state = st && /^[A-Z]{2}$/.test(st) ? st : null;
  const so = one(raw.sort) as SortKey | undefined;
  const sort = so && (SORT_KEYS as readonly string[]).includes(so) ? so : DEFAULT_QUERY.sort;
  const dir = one(raw.dir) === "asc" ? "asc" : one(raw.dir) === "desc" ? "desc" : DEFAULT_QUERY.dir;
  const page = Math.max(1, Math.min(10_000, Number.parseInt(one(raw.page) ?? "1", 10) || 1));
  const ps = Number.parseInt(one(raw.size) ?? "", 10);
  const pageSize = [10, 25, 50, 100].includes(ps) ? ps : DEFAULT_QUERY.pageSize;
  const y = Number.parseInt(one(raw.year) ?? "", 10);
  const year = y >= 2000 && y <= 2100 ? y : null;
  return { q, group, status, state, sort, dir, page, pageSize, year };
}

/** Serialize back to a URL query, omitting defaults so shared URLs stay short. */
export function toSearchParams(q: Partial<CaseQuery>, base?: CaseQuery): URLSearchParams {
  const m = { ...(base ?? DEFAULT_QUERY), ...q } as CaseQuery;
  const p = new URLSearchParams();
  if (m.q) p.set("q", m.q);
  if (m.group !== DEFAULT_QUERY.group) p.set("type", m.group);
  if (m.status !== DEFAULT_QUERY.status) p.set("status", m.status);
  if (m.state) p.set("state", m.state);
  if (m.sort !== DEFAULT_QUERY.sort) p.set("sort", m.sort);
  if (m.dir !== DEFAULT_QUERY.dir) p.set("dir", m.dir);
  if (m.page > 1) p.set("page", String(m.page));
  if (m.pageSize !== DEFAULT_QUERY.pageSize) p.set("size", String(m.pageSize));
  if (m.year) p.set("year", String(m.year));
  return p;
}

export function matchesFilters(c: NlrbCase, q: CaseQuery): boolean {
  const types = CASE_TYPE_GROUPS[q.group].types as readonly string[] | null;
  if (types && !types.includes(c.caseType)) return false;
  if (q.status !== "all" && c.status !== q.status) return false;
  if (q.state && !c.locations.some((l) => l.state === q.state)) return false;
  if (q.q) {
    const needle = q.q.toLowerCase();
    const hay = [
      c.caseNumber, c.name, c.employer.legalName, c.employer.dba,
      ...c.unions.flatMap((u) => [u.local?.name, u.parent?.name]),
      ...c.representatives.flatMap((r) => [r.attorneyName, r.firm?.name]),
      ...c.locations.flatMap((l) => [l.city, l.state, l.facility]),
    ].filter(Boolean).join(" ").toLowerCase();
    if (!hay.includes(needle)) return false;
  }
  return true;
}

/** Nulls always sort last regardless of direction (a missing value is not zero). */
export function compareNullable<T extends string | number>(a: T | null, b: T | null, dir: "asc" | "desc"): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  const r = a < b ? -1 : a > b ? 1 : 0;
  return dir === "asc" ? r : -r;
}
