import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getCase } from "@/lib/data/repository";
import { parseCaseQuery, toSearchParams } from "@/lib/data/query";
import { CounselCell, CounselRecordCell, EmployeesCell, EmployerCell, FiledCell, LocationCell, UnionCell, UnionRecordCell } from "@/components/CaseCells";
import { Freshness, StatusBadge } from "@/components/common";
import { ShareTools } from "@/components/ShareTools";
import { BookmarkButton } from "@/components/MemberControls";
import { absUrl } from "@/lib/config/site";
import { CASE_TYPE_NAMES, fmtCount, fmtDate, fmtDateTime, STATUS_LABEL } from "@/lib/format";
import { BASIS_LABEL } from "@/lib/records/methodology";
import { StaffEmployerContacts } from "@/components/StaffEmployerContacts";

const CASE_RE = /^\d{2}-[A-Z]{2}-\d{4,7}$/;

export async function generateMetadata(props: PageProps<"/cases/[caseNumber]">): Promise<Metadata> {
  const { caseNumber } = await props.params;
  const d = CASE_RE.test(caseNumber) ? await getCase(caseNumber) : null;
  if (!d) return { title: "Case not found" };
  const c = d.row.c;
  const title = `${c.employer.legalName ?? c.name} — ${c.caseNumber}`;
  const description = `${CASE_TYPE_NAMES[c.caseType] ?? c.caseType} · ${STATUS_LABEL[c.status]} · filed ${fmtDate(c.filingDate)}${c.isDemo ? " · DEMO DATA (fictional)" : ""}`;
  return { title, description, alternates: { canonical: `/cases/${c.caseNumber}` }, openGraph: { title, description, url: `/cases/${c.caseNumber}` } };
}

export default async function CasePage(props: PageProps<"/cases/[caseNumber]">) {
  const { caseNumber } = await props.params;
  if (!CASE_RE.test(caseNumber)) notFound();
  const sp = await props.searchParams;
  const year = parseCaseQuery(sp).year ?? undefined;
  const d = await getCase(caseNumber, year);
  if (!d) notFound();
  const { row: r, results } = d;
  const c = r.c;
  // Rebuild the list URL from validated public criteria only.
  const fromRaw = typeof sp.from === "string" ? sp.from : "";
  const back = `/cases${fromRaw ? `?${toSearchParams(parseCaseQuery(Object.fromEntries(new URLSearchParams(fromRaw))))}` : ""}`;
  const title = `${c.employer.legalName ?? c.name} — ${c.caseNumber}`;

  return (
    <article className="stack">
      <nav className="breadcrumbs no-print" aria-label="Breadcrumb"><Link href={back}>← Back to case list</Link></nav>
      <header>
        <div className="row">{c.isDemo && <span className="badge demo">DEMO — fictional case</span>}<StatusBadge status={c.status} />{c.statusDetail && c.statusDetail.toLowerCase() !== c.status && <span className="badge">NLRB status: {c.statusDetail}</span>}<span className="badge">{CASE_TYPE_NAMES[c.caseType] ?? c.caseType}</span></div>
        <h1 style={{ marginTop: ".5rem" }}>{c.employer.legalName ?? c.name}</h1>
        <p className="muted">
          Case {c.caseNumber} ·{" "}
          {c.sourceUrl ? <a href={c.sourceUrl} rel="noopener">Official NLRB case page</a> : <span>No official source link{c.isDemo ? " (demo case)" : ""}</span>}
        </p>
        <div className="row"><ShareTools url={absUrl(`/cases/${c.caseNumber}`)} title={title} /><BookmarkButton itemType="case" itemId={c.caseNumber} /></div>
      </header>

      <section className="card" aria-labelledby="overview">
        <h2 id="overview">Overview — eight key identifiers</h2>
        <dl className="facts">
          <dt>Employer</dt><dd><EmployerCell r={r} from="" /></dd>
          <dt>Union</dt><dd><UnionCell r={r} /></dd>
          <dt>Number of employees</dt><dd><EmployeesCell r={r} /></dd>
          <dt>Location</dt><dd><LocationCell r={r} /></dd>
          <dt>Legal representative (employer)</dt><dd><CounselCell r={r} /></dd>
          <dt>Union&apos;s record ({d.year})</dt><dd><UnionRecordCell r={r} year={d.year} /></dd>
          <dt>Lawyer&apos;s record ({d.year})</dt><dd><CounselRecordCell r={r} year={d.year} /></dd>
          <dt>Date filed</dt><dd><FiledCell r={r} /></dd>
        </dl>
        <p className="muted" style={{ marginTop: "1rem" }}>Records: {BASIS_LABEL(d.year)}. Select a record to see contributing cases.</p>
      </section>

      <div className="grid grid-2">
        <section className="card" aria-labelledby="dates">
          <h2 id="dates">Dates &amp; freshness</h2>
          <dl className="facts">
            <dt>Filed</dt><dd>{fmtDate(c.filingDate)}</dd>
            <dt>Election</dt><dd>{c.electionDate ? fmtDate(c.electionDate) : "None scheduled or reported"}</dd>
            <dt>Closed</dt><dd>{c.closedDate ? fmtDate(c.closedDate) : c.status === "open" ? "Open" : "Not reported"}</dd>
            <dt>Latest activity</dt><dd>{fmtDate(c.latestActivity)}</dd>
            <dt>Source verified</dt><dd>{fmtDateTime(c.sourceVerifiedAt)}</dd>
            <dt>Portal refreshed</dt><dd>{fmtDateTime(c.portalRefreshedAt)}</dd>
          </dl>
        </section>
        <section className="card" aria-labelledby="summary">
          <h2 id="summary">Summary</h2>
          <p>{c.summary ?? "No summary yet."}</p>
          <p className="muted">Allegations in charges are allegations, not findings. Procedural steps, rulings and certified outcomes are labeled separately in the timeline.</p>
        </section>
      </div>

      <StaffEmployerContacts caseNumber={caseNumber} />

      <section className="card" aria-labelledby="units">
        <h2 id="units">Bargaining unit{c.units.length > 1 ? "s" : ""}</h2>
        {c.units.length === 0 ? <p className="muted">No bargaining unit — not applicable to this case type or not reported.</p> : (
          <ul className="list-plain">
            {c.units.map((u) => (
              <li key={u.id}>
                <span className="cell-sub">{u.id === "petition" ? "Petitioned unit (as filed)" : `Voting unit ${u.id}`}</span>
                <strong style={{ whiteSpace: "pre-line" }}>{u.description ?? "Description not reported"}</strong>
                <span className="cell-sub">{u.id === "petition" ? "Employees in petitioned unit" : "Proposed unit"}: {fmtCount(u.proposedCount)} ({u.countSource ?? "source not reported"}{u.countAsOf ? `, ${fmtDate(u.countAsOf)}` : ""}) · Eligible voters: {fmtCount(u.eligibleVoters)}</span>
              </li>
            ))}
          </ul>
        )}
        {c.chargeWorkersEmployed && (
          <p>Workers employed, as stated on the charge: <strong>{fmtCount(c.chargeWorkersEmployed.value)}</strong>
            <span className="cell-sub">{c.chargeWorkersEmployed.source}{c.chargeWorkersEmployed.asOf ? `, export of ${fmtDate(c.chargeWorkersEmployed.asOf)}` : ""}. This is the charging party&apos;s figure, not verified, and may cover one establishment. It is not a bargaining unit.</span>
          </p>
        )}
        <p className="muted">Company-wide headcount: {c.companyHeadcount ? `${fmtCount(c.companyHeadcount.value)} (${c.companyHeadcount.source})` : "not verified"}. This is separate from the unit size.</p>
      </section>

      <section className="card" aria-labelledby="participants">
        <h2 id="participants">Participants &amp; counsel</h2>
        <div className="grid grid-2">
          <div>
            <h3>Employer-side counsel (dated appearances)</h3>
            {d.employerCounselHistory.length === 0 ? <p className="muted">No verified employer-side counsel.</p> : (
              <ul className="list-plain">{d.employerCounselHistory.map((a, i) => (
                <li key={i}>{a.attorneyName ?? "Attorney not named"} — {a.firm?.name ?? "firm not reported"}
                  <span className="cell-sub">For employer · appeared {fmtDate(a.appearedOn)}{a.withdrewOn ? ` · withdrew ${fmtDate(a.withdrewOn)}` : " · current"} · {a.verified ? "verified" : "unverified"} · {a.source}</span></li>
              ))}</ul>
            )}
          </div>
          <div>
            <h3>Union-side counsel</h3>
            {d.unionCounsel.length === 0 ? <p className="muted">None reported.</p> : (
              <ul className="list-plain">{d.unionCounsel.map((a, i) => (
                <li key={i}>{a.attorneyName} — {a.firm?.name ?? "firm not reported"}<span className="cell-sub">For union · appeared {fmtDate(a.appearedOn)}</span></li>
              ))}</ul>
            )}
          </div>
        </div>
        <p className="muted">NLRB Board agents conduct elections and investigations; they do not represent any party.</p>
      </section>

      <section className="card" aria-labelledby="elections">
        <h2 id="elections">Election information &amp; outcome records</h2>
        {results.length === 0 ? <p className="muted">No election outcomes recorded for this case.</p> : (
          <ul className="list-plain">
            {results.map((e) => (
              <li key={e.resultId}>
                <strong>Unit {e.unitId}</strong> — {e.resultType.replaceAll("_", " ")}
                {e.resultType === "provisional_tally" && <span className="badge" style={{ marginLeft: ".4rem" }}>Provisional — not in certified totals</span>}
                {results.some((x) => x.supersedesResultId === e.resultId) && <span className="badge closed" style={{ marginLeft: ".4rem" }}>Superseded (kept for audit)</span>}
                <span className="cell-sub">Election {fmtDate(e.electionDate)} · Certified {e.certificationDate ? fmtDateTime(e.certificationDate) : "not certified"} · recorded {fmtDateTime(e.recordedAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card" aria-labelledby="docket">
        <h2 id="docket">Official docket activity</h2>
        {c.docket.length === 0 ? <p className="muted">No docket events recorded.</p> : (
          <ol className="timeline">
            {[...c.docket].sort((a, b) => a.date.localeCompare(b.date)).map((e, i) => (
              <li key={i} className={e.kind}>
                <strong>{fmtDate(e.date)}</strong> <span className="badge">{e.kind === "allegation" ? "Allegation" : e.kind[0].toUpperCase() + e.kind.slice(1)}</span>
                <div>{e.description}</div>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className="card" aria-labelledby="docs">
        <h2 id="docs">Public documents</h2>
        {c.documents.length === 0 ? <p className="muted">No public documents linked yet.</p> : (
          <ul>{c.documents.map((doc, i) => <li key={i}><a href={doc.url} rel="noopener">{doc.title}</a> ({fmtDate(doc.date)})</li>)}</ul>
        )}
      </section>

      <section className="card" aria-labelledby="related">
        <h2 id="related">Related developments (news &amp; social — not official docket)</h2>
        {d.related.length === 0 ? <p className="muted">No related items.</p> : (
          <ul className="list-plain">{d.related.map((a) => (
            <li key={a.id}><Link href={`/news/${a.id}`}>{a.title}</Link> <span className={`badge ${a.verification === "social_claim" ? "social" : a.verification === "analysis" ? "analysis" : ""}`}>{a.verification.replace("_", " ")}</span></li>
          ))}</ul>
        )}
      </section>

      <p className="no-print"><Freshness asOf={c.sourceVerifiedAt} /> · <Link href={`/report-correction?item=${encodeURIComponent(`case:${c.caseNumber}`)}`}>Report a correction</Link></p>
    </article>
  );
}
