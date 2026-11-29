/**
 * Congress.gov bills → legal_items.
 *
 * Response shapes are validated with zod. A missing or retyped field we depend on
 * is schema drift: the run aborts before writing, so the last verified data stays.
 * Field names follow the official BillEndpoint documentation; JSON nesting was
 * checked against fixtures and must be re-confirmed against a live response
 * (see docs/SOURCES/congress-api.md).
 *
 * Nothing here infers legal status beyond the official fields: a bill is
 * "Became law" only when the API lists a law for it.
 */
import { createHash } from "node:crypto";
import { z } from "zod";

export class CongressSchemaDriftError extends Error {
  constructor(where: string, issues: z.core.$ZodIssue[]) {
    super(`Congress.gov schema drift in ${where}: ${issues.slice(0, 5).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ")}`);
  }
}

const action = z.object({ actionDate: z.string(), text: z.string() }).loose();

export const BillListSchema = z.object({
  bills: z.array(z.object({
    congress: z.number().int(),
    type: z.string().min(1),
    number: z.union([z.string(), z.number()]).transform(String),
    title: z.string(),
    updateDate: z.string(),
    url: z.string(),
    latestAction: action.nullish(),
  }).loose()),
  pagination: z.object({ count: z.number().int().nonnegative(), next: z.string().nullish() }).loose(),
}).loose();
export type BillListItem = z.infer<typeof BillListSchema>["bills"][number];

export const BillDetailSchema = z.object({
  bill: z.object({
    congress: z.number().int(),
    type: z.string().min(1),
    number: z.union([z.string(), z.number()]).transform(String),
    title: z.string(),
    introducedDate: z.string().nullish(),
    updateDate: z.string(),
    originChamber: z.string().nullish(),
    latestAction: action.nullish(),
    policyArea: z.object({ name: z.string() }).loose().nullish(),
    sponsors: z.array(z.object({ fullName: z.string(), bioguideId: z.string().nullish() }).loose()).nullish(),
    laws: z.array(z.object({ number: z.string(), type: z.string() }).loose()).nullish(),
    textVersions: z.object({ count: z.number().int(), url: z.string() }).loose().nullish(),
  }).loose(),
}).loose();
export type BillDetail = z.infer<typeof BillDetailSchema>["bill"];

export const TextVersionsSchema = z.object({
  textVersions: z.array(z.object({
    date: z.string().nullish(),
    type: z.string(),
    formats: z.array(z.object({ type: z.string(), url: z.string() }).loose()),
  }).loose()),
}).loose();
export type TextVersion = z.infer<typeof TextVersionsSchema>["textVersions"][number];

export function parse<S extends z.ZodType>(schema: S, data: unknown, where: string): z.infer<S> {
  const r = schema.safeParse(data);
  if (!r.success) throw new CongressSchemaDriftError(where, r.error.issues);
  return r.data;
}

// ------------------------------------------------------------------ identifiers
const TYPE_LABEL: Record<string, string> = {
  HR: "H.R.", S: "S.", HJRES: "H.J.Res.", SJRES: "S.J.Res.", HCONRES: "H.Con.Res.", SCONRES: "S.Con.Res.", HRES: "H.Res.", SRES: "S.Res.",
};
const TYPE_SLUG: Record<string, string> = {
  HR: "house-bill", S: "senate-bill", HJRES: "house-joint-resolution", SJRES: "senate-joint-resolution",
  HCONRES: "house-concurrent-resolution", SCONRES: "senate-concurrent-resolution", HRES: "house-resolution", SRES: "senate-resolution",
};
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th"}`;

export function billKey(congress: number, type: string, number: string) {
  const t = type.toUpperCase();
  if (!TYPE_LABEL[t]) throw new Error(`Unknown bill type ${type}`);
  if (!/^\d{1,6}$/.test(number)) throw new Error(`Bad bill number ${number}`);
  return {
    id: `us-${t.toLowerCase()}-${congress}-${number}`,
    officialId: `${TYPE_LABEL[t]} ${number} (${ordinal(congress)} Congress)`,
    apiPath: `bill/${congress}/${t.toLowerCase()}/${number}`,
    pageUrl: `https://www.congress.gov/bill/${ordinal(congress)}-congress/${TYPE_SLUG[t]}/${number}`,
  };
}

/** The Congress in session on a date (a new Congress convenes January 3 of odd years). */
export function currentCongress(d = new Date()): number {
  const y = d.getUTCFullYear();
  const beforeJan3 = d.getUTCMonth() === 0 && d.getUTCDate() < 3;
  const year = y % 2 === 1 && beforeJan3 ? y - 1 : y;
  return Math.floor((year - 1789) / 2) + 1;
}

// ------------------------------------------------------------------ relevance
/** CRS policy area for labor bills (official field value; confirm against live data). */
export const LABOR_POLICY_AREA = "Labor and Employment";

const KEYWORDS: [RegExp, string][] = [
  [/\bnational labor relations\b|\bNLRA\b|\bNLRB\b/i, "National Labor Relations Act / NLRB"],
  [/\blabor[- ]management\b|\bLMRDA\b|\bTaft[- ]Hartley\b/i, "labor-management relations"],
  [/\bcollective bargaining\b|\blabor unions?\b|\bunion (?:organizing|elections?|representation)\b/i, "unions and collective bargaining"],
  [/\bright[- ]to[- ]work\b/i, "right-to-work"],
  [/\bfair labor standards\b|\bovertime\b|\bminimum wage\b/i, "wage and hour"],
  [/\bindependent contractors?\b|\bworker classification\b|\bjoint employer\b/i, "worker classification"],
  [/\boccupational safety\b|\bOSHA\b/i, "workplace safety"],
];

export type Relevance =
  | { include: true; publish: true; reason: string }
  | { include: true; publish: false; reason: string }
  | { include: false; publish: false; reason: string };

/**
 * Policy area is an official classification: those bills publish automatically.
 * A keyword match is our judgment, so it goes to editorial review unpublished.
 */
export function relevance(b: Pick<BillDetail, "policyArea" | "title">): Relevance {
  if (b.policyArea?.name === LABOR_POLICY_AREA) return { include: true, publish: true, reason: `Policy area: ${LABOR_POLICY_AREA}` };
  const hit = KEYWORDS.find(([re]) => re.test(b.title));
  if (hit) return { include: true, publish: false, reason: `Title keyword match (${hit[1]}); needs editorial review` };
  return { include: false, publish: false, reason: "not labor-related" };
}

// ------------------------------------------------------------------ normalize
export interface NormalizedBill {
  id: string; kind: "bill"; official_id: string; title: string; jurisdiction: "US";
  subjects: string[]; sponsor: string | null; introduced_on: string | null; enacted_on: null; effective_on: null;
  status: string; latest_action: { date: string; text: string } | null; official_text_url: string;
  citations: string[]; source_url: string; source_updated_at: string; source_hash: string;
  inclusion_reason: string; publish: boolean; raw: unknown;
}
export interface NormalizedVersion { label: string; version_date: string; url: string; source_type: string; is_current: boolean }

const dateOnly = (s: string | null | undefined) => (s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null);

export function billStatus(b: BillDetail, inSession: number): string {
  const law = b.laws?.[0];
  if (law) return `Became ${law.type} ${law.number}`;
  return b.congress < inSession ? `Not enacted in the ${ordinal(b.congress)} Congress` : "Pending in Congress (not enacted)";
}

export function normalizeBill(b: BillDetail, rel: Extract<Relevance, { include: true }>, now = new Date()): NormalizedBill {
  const k = billKey(b.congress, b.type, b.number);
  const latest = b.latestAction ? { date: dateOnly(b.latestAction.actionDate) ?? b.latestAction.actionDate, text: b.latestAction.text } : null;
  const core = {
    id: k.id, kind: "bill" as const, official_id: k.officialId, title: b.title.trim(), jurisdiction: "US" as const,
    subjects: b.policyArea?.name ? [b.policyArea.name] : [],
    sponsor: b.sponsors?.[0]?.fullName ?? null,
    introduced_on: dateOnly(b.introducedDate), enacted_on: null, effective_on: null,
    // Enactment date is not exposed reliably on the bill object; the law's own entry carries it.
    status: billStatus(b, currentCongress(now)), latest_action: latest,
    official_text_url: k.pageUrl,
    citations: (b.laws ?? []).map((l) => `${l.type} ${l.number}`),
  };
  return {
    ...core, source_url: `https://api.congress.gov/v3/${k.apiPath}`, source_updated_at: b.updateDate,
    source_hash: createHash("sha256").update(JSON.stringify(core)).digest("hex"),
    inclusion_reason: rel.reason, publish: rel.publish, raw: b,
  };
}

export function normalizeVersions(versions: TextVersion[]): NormalizedVersion[] {
  const pick = (v: TextVersion) => v.formats.find((f) => f.type === "Formatted Text") ?? v.formats.find((f) => f.type === "PDF") ?? v.formats[0];
  const rows = versions
    .map((v) => ({ v, f: pick(v), d: dateOnly(v.date) }))
    .filter((x): x is { v: TextVersion; f: NonNullable<ReturnType<typeof pick>>; d: string } => Boolean(x.f && x.d && /^https:\/\/www\.congress\.gov\//.test(x.f.url)))
    .map(({ v, f, d }) => ({ label: v.type, version_date: d, url: f.url, source_type: f.type, is_current: false }))
    .sort((a, b) => a.version_date.localeCompare(b.version_date));
  if (rows.length) rows[rows.length - 1].is_current = true;
  return rows;
}
