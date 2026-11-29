import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getArticle } from "@/lib/data/repository";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { ShareTools } from "@/components/ShareTools";
import { absUrl } from "@/lib/config/site";
import { VERIFICATION_LABEL } from "@/lib/labels";

export async function generateMetadata(props: PageProps<"/news/[id]">): Promise<Metadata> {
  const a = await getArticle((await props.params).id);
  return a ? { title: a.title, description: a.summary, openGraph: { title: a.title, description: a.summary, url: `/news/${a.id}` } } : { title: "Not found" };
}

export default async function ArticlePage(props: PageProps<"/news/[id]">) {
  const a = await getArticle((await props.params).id);
  if (!a) notFound();
  return (
    <article className="stack">
      <nav className="breadcrumbs"><Link href="/news">← Labor Law &amp; Current Events</Link></nav>
      <div className="row">{a.isDemo && <span className="badge demo">DEMO — fictional item</span>}<span className="badge">{VERIFICATION_LABEL[a.verification]}</span></div>
      <h1>{a.title}</h1>
      <ShareTools url={absUrl(`/news/${a.id}`)} title={a.title} />
      <section className="card">
        <p>{a.summary}</p>
        {a.verification === "social_claim" && <p className="notice warn">This is an unverified social claim. It is a lead to check, not a fact, and it does not change any official case record.</p>}
        {a.verification === "analysis" && <p className="notice">This is attributed analysis or interpretation, not a verified statement of law.</p>}
        <dl className="facts">
          <dt>Jurisdiction</dt><dd>{a.jurisdiction}</dd>
          <dt>Event date</dt><dd>{fmtDate(a.eventDate)}</dd>
          <dt>Published</dt><dd>{fmtDate(a.publishedAt)}</dd>
          <dt>Verified</dt><dd>{a.verifiedAt ? fmtDateTime(a.verifiedAt) : "Not verified"}</dd>
          <dt>Relevance</dt><dd>{a.relevance}</dd>
          <dt>Sources</dt><dd>{a.sources.map((s, i) => <span key={i}>{s.url.startsWith("http") ? <a href={s.url} rel="noopener nofollow">{s.label}</a> : s.label}<br /></span>)}</dd>
          <dt>Related cases</dt><dd>{a.relatedCaseNumbers.length ? a.relatedCaseNumbers.map((n) => <span key={n}><Link href={`/cases/${n}`}>{n}</Link> </span>) : "None"}</dd>
        </dl>
      </section>
      <section className="card"><h2>Correction history</h2>
        {a.corrections.length ? <ul>{a.corrections.map((c, i) => <li key={i}>{fmtDate(c.date)}: {c.note}</li>)}</ul> : <p className="muted">No corrections.</p>}
        <Link href={`/report-correction?item=${encodeURIComponent(`news:${a.id}`)}`}>Report a correction</Link>
      </section>
    </article>
  );
}
