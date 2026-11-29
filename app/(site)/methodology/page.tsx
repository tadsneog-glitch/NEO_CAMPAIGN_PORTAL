import type { Metadata } from "next";
import { dataMode, updateStatus } from "@/lib/data/repository";
import { fmtDateTime } from "@/lib/format";
import { brand } from "@/lib/config/brand";

export const metadata: Metadata = { title: "Methodology & Sources" };

const STATE_LABEL: Record<string, string> = {
  active: "Active", inactive_no_credentials: "Inactive — needs credentials", inactive_not_built: "Inactive — connector not deployed",
  degraded: "Degraded", failing: "Failing",
};

export default async function MethodologyPage() {
  const { sources, workerLastBeat, workerRunning } = await updateStatus();
  const demo = dataMode() === "demo";
  return (
    <div className="stack">
      <h1>Methodology &amp; Sources</h1>

      <section className="card" id="records">
        <h2>How annual records are calculated</h2>
        <ul>
          <li><strong>Date used for NLRB election exports:</strong> the NLRB election export has no certification-date column, so the case closing date on a certification-type closing is used in its place. Results are counted as certified only when the official closing reason, the certified-union field and the vote tally agree. Anything else is held for review and not counted.</li>
          <li><strong>Default basis:</strong> certified RC election outcomes with a <em>certification date</em> in the selected calendar year, using America/New_York time. Prior years can be selected. A fiscal-year view will be clearly labeled if it is added.</li>
          <li><strong>Union win</strong> = that union is certified as representative. <strong>Union loss</strong> = a certified result in which that union was not selected, including multi-union ballots that another union won. Local and parent records are kept separate, and a parent is counted once per election.</li>
          <li><strong>Employer win</strong> = certified &ldquo;no representative&rdquo; result. <strong>Employer loss</strong> = certified union representation. Closing a case is not a win.</li>
          <li><strong>Excluded</strong> and listed separately: withdrawals, dismissals, settlements, pending cases, challenged or contested outcomes, reruns and runoffs (until certified), provisional tallies, RM/RD and other case types, and disputed identity matches.</li>
          <li><strong>Identity:</strong> each election is keyed by case, unit and election sequence. Amended or superseding certifications replace earlier ones in the totals. Earlier ones stay in the audit history.</li>
          <li><strong>Counsel attribution</strong> requires a verified employer-side appearance covering the election date. Current counsel is not credited with earlier outcomes. Individual attorney totals overlap with co-counsel and must not be added together. Firm totals are deduplicated per election unit.</li>
          <li><strong>Win rate</strong> = wins ÷ (wins + losses). It shows N/A when the denominator is zero. A missing value is never treated as zero.</li>
          <li>Records are observed outcomes in cases with verified representation. They are not causal performance ratings, complete career records, or independently audited results.</li>
        </ul>
      </section>

      <section className="card" id="data">
        <h2>Data rules</h2>
        <ul>
          <li>Open/closed status comes from the official source. If the source doesn&apos;t report it, the case shows &ldquo;status unknown&rdquo;. A case that disappears from a source is not deleted or treated as closed.</li>
          <li>Number of employees means the proposed bargaining unit, not total company headcount. Eligible voters and verified company headcount are stored separately.</li>
          <li>Charges contain allegations, not findings. News and social items appear separately from official docket events, and unverified social claims cannot overwrite official facts.</li>
          <li>Updates run on a server schedule, not live. Every page shows when its data was last verified.</li>
        </ul>
      </section>

      <section className="card" id="sources">
        <h2>Source &amp; connector status</h2>
        {demo ? (
          <p className="notice warn">No connector is deployed yet. The portal is showing fictional development data. Nothing here is a claim of live or complete coverage.</p>
        ) : workerRunning ? (
          <p className="notice" role="status">Scheduled updates are running (update worker last checked in {fmtDateTime(workerLastBeat)}). Data is shown as last verified at the times below; upstream sources publish on their own schedules.</p>
        ) : (
          <p className="notice warn" role="status">Scheduled updates are not running{workerLastBeat ? ` (update worker last checked in ${fmtDateTime(workerLastBeat)})` : ""}. Data is shown as last verified at the times below.</p>
        )}
        <div className="table-wrap">
          <table className="cases" style={{ minWidth: 760 }}>
            <thead><tr><th scope="col">Source</th><th scope="col">State</th><th scope="col">Last attempted / succeeded</th><th scope="col">Cadence goal</th><th scope="col">Coverage &amp; setup</th></tr></thead>
            <tbody>
              {sources.map((s) => (
                <tr key={s.id}>
                  <td>{s.url ? <a href={s.url} rel="noopener">{s.name}</a> : s.name}</td>
                  <td><span className={`badge ${s.state === "active" ? "open" : "unknown"}`}>{STATE_LABEL[s.state]}</span></td>
                  <td>{fmtDateTime(s.lastAttemptedAt)}<span className="cell-sub">{fmtDateTime(s.lastSucceededAt)}</span></td>
                  <td>{s.cadence}</td>
                  <td>{s.coverage}{s.setupPath && <span className="cell-sub">Setup: {s.setupPath}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card">
        <h2>Educational information</h2>
        <p>{brand.educationalNotice}</p>
      </section>
    </div>
  );
}
