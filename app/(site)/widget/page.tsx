import type { Metadata } from "next";
import Link from "next/link";
import { CASE_TYPE_GROUPS } from "@/lib/data/query";
import { SITE_URL } from "@/lib/config/site";
import { CopyCode } from "@/components/CopyCode";
import { iframeHeight, LIMITS, parseWidgetOptions, widgetScope, widgetSearch, widgetSnippets } from "@/lib/embed/widget";

export const metadata: Metadata = { title: "Add the case widget to a website", description: "Embed a live, public list of NLRB cases from the NEO Campaign Portal on your website." };

const US_STATES = ["AL","AK","AZ","AR","CA","CO","CT","DE","DC","FL","GA","HI","ID","IL","IN","IA","KS","KY","LA","ME","MD","MA","MI","MN","MS","MO","MT","NE","NV","NH","NJ","NM","NY","NC","ND","OH","OK","OR","PA","PR","RI","SC","SD","TN","TX","UT","VT","VA","WA","WV","WI","WY"];

export default async function WidgetPage(props: PageProps<"/widget">) {
  const o = parseWidgetOptions(await props.searchParams);
  const s = widgetSnippets(SITE_URL, o);
  const q = o.query;
  return (
    <div className="stack">
      <div>
        <h1>Add the case widget to a website</h1>
        <p className="muted">A live list of public NLRB cases from this portal, for any website, including one built with Hostinger. Each case opens the full portal in a new tab. It shows only public case information and updates on the portal&apos;s schedule.</p>
      </div>

      <form className="card filters" action="/widget" aria-label="Widget options">
        <div><label htmlFor="w-type">Case type</label>
          <select id="w-type" name="type" defaultValue={q.group}>
            {Object.entries(CASE_TYPE_GROUPS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select></div>
        <div><label htmlFor="w-status">Status</label>
          <select id="w-status" name="status" defaultValue={q.status}>
            <option value="open">Open</option><option value="closed">Closed</option><option value="all">All</option>
          </select></div>
        <div><label htmlFor="w-state">State</label>
          <select id="w-state" name="state" defaultValue={q.state ?? ""}>
            <option value="">All states</option>
            {US_STATES.map((x) => <option key={x} value={x}>{x}</option>)}
          </select></div>
        <div><label htmlFor="w-q">Search (optional)</label>
          <input id="w-q" name="q" type="search" defaultValue={q.q} placeholder="Employer, union, city…" /></div>
        <div><label htmlFor="w-limit">Cases shown</label>
          <select id="w-limit" name="limit" defaultValue={String(o.limit)}>
            {LIMITS.map((n) => <option key={n} value={n}>{n}</option>)}
          </select></div>
        <div><label htmlFor="w-view">Layout</label>
          <select id="w-view" name="view" defaultValue={o.view}>
            <option value="list">Detailed list</option><option value="compact">Compact (name, place, date)</option>
          </select></div>
        <div className="row"><button className="btn" type="submit">Update preview</button><Link className="btn secondary" href="/widget">Reset</Link></div>
      </form>

      <section className="card" aria-labelledby="preview">
        <h2 id="preview">Preview</h2>
        <p className="cell-sub">{widgetScope(q)} · {o.limit} cases · {o.view === "compact" ? "compact" : "detailed"} layout</p>
        <iframe src={`/embed/cases${widgetSearch(o)}`} title="Widget preview" style={{ width: "100%", height: iframeHeight(o), border: "1px solid #d1d5db", borderRadius: 8 }} loading="lazy" />
      </section>

      <section className="card stack" aria-labelledby="code">
        <h2 id="code">Code to paste</h2>
        <CopyCode label="Option A: simple frame (works in any website builder, including Hostinger Website Builder)" code={s.iframe} />
        <CopyCode label="Option B: auto-sizing (WordPress and builders that allow scripts; adjusts its height to fit)" code={s.script} />
        <p className="muted">Hostinger steps: see “Putting it on a Hostinger site” below. The widget never includes member, account or staff-only information.</p>
      </section>

      <section className="card" aria-labelledby="hostinger">
        <h2 id="hostinger">Putting it on a Hostinger site</h2>
        <h3>Hostinger Website Builder</h3>
        <ol>
          <li>Open your site in the Website Builder and go to the page where the list should appear.</li>
          <li>Open the <strong>Add elements</strong> panel on the left and drag the <strong>Embed code</strong> element onto the page.</li>
          <li>Click the element, choose <strong>Enter code</strong>, paste <strong>Option A</strong>, and click <strong>Embed code</strong>.</li>
          <li>Drag the element&apos;s edge so it&apos;s about as tall as the preview above, and check the mobile view.</li>
          <li><strong>Update</strong> (publish) the website. If the list doesn&apos;t show online, clear your browser&apos;s cache and reload.</li>
        </ol>
        <h3>WordPress on Hostinger</h3>
        <ol>
          <li>Edit the page, click <strong>+</strong>, and add a <strong>Custom HTML</strong> block.</li>
          <li>Paste <strong>Option B</strong> (or Option A), then <strong>Update</strong> or <strong>Publish</strong>.</li>
        </ol>
        <p className="muted">Menu item instead: add a link to the full portal ({SITE_URL}) in your site&apos;s navigation, labelled for example “Campaign Portal”.</p>
      </section>
    </div>
  );
}
