import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLegal } from "@/lib/data/repository";
import { LEGAL_KIND_LABEL } from "@/lib/labels";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { ShareTools } from "@/components/ShareTools";
import { absUrl } from "@/lib/config/site";

export async function generateMetadata(props: PageProps<"/legislation/[id]">): Promise<Metadata> {
  const l = await getLegal((await props.params).id);
  if (!l) return { title: "Not found" };
  const title = `${l.officialId}: ${l.title}`, description = `${LEGAL_KIND_LABEL[l.kind]} · ${l.status}`;
  return { title, description, openGraph: { title, description, url: `/legislation/${l.id}` } };
}

export default async function LegalItemPage(props: PageProps<"/legislation/[id]">) {
  const l = await getLegal((await props.params).id);
  if (!l) notFound();
  const title = `${l.officialId}: ${l.title}`;
  return (
    <article className="stack">
      <nav className="breadcrumbs"><Link href="/legislation">← Legislation</Link></nav>
      <div className="row">{l.isDemo && <span className="badge demo">DEMO — fictional entry</span>}<span className="badge">{LEGAL_KIND_LABEL[l.kind]}</span></div>
      <h1>{title}</h1>
      <ShareTools url={absUrl(`/legislation/${l.id}`)} title={title} />
      <section className="card">
        <dl className="facts">
          <dt>Official identifier</dt><dd>{l.officialId}</dd>
          <dt>Jurisdiction</dt><dd>{l.jurisdiction === "US" ? "Federal (US)" : l.jurisdiction}</dd>
          <dt>Subjects</dt><dd>{l.subjects.join(", ") || "—"}</dd>
          {l.kind === "bill" && <><dt>Sponsor</dt><dd>{l.sponsor ?? "Not reported"}</dd></>}
          <dt>Introduced</dt><dd>{l.introducedOn ? fmtDate(l.introducedOn) : "N/A"}</dd>
          <dt>Enacted</dt><dd>{l.enactedOn ? fmtDate(l.enactedOn) : l.kind === "bill" ? "Not enacted" : "N/A"}</dd>
          <dt>Effective</dt><dd>{l.effectiveOn ? fmtDate(l.effectiveOn) : "N/A"}</dd>
          <dt>Current status</dt><dd><strong>{l.status}</strong></dd>
          <dt>Latest action</dt><dd>{l.latestAction ? `${fmtDate(l.latestAction.date)}: ${l.latestAction.text}` : "None recorded"}</dd>
          <dt>Official text</dt><dd>{l.officialTextUrl ? <a href={l.officialTextUrl} rel="noopener">Official text</a> : "Not linked"}</dd>
          <dt>Affected audiences</dt><dd>{l.audiences.join(", ")}</dd>
          <dt>Verified</dt><dd>{l.verifiedAt ? fmtDateTime(l.verifiedAt) : "Not verified"}</dd>
        </dl>
      </section>
      <section className="card"><h2>Impact (educational summary)</h2><p>{l.impact ?? "Not yet written."}</p><p className="muted">Not legal advice.</p></section>
      <section className="card"><h2>Versions</h2>
        <ol>{l.versions.map((v, i) => <li key={i}>{v.label} — {fmtDate(v.date)} {v.current && <span className="badge open">Current</span>}</li>)}</ol>
      </section>
      <section className="card"><h2>Status history (amendments, injunctions, repeal, supersession)</h2>
        {l.statusEvents.length ? <ul>{l.statusEvents.map((e, i) => <li key={i}>{fmtDate(e.date)} — <strong>{e.type}</strong>: {e.note}</li>)}</ul> : <p className="muted">None recorded.</p>}
      </section>
      <section className="card"><h2>Related authorities</h2>
        {l.related.length ? <ul>{l.related.map((r) => <li key={r}><Link href={`/legislation/${r}`}>{r}</Link></li>)}</ul> : <p className="muted">None.</p>}
        <Link href={`/report-correction?item=${encodeURIComponent(`legal:${l.id}`)}`}>Report a correction</Link>
      </section>
    </article>
  );
}
