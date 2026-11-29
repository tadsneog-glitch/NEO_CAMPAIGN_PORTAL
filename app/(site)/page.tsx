import Link from "next/link";
import { dashboardStats, listArticles, listLegal } from "@/lib/data/repository";
import { Freshness, StatusBadge } from "@/components/common";
import { fmtDate } from "@/lib/format";
import { brand } from "@/lib/config/brand";

/** Re-render at most every 5 minutes so counts track the dataset. */
// Rendered per request when a database is configured (see lib/data/repository.ts live()).

export default async function Dashboard() {
  const [s, news, legal] = await Promise.all([dashboardStats(), listArticles(), listLegal()]);
  const scope = "Scope: cases in the portal dataset, all NLRB regions";
  return (
    <div className="stack">
      <section aria-labelledby="hero">
        <h1 id="hero">{brand.productName}</h1>
        <p className="muted">Public NLRB campaign intelligence for employers, labor counsel, HR professionals and executives. No account required.</p>
        <form action="/cases" role="search" className="search-hero">
          <label htmlFor="q" className="sr-only">Search cases by employer, union, counsel, city or case number</label>
          <input id="q" name="q" type="search" placeholder="Search employer, union, counsel, city or case number" />
          <input type="hidden" name="status" value="all" />
          <input type="hidden" name="type" value="ALL" />
          <button className="btn" type="submit">Search</button>
        </form>
        <p><Freshness asOf={s.asOf} /></p>
      </section>

      <section aria-label="Case counts" className="grid grid-4">
        <Stat n={s.openRc} label="Open RC cases" scope={scope} href="/cases" />
        <Stat n={s.openRepresentation} label="Open representation cases (all R types)" scope={scope} href="/cases?type=R_ALL" />
        <Stat n={s.openUlp} label="Open unfair labor practice cases" scope={scope} href="/cases?type=ULP" />
        <Stat n={s.statusUnknown} label="Cases with status unknown" scope="Source did not report status" href="/cases?type=ALL&status=unknown" />
      </section>

      <div className="grid grid-3">
        <section className="card" aria-labelledby="new">
          <h2 id="new">New filings (last 30 days)</h2>
          <CaseList items={s.newFilings30d} date={(c) => `Filed ${fmtDate(c.filingDate)}`} empty="No new filings in the last 30 days." />
        </section>
        <section className="card" aria-labelledby="upcoming">
          <h2 id="upcoming">Upcoming elections</h2>
          <CaseList items={s.upcomingElections} date={(c) => `Election ${fmtDate(c.electionDate)}`} empty="No scheduled elections in the dataset." />
        </section>
        <section className="card" aria-labelledby="changes">
          <h2 id="changes">Latest case activity</h2>
          <CaseList items={s.latestChanges} date={(c) => `Activity ${fmtDate(c.latestActivity)}`} empty="No recent activity." />
        </section>
      </div>

      <div className="grid grid-2">
        <section className="card" aria-labelledby="events">
          <div className="row spread"><h2 id="events">Labor law &amp; current events</h2><Link href="/news">All items</Link></div>
          <ul className="list-plain">
            {news.slice(0, 3).map((a) => (
              <li key={a.id}><Link href={`/news/${a.id}`}>{a.title}</Link><span className="cell-sub">{fmtDate(a.publishedAt)} · {a.verification.replace("_", " ")}</span></li>
            ))}
          </ul>
        </section>
        <section className="card" aria-labelledby="leg">
          <div className="row spread"><h2 id="leg">Legislation highlights</h2><Link href="/legislation">Reference center</Link></div>
          <ul className="list-plain">
            {legal.slice(0, 3).map((l) => (
              <li key={l.id}><Link href={`/legislation/${l.id}`}>{l.officialId}: {l.title}</Link><span className="cell-sub">{l.jurisdiction} · {l.status}</span></li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}

function Stat({ n, label, scope, href }: { n: number; label: string; scope: string; href: string }) {
  return (
    <Link href={href} className="card stat" style={{ textDecoration: "none", color: "inherit" }}>
      <span className="n">{n.toLocaleString("en-US")}</span>
      <strong>{label}</strong>
      <span className="scope">{scope}</span>
    </Link>
  );
}

function CaseList<T extends { caseNumber: string; name: string; status: "open" | "closed" | "unknown" }>({ items, date, empty }: { items: T[]; date: (c: T) => string; empty: string }) {
  if (!items.length) return <p className="muted">{empty}</p>;
  return (
    <ul className="list-plain">
      {items.slice(0, 5).map((c) => (
        <li key={c.caseNumber}>
          <Link href={`/cases/${c.caseNumber}`}>{c.name}</Link> <StatusBadge status={c.status} />
          <span className="cell-sub">{c.caseNumber} · {date(c)}</span>
        </li>
      ))}
    </ul>
  );
}
