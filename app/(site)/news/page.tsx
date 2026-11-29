import type { Metadata } from "next";
import Link from "next/link";
import { listArticles } from "@/lib/data/repository";
import { fmtDate } from "@/lib/format";
import { NEWS_CATEGORIES as CATEGORIES, VERIFICATION_LABEL } from "@/lib/labels";

export const metadata: Metadata = { title: "Labor Law & Current Events" };

export default async function NewsPage(props: PageProps<"/news">) {
  const sp = await props.searchParams;
  const q = typeof sp.q === "string" ? sp.q.slice(0, 120) : "";
  const cat = typeof sp.category === "string" && sp.category in CATEGORIES ? sp.category : undefined;
  const items = await listArticles(q, cat);
  return (
    <div className="stack">
      <h1>Labor Law &amp; Current Events</h1>
      <p className="muted">Short original summaries with links to sources. Analysis and social claims are labeled, and social posts are never treated as proof.</p>
      <form className="card filters" action="/news" role="search">
        <div><label htmlFor="nq">Search</label><input id="nq" type="search" name="q" defaultValue={q} /></div>
        <div><label htmlFor="nc">Category</label><select id="nc" name="category" defaultValue={cat ?? ""}><option value="">All</option>{Object.entries(CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
        <div className="row"><button className="btn" type="submit">Search</button><Link className="btn secondary" href="/news">Reset</Link></div>
      </form>
      {items.length === 0 ? <div className="card" role="status"><p>No items match.</p></div> : (
        <div className="grid grid-2">
          {items.map((a) => (
            <article key={a.id} className="card">
              <div className="row">{a.isDemo && <span className="badge demo">DEMO</span>}<span className={`badge ${a.verification === "social_claim" ? "social" : a.verification === "analysis" ? "analysis" : ""}`}>{VERIFICATION_LABEL[a.verification]}</span><span className="badge">{CATEGORIES[a.category]}</span></div>
              <h2 style={{ marginTop: ".5rem" }}><Link href={`/news/${a.id}`}>{a.title}</Link></h2>
              <p>{a.summary}</p>
              <small className="muted">{a.jurisdiction} · Event {fmtDate(a.eventDate)} · Published {fmtDate(a.publishedAt)}</small>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
