/**
 * Official news connectors: NLRB RSS feeds and the Federal Register API.
 *
 * Verified 2026-12-01:
 *  - NLRB lists its feeds at https://www.nlrb.gov/resources/rss-feeds (RSS 2.0; each
 *    item has title, link, description, pubDate, guid; 10 most recent per feed).
 *  - Federal Register API v1 (https://www.federalregister.gov/api/v1/documents.json):
 *    results carry title, type, abstract, agencies[].slug, document_number,
 *    publication_date, html_url, pdf_url.
 *  - www.dol.gov answers automated requests with "Access Denied" (Akamai), so the DOL
 *    newsroom is not used; DOL rules arrive through the Federal Register.
 *
 * All retrieved text is untrusted: tags stripped, entities decoded, lengths capped.
 * Summaries are the agency's own text (US government works), shortened; nothing is
 * characterised beyond what the source says.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import type { ArticleCategory } from "@/lib/domain/types";

export class FeedDriftError extends Error {}

export interface NewsItem {
  id: string;
  sourceId: "nlrb-rss" | "federal-register";
  externalId: string;
  title: string;
  summary: string;
  category: ArticleCategory;
  eventDate: string | null;       // YYYY-MM-DD (publication date of the official document)
  sources: { label: string; url: string }[];
  relevance: string;
  caseNumbers: string[];
  raw: unknown;
}

const decode = (s: string) => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"')
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
  .replace(/&rsquo;|&lsquo;/g, "'").replace(/&rdquo;|&ldquo;/g, '"').replace(/&mdash;/g, "—").replace(/&ndash;/g, "–");
export const plain = (s: string) => decode(decode(s).replace(/<[^>]+>/g, " ")).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const cap = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1).replace(/\s+\S*$/, "")}…`);
const CASE_RE = /\b\d{2}-[A-Z]{2}-\d{4,7}\b/g;
export const caseNumbersIn = (...texts: string[]) => [...new Set(texts.join(" ").match(CASE_RE) ?? [])];
const idFor = (src: string, ext: string) => `${src === "nlrb-rss" ? "nlrb" : "fr"}-${createHash("sha256").update(`${src}|${ext}`).digest("hex").slice(0, 16)}`;
/** Calendar date in America/New_York (an item published 7 p.m. ET on Nov 20 is dated Nov 20, not Nov 21). */
const NY_DATE = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
export const isoDate = (d: Date) => NY_DATE.format(d);

/* ---------------- NLRB RSS ---------------- */

export interface NlrbFeed { key: string; url: string; label: string; category: ArticleCategory; relevance: string }
export const NLRB_FEEDS: NlrbFeed[] = [
  { key: "press", url: "https://www.nlrb.gov/rss/rssPressReleases.xml", label: "NLRB press release", category: "agency_announcement",
    relevance: "Official NLRB announcement." },
  { key: "announcements", url: "https://www.nlrb.gov/rss/rssAnnouncements.xml", label: "NLRB announcement", category: "agency_announcement",
    relevance: "Official NLRB announcement." },
  { key: "board", url: "https://www.nlrb.gov/rss/rssBoardDecisions.xml", label: "NLRB Board decision", category: "nlrb_decision",
    relevance: "A decision issued by the National Labor Relations Board. Read the decision for its holding; this listing does not summarise the outcome." },
  { key: "alj", url: "https://www.nlrb.gov/rss/rssJudgesDecisions.xml", label: "NLRB administrative law judge decision", category: "nlrb_decision",
    relevance: "An administrative law judge's decision. It can be appealed to the Board (exceptions) and is not Board precedent." },
  { key: "appellate", url: "https://www.nlrb.gov/rss/rssAppellateCourt.xml", label: "Appellate court decision (NLRB case)", category: "court_decision",
    relevance: "A federal court of appeals decision in an NLRB case. Read the opinion for its holding; this listing does not summarise the outcome." },
  { key: "gc", url: "https://www.nlrb.gov/rss/rssGCMemos.xml", label: "NLRB General Counsel memo", category: "guidance",
    relevance: "General Counsel memos set enforcement and case-handling priorities for the NLRB's regional offices. They are guidance, not law." },
];

const RssItem = z.object({ title: z.string().min(1), link: z.string().url(), guid: z.string().min(1), pubDate: z.string().min(1), description: z.string() });

export function parseNlrbRss(xml: string, feed: NlrbFeed): NewsItem[] {
  if (!/<rss[\s>]/.test(xml) || !/<channel>/.test(xml)) throw new FeedDriftError(`${feed.key}: not an RSS document`);
  const items = xml.match(/<item>[\s\S]*?<\/item>/g) ?? [];
  return items.map((it) => {
    const get = (k: string) => (new RegExp(`<${k}[^>]*>([\\s\\S]*?)</${k}>`).exec(it)?.[1] ?? "");
    const r = RssItem.safeParse({ title: plain(get("title")), link: plain(get("link")), guid: plain(get("guid")) || plain(get("link")), pubDate: plain(get("pubDate")), description: plain(get("description")) });
    if (!r.success) throw new FeedDriftError(`${feed.key}: item missing ${r.error.issues.map((i) => i.path.join(".")).join(", ")}`);
    const { title, link, guid, pubDate, description } = r.data;
    const url = new URL(link);
    if (!/(^|\.)nlrb\.gov$/.test(url.hostname) || url.protocol !== "https:") throw new FeedDriftError(`${feed.key}: unexpected link host ${url.hostname}`);
    const when = new Date(pubDate);
    if (Number.isNaN(when.getTime())) throw new FeedDriftError(`${feed.key}: bad pubDate ${pubDate}`);
    const cases = caseNumbersIn(title, description);
    // Decision feeds title items with the case number; describe them plainly from the source's own words.
    let t = title, summary = description;
    if (feed.key === "board" || feed.key === "alj" || feed.key === "appellate") {
      const party = description.replace(/^NLRB Case\s+\S+\s*-\s*/i, "").trim() || title;
      t = `${feed.label}: ${party}${cases[0] ? ` (${cases[0]})` : ""}`;
      summary = `${feed.label} issued ${when.toLocaleDateString("en-US", { timeZone: "America/New_York", month: "long", day: "numeric", year: "numeric" })} in ${cases[0] ? `case ${cases[0]}` : "an NLRB case"}${party ? ` (${party})` : ""}.`;
    } else if (feed.key === "gc") {
      t = `${title}: ${description}`;
      summary = `NLRB General Counsel memorandum ${title}, "${description}".`;
    }
    return {
      id: idFor("nlrb-rss", guid), sourceId: "nlrb-rss", externalId: guid, title: cap(t, 300), summary: cap(summary, 700),
      category: feed.category, eventDate: isoDate(when), sources: [{ label: feed.label, url: link }], relevance: feed.relevance,
      caseNumbers: cases, raw: { feed: feed.key, title, link, guid, pubDate, description: cap(description, 4000) },
    };
  });
}

/* ---------------- Federal Register ---------------- */

/**
 * Agencies whose rules and proposed rules matter for labor relations / HR. Only RULE and
 * PRORULE are fetched: other Federal Register documents from these agencies are mostly
 * administrative (e.g. NLRB Privacy Act system-of-records notices, meeting notices).
 */
export const FR_RULE_AGENCIES: Record<string, { category: ArticleCategory; name: string }> = {
  "wage-and-hour-division": { category: "wage_hour", name: "Wage and Hour Division (DOL)" },
  "labor-management-standards-office": { category: "consultant_reporting", name: "Office of Labor-Management Standards (DOL)" },
  "occupational-safety-and-health-administration": { category: "regulation", name: "OSHA (DOL)" },
  "equal-employment-opportunity-commission": { category: "regulation", name: "EEOC" },
};
export const FR_BASE = "https://www.federalregister.gov/api/v1/documents.json";

export function federalRegisterUrls(since: string): string[] {
  const p = new URLSearchParams();
  p.set("per_page", "100"); p.set("order", "newest"); p.set("conditions[publication_date][gte]", since);
  for (const f of ["title", "type", "abstract", "agencies", "document_number", "publication_date", "html_url", "pdf_url"]) p.append("fields[]", f);
  for (const a of ["national-labor-relations-board", ...Object.keys(FR_RULE_AGENCIES)]) p.append("conditions[agencies][]", a);
  p.append("conditions[type][]", "RULE"); p.append("conditions[type][]", "PRORULE");
  return [`${FR_BASE}?${p}`];
}

const FrResponse = z.object({
  count: z.number(),
  next_page_url: z.string().nullish(),
  results: z.array(z.object({
    title: z.string(), type: z.string(), abstract: z.string().nullish(), document_number: z.string(), publication_date: z.string(),
    html_url: z.string().url(), pdf_url: z.string().url().nullish(), agencies: z.array(z.object({ slug: z.string().nullish(), name: z.string().nullish() }).loose()),
  }).loose()).default([]),
}).loose();

const TYPE_LABEL: Record<string, string> = { Rule: "Final rule", "Proposed Rule": "Proposed rule", Notice: "Notice", "Presidential Document": "Presidential document" };

export function parseFederalRegister(json: unknown): { items: NewsItem[]; next: string | null } {
  const r = FrResponse.safeParse(json);
  if (!r.success) throw new FeedDriftError(`Federal Register response drift: ${r.error.issues.slice(0, 3).map((i) => i.path.join(".") + " " + i.message).join("; ")}`);
  const items = r.data.results.map((d): NewsItem => {
    const slugs = d.agencies.map((a) => a.slug ?? "");
    const isNlrb = slugs.includes("national-labor-relations-board");
    const agency = isNlrb ? { category: "regulation" as ArticleCategory, name: "NLRB" } : FR_RULE_AGENCIES[slugs.find((s) => s in FR_RULE_AGENCIES) ?? ""] ?? { category: "regulation" as ArticleCategory, name: "Federal agency" };
    const typeLabel = TYPE_LABEL[d.type] ?? d.type;
    const abstract = plain(d.abstract ?? "");
    const url = new URL(d.html_url);
    if (url.hostname !== "www.federalregister.gov") throw new FeedDriftError(`Federal Register: unexpected link host ${url.hostname}`);
    return {
      id: idFor("federal-register", d.document_number), sourceId: "federal-register", externalId: d.document_number,
      title: cap(`${typeLabel} (${agency.name}): ${plain(d.title)}`, 300),
      summary: cap(abstract || `${typeLabel} published in the Federal Register on ${d.publication_date}.`, 700),
      category: agency.category, eventDate: /^\d{4}-\d{2}-\d{2}$/.test(d.publication_date) ? d.publication_date : null,
      sources: [{ label: `Federal Register ${d.document_number}`, url: d.html_url }, ...(d.pdf_url ? [{ label: "Official PDF (GovInfo)", url: d.pdf_url }] : [])],
      relevance: d.type === "Proposed Rule" ? "A proposed rule is not in effect. It may change before any final rule." :
        d.type === "Rule" ? "A final rule. Check the document for its effective date and any compliance dates." : "Official notice published in the Federal Register.",
      caseNumbers: caseNumbersIn(d.title, abstract), raw: d,
    };
  });
  return { items, next: r.data.next_page_url ?? null };
}
