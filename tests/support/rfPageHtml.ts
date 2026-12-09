/** Synthetic NLRB Recent Filings page in the layout verified on 2026-12-09 (fictional region 00 cases). */
export interface PageFiling { name: string; num: string; filed: string; status?: string; employees?: string; location?: string; region?: string; unit?: string }
export const pf = (n: number, filed: string, extra: Partial<PageFiling> = {}): PageFiling => ({
  name: `Demo Employer ${n}`, num: `00-RC-${String(n).padStart(6, "0")}`, filed, status: "Open", employees: "25",
  location: "Sampleton, OH", region: "Region 00, Demo City, Ohio", unit: "Included: All drivers.\n\nExcluded: Guards and supervisors.", ...extra,
});
export function rfPageHtml(filings: PageFiling[], o: { from?: number; total?: number } = {}) {
  const from = o.from ?? 1, to = from + filings.length - 1, total = o.total ?? to;
  const blocks = filings.map((f) => `
      <div class='rer-content'>
      <div class='rer-head'><h3> ${f.name} </h3></div>
      <div class='rer-head-top'>
        <div class='rer-style-row-1'>
          <div class='rer-style-1'><b>Case Number</b>: <a href="/case/${f.num}">${f.num}</a></div>
          <div class='rer-style-1'><b>Date Filed</b>: ${f.filed}</div>
          <div class='rer-style-1'><b>Status</b>: ${f.status ?? "Open"}</div>
          <div class='rer-style-1'><b>No Employees</b>: ${f.employees ?? ""}</div>
        </div>
        <div class='rer-style-row-2'>
          <div class='rer-style-1'><b>Location</b>: ${f.location ?? ""}</div>
          <div class='rer-style-1'><b>Region Assigned</b>: ${f.region ?? ""}</div>
        </div>
        ${f.unit ? `<div class='rer-style-3'><b>Unit Sought</b>: ${f.unit}</div>` : ""}
      </div>
    </div>`).join("\n");
  return `<html><body><div id='nlrb_cases_main'><div class="grid-col-3"><b>Displaying ${from} - ${to}
        of ${total}</b></div>${blocks}</div></body></html>`;
}
