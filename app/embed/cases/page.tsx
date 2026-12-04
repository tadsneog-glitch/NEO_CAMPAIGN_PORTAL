import type { Metadata } from "next";
import { listCases, dataMode } from "@/lib/data/repository";
import { toSearchParams } from "@/lib/data/query";
import { absUrl } from "@/lib/config/site";
import { brand } from "@/lib/config/brand";
import { fmtCount, fmtDate, fmtDateTime } from "@/lib/format";
import { StatusBadge } from "@/components/common";
import { EmbedHeight } from "@/components/EmbedHeight";
import { parseWidgetOptions, widgetScope } from "@/lib/embed/widget";

export const metadata: Metadata = { title: "Embedded case list", robots: { index: false, follow: false } };

/**
 * Public embeddable widget (see docs/EMBED.md). Framing is allowed only on /embed/*
 * (next.config.ts, EMBED_ALLOWED_ORIGINS). Public case fields only: no staff
 * contacts, no account data. Links open the full portal in a new tab.
 */
export default async function EmbedCases(props: PageProps<"/embed/cases">) {
  const raw = await props.searchParams;
  const o = parseWidgetOptions(raw);
  const wid = typeof raw.wid === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(raw.wid) ? raw.wid : null;
  const page = await listCases(o.query);
  const full = absUrl(`/cases${(() => { const s = toSearchParams({ ...o.query, page: 1, pageSize: 25 }).toString(); return s ? `?${s}` : ""; })()}`);
  const compact = o.view === "compact";
  return (
    <div className="embed-widget">
      <header className="embed-head">
        <a href={absUrl("/")} target="_blank" rel="noopener" className="embed-brand">{brand.productName}</a>
        <span className="cell-sub">{widgetScope(o.query)} · {page.total.toLocaleString("en-US")} case{page.total === 1 ? "" : "s"}</span>
      </header>
      {dataMode() === "demo" && <p className="badge demo" style={{ margin: ".5rem 0" }}>DEMO DATA — fictional</p>}
      {page.rows.length === 0 ? <p className="muted">No cases match this view right now.</p> : (
        <ul className={`list-plain embed-list${compact ? " compact" : ""}`} aria-label="NLRB cases">
          {page.rows.map((r) => {
            const loc = r.c.locations[0];
            const where = loc ? [loc.city, loc.state].filter(Boolean).join(", ") : null;
            const union = r.c.unions[0]?.local?.name ?? r.c.unions[0]?.parent?.name ?? null;
            return (
              <li key={r.c.caseNumber}>
                <a href={absUrl(`/cases/${r.c.caseNumber}`)} target="_blank" rel="noopener"><strong>{r.c.employer.legalName ?? r.c.name}</strong></a>
                {compact ? (
                  <span className="cell-sub">{[where, `filed ${fmtDate(r.c.filingDate)}`].filter(Boolean).join(" · ")}</span>
                ) : (
                  <span className="cell-sub">
                    <StatusBadge status={r.c.status} /> {r.c.caseNumber}
                    {union ? ` · ${union}` : ""}
                    {r.c.category !== "ulp" && r.totalProposed !== null ? ` · ${fmtCount(r.totalProposed)} in proposed unit` : ""}
                    {where ? ` · ${where}` : ""} · filed {fmtDate(r.c.filingDate)}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <footer className="embed-foot">
        <a className="btn" href={full} target="_blank" rel="noopener">Open the full portal</a>
        <small className="muted">Source: NLRB public case data · last verified {page.asOf ? fmtDateTime(page.asOf) : "not yet"} · scheduled updates · {brand.brandName}</small>
      </footer>
      <EmbedHeight id={wid} />
    </div>
  );
}
