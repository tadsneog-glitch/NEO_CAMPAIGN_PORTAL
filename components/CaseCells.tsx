import Link from "next/link";
import type { CaseRow } from "@/lib/data/repository";
import { fmtCount, fmtDate } from "@/lib/format";
import { NA, RecordCell } from "@/components/common";

export const COLUMNS = [
  { key: "employer", label: "Employer" },
  { key: "union", label: "Union" },
  { key: "employees", label: "Number of employees (proposed unit)" },
  { key: "location", label: "Location" },
  { key: "counsel", label: "Legal representative (employer)" },
  { key: "unionRecord", label: "Union's record for the year" },
  { key: "counselRecord", label: "Lawyer's record for the year" },
  { key: "filed", label: "Date filed" },
] as const;

export function EmployerCell({ r, from }: { r: CaseRow; from: string }) {
  const c = r.c;
  return (
    <>
      <Link href={`/cases/${c.caseNumber}${from}`}><strong>{c.employer.legalName ?? "Employer not reported"}</strong></Link>
      {c.employer.dba && <span className="cell-sub">DBA {c.employer.dba}</span>}
      <span className="cell-sub">{c.caseNumber}</span>
    </>
  );
}

export function UnionCell({ r }: { r: CaseRow }) {
  const c = r.c;
  if (!c.unions.length) return <NA why={c.unionNotApplicable ?? "No union party reported by the source"} />;
  return (
    <>
      {c.unions.map((u, i) => (
        <span key={i} style={{ display: "block", marginBottom: ".25rem" }}>
          {u.local?.name ?? <span className="na">Local not reported</span>}
          <span className="cell-sub">Parent: {u.parent?.name ?? "not reported"}</span>
          {!u.verified && <span className="cell-sub">Identity from source name text, not yet reviewed</span>}
        </span>
      ))}
    </>
  );
}

export function EmployeesCell({ r }: { r: CaseRow }) {
  const units = r.c.units;
  if (!units.length) {
    const w = r.c.chargeWorkersEmployed;
    if (r.c.category === "ulp") return (
      <>
        <NA why="No bargaining unit: unfair labor practice charge" />
        {w && <span className="cell-sub">Charge states {fmtCount(w.value)} workers employed (charging party&apos;s figure, not verified; not a unit size)</span>}
      </>
    );
    return <NA why="No bargaining unit (not a representation case or not reported)" />;
  }
  const petition = units.find((u) => u.id === "petition");
  const voters = units.filter((u) => u.eligibleVoters !== null);
  if (petition) {
    return (
      <>
        <span>{fmtCount(petition.proposedCount)}</span>
        <span className="cell-sub">Petitioned unit, {petition.countSource ?? "source n/a"}{petition.countAsOf ? `, as of ${fmtDate(petition.countAsOf)}` : ""}</span>
        {voters.length > 0 && <span className="cell-sub">Eligible voters: {voters.map((u) => fmtCount(u.eligibleVoters)).join(" / ")} (a different measure)</span>}
      </>
    );
  }
  return (
    <>
      {units.length > 1 ? (
        <>
          <span>{r.totalProposed === null ? "Unknown (one or more units unreported)" : `${fmtCount(r.totalProposed)} across ${units.length} units`}</span>
          {units.map((u) => <span key={u.id} className="cell-sub">{u.description ?? "Unit"}: {fmtCount(u.proposedCount)}</span>)}
        </>
      ) : (
        <span>{fmtCount(units[0].proposedCount)}</span>
      )}
      <span className="cell-sub">Proposed unit, {units[0].countSource ?? "source n/a"}{units[0].countAsOf ? `, as of ${fmtDate(units[0].countAsOf)}` : ""}</span>
      {units.some((u) => u.eligibleVoters !== null) && (
        <span className="cell-sub">Eligible voters at tally: {units.map((u) => fmtCount(u.eligibleVoters)).join(" / ")} (a different measure)</span>
      )}
    </>
  );
}

export function LocationCell({ r }: { r: CaseRow }) {
  const c = r.c;
  return (
    <>
      {c.locations.length ? c.locations.map((l, i) => (
        <span key={i} style={{ display: "block" }}>{[l.city, l.state].filter(Boolean).join(", ") || "Unknown"}{l.facility ? <span className="cell-sub">{l.facility}</span> : null}</span>
      )) : <span className="na">Unknown</span>}
      <span className="cell-sub" title={c.region?.name}>Region {c.region ? c.region.number : "unknown"}</span>
    </>
  );
}

export function CounselCell({ r }: { r: CaseRow }) {
  if (!r.counselRecords.length) {
    const checked = r.c.casePageCheckedAt;
    return checked
      ? <span className="na">None listed yet<span className="cell-sub">NLRB case page checked {fmtDate(checked)}: no employer-side counsel listed{r.c.status === "open" ? " (common in the first days after a filing; rechecked daily)" : ""}</span></span>
      : <span className="na">Not checked yet<span className="cell-sub">The NLRB case page hasn&apos;t been read yet (or the last attempt failed); counsel appears once it is</span></span>;
  }
  return (
    <>
      {r.counselRecords.map(({ assignment: a }, i) => (
        <span key={i} style={{ display: "block", marginBottom: ".25rem" }}>
          {a.attorneyName ?? <span className="na">Attorney not named</span>}
          <span className="cell-sub">{a.firm?.name ?? "Firm not reported"} · for employer · {a.source.startsWith("NLRB case page") ? `listed on NLRB case page since ${fmtDate(a.appearedOn)}` : a.source}</span>
        </span>
      ))}
    </>
  );
}

export function UnionRecordCell({ r, year }: { r: CaseRow; year: number }) {
  if (!r.c.unions.length) return <NA why="No union party" />;
  return (
    <>
      {r.unionRecords.map((u, i) => (
        <span key={i} style={{ display: "block", marginBottom: ".35rem" }}>
          <span style={{ display: "block" }}>Local: <RecordCell s={u.local} kind="local" yearLabel={year} /></span>
          <span style={{ display: "block" }}>Parent: <RecordCell s={u.parent} kind="parent" yearLabel={year} /></span>
        </span>
      ))}
    </>
  );
}

export function CounselRecordCell({ r, year }: { r: CaseRow; year: number }) {
  if (!r.counselRecords.length) return <span className="na">Insufficient verified data</span>;
  return (
    <>
      {r.counselRecords.map((x, i) => (
        <span key={i} style={{ display: "block", marginBottom: ".35rem" }}>
          <span style={{ display: "block" }}>Attorney: <RecordCell s={x.attorney} kind="attorney" yearLabel={year} /></span>
          <span style={{ display: "block" }}>Firm: <RecordCell s={x.firm} kind="firm" yearLabel={year} /></span>
        </span>
      ))}
    </>
  );
}

export function FiledCell({ r }: { r: CaseRow }) {
  return <>{fmtDate(r.c.filingDate)}</>;
}
