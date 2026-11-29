import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { recordDrilldown } from "@/lib/data/repository";
import { currentRecordYear } from "@/lib/records/methodology";
import { fmtDateTime, fmtPct } from "@/lib/format";

const KINDS = { local: "Union local", parent: "Parent union", attorney: "Employer-side attorney", firm: "Employer-side law firm" } as const;
type Kind = keyof typeof KINDS;

export const metadata: Metadata = { title: "Election record" };

export default async function RecordPage(props: PageProps<"/records/[kind]/[id]">) {
  const { kind, id } = await props.params;
  if (!(kind in KINDS)) notFound();
  const sp = await props.searchParams;
  const y = Number.parseInt(typeof sp.year === "string" ? sp.year : "", 10);
  const year = y >= 2000 && y <= 2100 ? y : currentRecordYear();
  const s = await recordDrilldown(kind as Kind, decodeURIComponent(id), year);
  if (!s) notFound();
  const years = Array.from({ length: 5 }, (_, i) => currentRecordYear() - i);

  return (
    <article className="stack">
      <header>
        <p className="muted">{KINDS[kind as Kind]} · {year} record</p>
        <h1>{s.subjectLabel}</h1>
        <nav className="row" aria-label="Select year">
          {years.map((yy) => <Link key={yy} className={`btn ${yy === year ? "" : "secondary"}`} aria-current={yy === year ? "page" : undefined} href={`/records/${kind}/${encodeURIComponent(s.subjectId)}?year=${yy}`}>{yy}</Link>)}
        </nav>
      </header>
      <section className="grid grid-4" aria-label="Record summary">
        <div className="card stat"><span className="n">{s.wins}</span><strong>{kind === "local" || kind === "parent" ? "Union wins" : "Employer wins"}</strong></div>
        <div className="card stat"><span className="n">{s.losses}</span><strong>{kind === "local" || kind === "parent" ? "Union losses" : "Employer losses"}</strong></div>
        <div className="card stat"><span className="n">{s.denominator}</span><strong>Denominator (wins + losses)</strong></div>
        <div className="card stat"><span className="n">{fmtPct(s.winPct)}</span><strong>Win rate</strong><span className="scope">{s.denominator === 0 ? "N/A: no certified outcomes" : "wins ÷ (wins + losses)"}</span></div>
      </section>
      <p className="notice"><strong>Basis:</strong> {s.basis}. {s.overlapNote} These are observed outcomes in cases where representation was verified. They are not performance ratings and not a complete career record. As of {fmtDateTime(new Date().toISOString())}.</p>
      <section className="card">
        <h2>Contributing certified outcomes</h2>
        {s.entries.length === 0 ? <p className="muted">Insufficient verified data for {year}.</p> : (
          <ul className="list-plain">{s.entries.map((e) => (
            <li key={e.electionKey}><Link href={`/cases/${e.caseNumber}?year=${year}`}>{e.caseNumber}</Link> — <strong>{e.outcome === "win" ? "Win" : "Loss"}</strong><span className="cell-sub">Election {e.electionKey} · certified {fmtDateTime(e.certificationDate)}</span></li>
          ))}</ul>
        )}
      </section>
      <section className="card">
        <h2>Excluded from wins/losses</h2>
        {Object.keys(s.excluded).length === 0 ? <p className="muted">None in {year}.</p> : (
          <ul>{Object.entries(s.excluded).map(([k, v]) => (
            <li key={k}><strong>{k.replaceAll("_", " ")}</strong>: {v!.map((cn, i) => <span key={cn + i}>{i > 0 && ", "}<Link href={`/cases/${cn}`}>{cn}</Link></span>)}</li>
          ))}</ul>
        )}
      </section>
    </article>
  );
}
