import type { Metadata } from "next";
import Link from "next/link";
import { listLegal } from "@/lib/data/repository";
import { STATE_COVERAGE } from "@/lib/data/sources";
import { LEGAL_KIND_LABEL } from "@/lib/labels";
import { fmtDate } from "@/lib/format";

export const metadata: Metadata = { title: "Legislation & Legal Reference" };

export default async function LegislationPage(props: PageProps<"/legislation">) {
  const sp = await props.searchParams;
  const q = typeof sp.q === "string" ? sp.q.slice(0, 120) : "";
  const kind = typeof sp.kind === "string" && sp.kind in LEGAL_KIND_LABEL ? sp.kind : undefined;
  const j = typeof sp.j === "string" && /^(US|[A-Z]{2})$/.test(sp.j) ? sp.j : undefined;
  const items = await listLegal(q, kind, j);
  const covered = STATE_COVERAGE.filter((s) => s.status !== "not_covered");

  return (
    <div className="stack">
      <h1>Legislation &amp; Legal Reference Center</h1>
      <p className="notice">Bills, enacted laws, regulations, agency guidance and court/Board decisions are kept separate. A proposed bill is not law, and a regulation is not legislation. Summaries are educational information, not legal advice.</p>
      <form className="card filters" action="/legislation" role="search">
        <div><label htmlFor="lq">Search</label><input id="lq" type="search" name="q" defaultValue={q} /></div>
        <div><label htmlFor="lk">Type</label><select id="lk" name="kind" defaultValue={kind ?? ""}><option value="">All types</option>{Object.entries(LEGAL_KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
        <div><label htmlFor="lj">Jurisdiction</label><select id="lj" name="j" defaultValue={j ?? ""}><option value="">All</option><option value="US">Federal</option>{STATE_COVERAGE.map((s) => <option key={s.state} value={s.state}>{s.state}</option>)}</select></div>
        <div className="row"><button className="btn" type="submit">Search</button><Link className="btn secondary" href="/legislation">Reset</Link></div>
      </form>
      {items.length === 0 ? <div className="card" role="status"><p>No entries match.</p></div> : (
        <div className="grid grid-2">
          {items.map((l) => (
            <article key={l.id} className="card">
              <div className="row">{l.isDemo && <span className="badge demo">DEMO</span>}<span className="badge">{LEGAL_KIND_LABEL[l.kind]}</span><span className="badge">{l.jurisdiction === "US" ? "Federal" : l.jurisdiction}</span></div>
              <h2 style={{ marginTop: ".5rem" }}><Link href={`/legislation/${l.id}`}>{l.officialId}: {l.title}</Link></h2>
              <p><strong>Status:</strong> {l.status}</p>
              {l.latestAction && <small className="muted">Latest action {fmtDate(l.latestAction.date)}: {l.latestAction.text}</small>}
            </article>
          ))}
        </div>
      )}
      <section className="card" aria-labelledby="cov">
        <h2 id="cov">Coverage matrix</h2>
        <p>The <strong>federal catalog</strong> is under construction: no entries are verified yet. <strong>State coverage is partial and is not nationwide.</strong>{" "}
          Prioritized: {covered.map((s) => s.state).join(", ")} (planned). Other states ({STATE_COVERAGE.length - covered.length}): not yet covered.</p>
        <p className="muted">Foundational federal topics will be researched and verified against official sources before any entry is published: the NLRA and its amendments, LMRA (Taft-Hartley), LMRDA and consultant reporting, the FLSA, related employment statutes, state labor rules, right-to-work provisions, campaign communication, and worker classification. No legal status is entered from assumption.</p>
      </section>
    </div>
  );
}
