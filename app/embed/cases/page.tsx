import type { Metadata } from "next";
import { listCases, dataMode } from "@/lib/data/repository";
import { parseCaseQuery, toSearchParams } from "@/lib/data/query";
import { absUrl } from "@/lib/config/site";
import { brand } from "@/lib/config/brand";
import { fmtCount, fmtDate, fmtDateTime } from "@/lib/format";

export const metadata: Metadata = { title: "Embedded case list", robots: { index: false } };

/**
 * Public embeddable widget. Framing is allowed only on /embed/* (see
 * next.config.ts). Links open the full portal in a new tab.
 */
export default async function EmbedCases(props: PageProps<"/embed/cases">) {
  const q = parseCaseQuery(await props.searchParams);
  const page = await listCases({ ...q, pageSize: 10, page: 1 });
  const full = absUrl(`/cases?${toSearchParams({ ...q, page: 1 })}`);
  return (
    <div style={{ padding: "1rem", background: "#fff" }}>
      <div className="row spread">
        <strong style={{ fontFamily: "var(--font-head)", color: "var(--navy)" }}>{brand.productName}</strong>
        <small className="muted">Last verified {fmtDateTime(page.asOf)}</small>
      </div>
      {dataMode() === "demo" && <p className="badge demo" style={{ margin: ".5rem 0" }}>DEMO DATA — fictional</p>}
      <ul className="list-plain" aria-label="Recent cases">
        {page.rows.map((r) => (
          <li key={r.c.caseNumber}>
            <a href={absUrl(`/cases/${r.c.caseNumber}`)} target="_blank" rel="noopener">{r.c.employer.legalName ?? r.c.name}</a>
            <span className="cell-sub">{r.c.caseNumber} · {r.c.unions[0]?.local?.name ?? r.c.unions[0]?.parent?.name ?? "No union party"} · {fmtCount(r.totalProposed)} employees · filed {fmtDate(r.c.filingDate)}</span>
          </li>
        ))}
      </ul>
      <p style={{ marginTop: ".75rem" }}><a href={full} target="_blank" rel="noopener">Open the full portal →</a> <small className="muted">Data: {brand.brandName}</small></p>
    </div>
  );
}
