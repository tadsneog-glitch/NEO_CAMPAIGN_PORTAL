/** What each preview card says. Pure functions over public page data (tested). */
import type { Article, LegalItem, NlrbCase } from "@/lib/domain/types";
import { CASE_TYPE_NAMES, fmtCount, fmtDate, STATUS_LABEL } from "@/lib/format";
import { LEGAL_KIND_LABEL, NEWS_CATEGORIES, VERIFICATION_LABEL } from "@/lib/labels";
import type { CardContent } from "@/lib/og/card";

export function caseCard(c: NlrbCase, proposedCount: number | null): CardContent {
  const loc = c.locations[0];
  const where = loc ? [loc.city, loc.state].filter(Boolean).join(", ") : null;
  const unions = c.unions.map((u) => u.local?.name ?? u.parent?.name).filter(Boolean) as string[];
  const unionLine = unions.length ? `Union: ${unions[0]}${unions.length > 1 ? ` + ${unions.length - 1} more` : ""}` : null;
  const counsel = c.representatives.filter((r) => r.partyRole === "employer" && r.verified && r.withdrewOn === null);
  const firm = counsel.find((r) => r.firm)?.firm?.name ?? null;
  // Counsel listed under the employer's own name is in-house, not an outside firm.
  const norm = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const emp = norm(c.employer.legalName ?? c.name).slice(0, 14);
  const inHouse = !!firm && emp.length >= 4 && (norm(firm).includes(emp) || emp.includes(norm(firm).slice(0, 14)));
  const facts = [
    c.category === "representation" && proposedCount !== null ? `${fmtCount(proposedCount)} employees in proposed unit` : null,
    where, c.region ? `NLRB Region ${c.region.number}` : null,
  ].filter(Boolean).join(" · ");
  return {
    eyebrow: `${CASE_TYPE_NAMES[c.caseType] ?? c.caseType} · ${c.caseNumber}`,
    title: c.employer.legalName ?? c.name,
    chip: { text: c.isDemo ? "Demo data" : STATUS_LABEL[c.status], priority: c.isDemo },
    lines: [unionLine, facts || null, firm ? (inHouse ? "Employer counsel: in-house" : `Employer counsel: ${firm}`) : null, c.electionDate ? `Election ${fmtDate(c.electionDate)}` : null].filter(Boolean) as string[],
    footer: `Filed ${fmtDate(c.filingDate)} · ${c.category === "ulp" ? "allegations are not findings" : "public NLRB case data"}`,
  };
}

export function articleCard(a: Article): CardContent {
  return {
    eyebrow: `${NEWS_CATEGORIES[a.category] ?? "Labor law"} · ${a.jurisdiction}`,
    title: a.title,
    chip: { text: a.isDemo ? "Demo" : VERIFICATION_LABEL[a.verification] ?? a.verification, priority: a.isDemo || a.verification === "social_claim" },
    lines: [a.eventDate ? `Event date ${fmtDate(a.eventDate)}` : null, a.sources[0] ? `Source: ${a.sources[0].label}` : null].filter(Boolean) as string[],
    footer: "Labor Law & Current Events · NEO Campaign Portal",
  };
}

export function legalCard(l: LegalItem): CardContent {
  const dates = [l.introducedOn ? `Introduced ${fmtDate(l.introducedOn)}` : null, l.enactedOn ? `Enacted ${fmtDate(l.enactedOn)}` : null, l.effectiveOn ? `Effective ${fmtDate(l.effectiveOn)}` : null].filter(Boolean).join(" · ");
  return {
    eyebrow: `${LEGAL_KIND_LABEL[l.kind] ?? l.kind} · ${l.officialId}`,
    title: l.title,
    chip: l.isDemo ? { text: "Demo", priority: true } : null,
    lines: [`Status: ${l.status}`, l.latestAction ? `Latest action ${fmtDate(l.latestAction.date)}: ${l.latestAction.text}` : null, dates || null, l.sponsor ? `Sponsor: ${l.sponsor}` : null].filter(Boolean) as string[],
    footer: "Legislation · information, not legal advice",
  };
}
