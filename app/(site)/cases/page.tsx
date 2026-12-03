import type { Metadata } from "next";
import Link from "next/link";
import { listCases } from "@/lib/data/repository";
import { CASE_TYPE_GROUPS, CaseQuery, parseCaseQuery, SortKey, toSearchParams } from "@/lib/data/query";
import { COLUMNS, CounselCell, CounselRecordCell, EmployeesCell, EmployerCell, FiledCell, LocationCell, UnionCell, UnionRecordCell } from "@/components/CaseCells";
import { Freshness, StatusBadge } from "@/components/common";
import { BASIS_LABEL, currentRecordYear } from "@/lib/records/methodology";
import { fmtDate } from "@/lib/format";
import { SaveSearchForm } from "@/components/MemberControls";
import { StaffPhones } from "@/components/StaffPhones";
import { getSessionUser, isStaff } from "@/lib/auth/session";
import { loadStaffContacts } from "@/lib/staff/contacts";

export const metadata: Metadata = { title: "Active Cases", description: "Searchable NLRB representation and unfair labor practice cases with eight key identifiers." };

const US_STATES = ["AL","AK","AZ","AR","CA","CO","CT","DE","DC","FL","GA","HI","ID","IL","IN","IA","KS","KY","LA","ME","MD","MA","MI","MN","MS","MO","MT","NE","NV","NH","NJ","NM","NY","NC","ND","OH","OK","OR","PA","PR","RI","SC","SD","TN","TX","UT","VT","VA","WA","WV","WI","WY"];

export default async function CasesPage(props: PageProps<"/cases">) {
  const q = parseCaseQuery(await props.searchParams);
  const page = await listCases(q);
  // Phone numbers only for signed-in staff, loaded server-side for this page of results.
  const phones = isStaff(await getSessionUser()) ? await loadStaffContacts(page.rows.map((r) => r.c.caseNumber)) : null;
  const qs = toSearchParams(q).toString();
  const from = qs ? `?from=${encodeURIComponent(qs)}` : "";
  const thisYear = currentRecordYear();
  const years = Array.from({ length: 5 }, (_, i) => thisYear - i);

  const sortHref = (key: SortKey) => {
    const dir = q.sort === key && q.dir === "desc" ? "asc" : "desc";
    return `/cases?${toSearchParams({ sort: key, dir, page: 1 }, q)}`;
  };
  const ariaSort = (key: SortKey) => (q.sort === key ? (q.dir === "asc" ? "ascending" : "descending") : "none");

  return (
    <div className="stack wide">
      <div>
        <h1>{CASE_TYPE_GROUPS[q.group].label}</h1>
        <p className="muted">
          {page.total.toLocaleString("en-US")} {q.status === "all" ? "cases (open, closed and status unknown)" : `${q.status === "unknown" ? "status-unknown" : q.status} cases`} · all filing years, including older filings that remain open ·{" "}
          <Freshness asOf={page.asOf} />
        </p>
      </div>

      <form className="card filters no-print" action="/cases" aria-label="Filter cases">
        <div>
          <label htmlFor="f-q">Search</label>
          <input id="f-q" type="search" name="q" defaultValue={q.q} placeholder="Employer, union, counsel, city, case #" />
        </div>
        <div>
          <label htmlFor="f-type">Case type</label>
          <select id="f-type" name="type" defaultValue={q.group}>
            {Object.entries(CASE_TYPE_GROUPS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="f-status">Status (official source field)</label>
          <select id="f-status" name="status" defaultValue={q.status}>
            <option value="open">Open</option><option value="closed">Closed (archive)</option>
            <option value="unknown">Status unknown</option><option value="all">All statuses</option>
          </select>
        </div>
        <div>
          <label htmlFor="f-state">State</label>
          <select id="f-state" name="state" defaultValue={q.state ?? ""}>
            <option value="">All states</option>
            {US_STATES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="f-year">Record year</label>
          <select id="f-year" name="year" defaultValue={String(q.year ?? thisYear)}>
            {years.map((y) => <option key={y} value={y}>{y} (calendar)</option>)}
          </select>
        </div>
        <div className="row">
          <button className="btn" type="submit">Apply filters</button>
          <Link className="btn secondary" href="/cases">Reset</Link>
        </div>
      </form>

      <p className="notice">
        <strong>Record basis:</strong> {BASIS_LABEL(page.year)}. Withdrawals, dismissals, provisional tallies and non-RC cases are excluded.
        Attorney totals overlap with co-counsel. <Link href="/methodology#records">Methodology</Link>
      </p>

      {page.total === 0 ? (
        <div className="card" role="status">
          <h2>No cases match these filters</h2>
          <p>Try widening the case type or status, or <Link href="/cases">reset filters</Link>.</p>
        </div>
      ) : (
        <>
          <div className="table-wrap desktop">
            <table className="cases">
              <caption>Showing {(page.page - 1) * page.pageSize + 1}–{Math.min(page.page * page.pageSize, page.total)} of {page.total}. Select a column header to sort.</caption>
              <thead>
                <tr>
                  {COLUMNS.map((col) => (
                    <th key={col.key} scope="col" aria-sort={ariaSort(col.key)}>
                      <Link href={sortHref(col.key)}>{col.key === "unionRecord" || col.key === "counselRecord" ? `${col.label} (${page.year})` : col.label}{q.sort === col.key ? (q.dir === "asc" ? " ▲" : " ▼") : ""}</Link>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {page.rows.map((r) => (
                  <tr key={r.c.caseNumber}>
                    <td><EmployerCell r={r} from={from} /> <StatusBadge status={r.c.status} /><StaffPhones contacts={phones?.get(r.c.caseNumber)} kind="employer" /></td>
                    <td><UnionCell r={r} /></td>
                    <td><EmployeesCell r={r} /></td>
                    <td><LocationCell r={r} /></td>
                    <td><CounselCell r={r} /><StaffPhones contacts={phones?.get(r.c.caseNumber)} kind="counsel" /></td>
                    <td><UnionRecordCell r={r} year={page.year} /></td>
                    <td><CounselRecordCell r={r} year={page.year} /></td>
                    <td><FiledCell r={r} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="case-cards">
            <p className="muted">Sort: {COLUMNS.find((c) => c.key === q.sort)?.label} ({q.dir === "asc" ? "ascending" : "descending"}). {" "}
              {COLUMNS.map((c) => <Link key={c.key} href={sortHref(c.key)} style={{ marginRight: ".6rem" }}>{c.label.split(" (")[0]}</Link>)}
            </p>
            {page.rows.map((r) => (
              <details key={r.c.caseNumber} className="case-card">
                <summary>
                  <strong>{r.c.employer.legalName ?? "Employer not reported"}</strong> <StatusBadge status={r.c.status} />
                  <span className="cell-sub">{r.c.caseNumber} · filed {fmtDate(r.c.filingDate)} · show all eight fields</span>
                </summary>
                <dl>
                  <dt>Employer</dt><dd><EmployerCell r={r} from={from} /><StaffPhones contacts={phones?.get(r.c.caseNumber)} kind="employer" /></dd>
                  <dt>Union</dt><dd><UnionCell r={r} /></dd>
                  <dt>Employees</dt><dd><EmployeesCell r={r} /></dd>
                  <dt>Location</dt><dd><LocationCell r={r} /></dd>
                  <dt>Employer counsel</dt><dd><CounselCell r={r} /><StaffPhones contacts={phones?.get(r.c.caseNumber)} kind="counsel" /></dd>
                  <dt>Union record</dt><dd><UnionRecordCell r={r} year={page.year} /></dd>
                  <dt>Lawyer record</dt><dd><CounselRecordCell r={r} year={page.year} /></dd>
                  <dt>Filed</dt><dd><FiledCell r={r} /></dd>
                </dl>
              </details>
            ))}
          </div>

          <Pager q={q} page={page.page} pages={page.pages} />
        </>
      )}
      <div className="row no-print"><a className="btn secondary" href={`/api/cases.csv${qs ? `?${qs}` : ""}`}>Download these results (CSV)</a><SaveSearchForm query={qs} /></div>
    </div>
  );
}

function Pager({ q, page, pages }: { q: CaseQuery; page: number; pages: number }) {
  if (pages <= 1) return null;
  return (
    <nav className="pager" aria-label="Pagination">
      {page > 1 ? <Link className="btn secondary" href={`/cases?${toSearchParams({ page: page - 1 }, q)}`}>← Previous</Link> : <span />}
      <span>Page {page} of {pages}</span>
      {page < pages ? <Link className="btn secondary" href={`/cases?${toSearchParams({ page: page + 1 }, q)}`}>Next →</Link> : <span />}
    </nav>
  );
}
