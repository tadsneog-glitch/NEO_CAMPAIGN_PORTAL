import type { Metadata } from "next";
import Link from "next/link";
import { requireStaff } from "@/lib/auth/session";
import { db } from "@/lib/db/client";
import { loadFirmReview, type FirmStat } from "@/ingestion/jobs/firms";
import { mergeFirmsAction, rejectFirmPair } from "../actions";

export const metadata: Metadata = { title: "Law firms", robots: { index: false } };

const REASON: Record<string, string> = {
  prefix: "One name is a shortened form of the other",
  typo: "Names differ by one or two characters",
  shared_attorney: "The same attorney is listed under both",
};

export default async function FirmsPage(props: PageProps<"/admin/firms">) {
  await requireStaff();
  const sp = await props.searchParams;
  const { items, open, stats: S, firms, recent } = await loadFirmReview(db());

  const Side = ({ s, fallback }: { s?: FirmStat; fallback: string }) => (
    <div>
      <strong>{s?.name ?? fallback}</strong>
      <span className="cell-sub">{s ? `${s.appearances} appearance${s.appearances === 1 ? "" : "s"} on ${s.cases} case${s.cases === 1 ? "" : "s"}` : ""}</span>
      {s && s.attorneys.length > 0 && <span className="cell-sub">Attorneys: {s.attorneys.slice(0, 6).join("; ")}{s.attorneys.length > 6 ? ` +${s.attorneys.length - 6} more` : ""}</span>}
      {s && s.cities.length > 0 && <span className="cell-sub">Offices: {s.cities.slice(0, 4).join("; ")}</span>}
    </div>
  );

  return (
    <div className="stack">
      <nav className="breadcrumbs"><Link href="/admin">← Admin</Link></nav>
      <h1>Law firms: possible duplicates</h1>
      <p>NLRB lists the same firm under different spellings. Merging moves every appearance (and each attorney&apos;s record) to the name you keep, and future case-page checks use it automatically. Nothing is deleted; every merge is logged.</p>
      {sp.merged && <p className="notice" role="status">Merged. Records are being recalculated in the background.</p>}
      {sp.rejected && <p className="notice" role="status">Marked as different firms. This pair won&apos;t be suggested again.</p>}
      {sp.error && <p className="notice warn" role="alert">{String(sp.error)}</p>}
      <p className="muted">{open.toLocaleString()} suggestion{open === 1 ? "" : "s"} to review{open > items.length ? ` (showing ${items.length})` : ""}.</p>

      {items.length === 0 ? <p className="card">No suggested duplicates right now.</p> : items.map((it) => (
        <article key={it.id} className="card stack">
          <p className="muted">{it.reason.split(",").map((r) => REASON[r] ?? r).join(" · ")}</p>
          <form action={mergeFirmsAction} className="stack">
            <input type="hidden" name="review_id" value={it.id} />
            <fieldset className="grid grid-2">
              <legend>Same firm? Choose the name to keep.</legend>
              {[it.payload.a, it.payload.b].map((f, k) => (
                <label key={f.id} className="check" style={{ alignItems: "flex-start" }}>
                  <input type="radio" name="keep" value={f.id} required defaultChecked={k === 0 && (S.get(f.id)?.appearances ?? 0) >= (S.get((k === 0 ? it.payload.b : it.payload.a).id)?.appearances ?? 0)} />
                  <Side s={S.get(f.id)} fallback={f.name} />
                </label>
              ))}
            </fieldset>
            <input type="hidden" name="pair_a" value={it.payload.a.id} />
            <input type="hidden" name="pair_b" value={it.payload.b.id} />
            <div className="row">
              <button className="btn" type="submit">Merge</button>
            </div>
          </form>
          <form action={rejectFirmPair}>
            <input type="hidden" name="review_id" value={it.id} />
            <button className="btn secondary" type="submit">Different firms</button>
          </form>
        </article>
      ))}

      <section className="card stack" aria-labelledby="manual">
        <h2 id="manual">Merge two firms manually</h2>
        <form action={mergeFirmsAction} className="stack">
          <datalist id="firm-list">{firms.map((f) => <option key={f.id} value={f.id}>{`${f.name} (${f.n})`}</option>)}</datalist>
          <div><label htmlFor="keep-id">Firm to keep</label><input id="keep-id" name="keep" list="firm-list" required placeholder="Start typing a firm name" /></div>
          <div><label htmlFor="merge-id">Firm to merge into it</label><input id="merge-id" name="merge" list="firm-list" required placeholder="Start typing a firm name" /></div>
          <div><button className="btn secondary" type="submit">Merge</button></div>
        </form>
        <p className="muted">{firms.length.toLocaleString()} firms on file.</p>
      </section>

      {recent.length > 0 && (
        <section className="card" aria-labelledby="recent">
          <h2 id="recent">Recent merges</h2>
          <ul>{recent.map((r, i) => <li key={i}>“{r.detail.merged.name}” → “{r.detail.kept.name}” ({r.detail.moved} appearance{r.detail.moved === 1 ? "" : "s"} moved) · {r.at.toISOString().slice(0, 10)}</li>)}</ul>
        </section>
      )}
    </div>
  );
}
