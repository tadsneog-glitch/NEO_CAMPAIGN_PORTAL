/**
 * Embeddable public case widget: options, URLs and copy-paste snippets.
 * Only public filter criteria ever go into a widget URL (no account data).
 */
import { CASE_TYPE_GROUPS, parseCaseQuery, toSearchParams, type CaseQuery } from "@/lib/data/query";

export type WidgetView = "list" | "compact";
export interface WidgetOptions { query: CaseQuery; limit: number; view: WidgetView }

export const LIMITS = [3, 5, 10, 15, 25] as const;
type Raw = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export function parseWidgetOptions(raw: Raw): WidgetOptions {
  const query = parseCaseQuery(raw);
  const n = Number.parseInt(one(raw.limit) ?? "", 10);
  const limit = (LIMITS as readonly number[]).includes(n) ? n : 10;
  const view: WidgetView = one(raw.view) === "compact" ? "compact" : "list";
  return { query: { ...query, page: 1, pageSize: limit }, limit, view };
}

/** Query string for /embed/cases with only the options that differ from the defaults. */
export function widgetSearch(o: WidgetOptions): string {
  const p = toSearchParams({ ...o.query, page: 1, pageSize: 25 }); // pageSize is carried as "limit"
  if (o.limit !== 10) p.set("limit", String(o.limit));
  if (o.view !== "list") p.set("view", o.view);
  const s = p.toString();
  return s ? `?${s}` : "";
}

/** Human-readable scope, e.g. "Open · RC — Union petitions for certification · Ohio (OH)". */
export function widgetScope(q: CaseQuery): string {
  const status = q.status === "all" ? "All statuses" : q.status === "unknown" ? "Status unknown" : q.status === "open" ? "Open" : "Closed";
  return [status, CASE_TYPE_GROUPS[q.group].label, q.state ? `State: ${q.state}` : "All states", q.q ? `matching “${q.q}”` : null].filter(Boolean).join(" · ");
}

/** Height of the plain iframe so the default list fits without an inner scrollbar in most layouts. */
export const iframeHeight = (o: WidgetOptions) => Math.min(2000, 190 + o.limit * (o.view === "compact" ? 50 : 72));

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

export function widgetSnippets(baseUrl: string, o: WidgetOptions) {
  const base = baseUrl.replace(/\/$/, "");
  const src = `${base}/embed/cases${widgetSearch(o)}`;
  const iframe = `<iframe src="${esc(src)}"
  title="NEO Campaign Portal: NLRB cases"
  style="width:100%;max-width:100%;height:${iframeHeight(o)}px;border:0;border-radius:8px"
  loading="lazy" referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
  const attrs: string[] = [];
  const q = o.query;
  if (q.group !== "RC") attrs.push(`data-type="${q.group}"`);
  if (q.status !== "open") attrs.push(`data-status="${q.status}"`);
  if (q.state) attrs.push(`data-state="${q.state}"`);
  if (q.q) attrs.push(`data-q="${esc(q.q)}"`);
  if (o.limit !== 10) attrs.push(`data-limit="${o.limit}"`);
  if (o.view !== "list") attrs.push(`data-view="${o.view}"`);
  const script = `<div data-neo-portal-widget${attrs.length ? " " + attrs.join(" ") : ""}></div>
<script src="${esc(base)}/embed.js" async></script>`;
  return { src, iframe, script };
}
