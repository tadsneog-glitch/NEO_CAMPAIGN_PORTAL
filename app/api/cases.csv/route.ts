import { listCases, dataMode } from "@/lib/data/repository";
import { parseCaseQuery } from "@/lib/data/query";
import { csvRow, fmtDate } from "@/lib/format";
import { BASIS_LABEL, formatRecord } from "@/lib/records/methodology";
import { brand } from "@/lib/config/brand";

/** Public CSV export. Public fields only; formula-injection-safe cells; capped size. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const q = parseCaseQuery(Object.fromEntries(url.searchParams));
  const MAX = 5000;
  const first = await listCases({ ...q, page: 1, pageSize: 100 });
  const rows = [...first.rows];
  for (let p = 2; p <= first.pages && rows.length < MAX; p++) rows.push(...(await listCases({ ...q, page: p, pageSize: 100 })).rows);

  const lines = [
    csvRow([`${brand.productName} export`, `Generated ${new Date().toISOString()}`, `Data as of ${first.asOf ?? "unknown"}`, dataMode() === "demo" ? "DEMO DATA - FICTIONAL, NOT REAL CASES" : "Source: NLRB public data"]),
    csvRow([`Record basis: ${BASIS_LABEL(first.year)}`, `Rows: ${Math.min(rows.length, MAX)} of ${first.total}`]),
    csvRow(["Case number", "Status", "Case type", "Employer", "DBA", "Union(s) local / parent", "Proposed unit employees", "Location(s)", "NLRB region",
      "Employer counsel (attorney / firm)", `Union record ${first.year} (local; parent)`, `Lawyer record ${first.year} (attorney; firm)`, "Date filed"]),
    ...rows.slice(0, MAX).map((r) => csvRow([
      r.c.caseNumber, r.c.status, r.c.caseType, r.c.employer.legalName ?? "Unknown", r.c.employer.dba ?? "",
      r.c.unions.length ? r.c.unions.map((u) => `${u.local?.name ?? "local n/r"} / ${u.parent?.name ?? "parent n/r"}`).join("; ") : `N/A: ${r.c.unionNotApplicable ?? "no union party"}`,
      r.c.units.length ? (r.totalProposed ?? "Unknown") : "N/A",
      r.c.locations.map((l) => [l.city, l.state].filter(Boolean).join(", ")).join("; ") || "Unknown",
      r.c.region?.number ?? "Unknown",
      r.counselRecords.map((x) => `${x.assignment.attorneyName ?? "n/r"} / ${x.assignment.firm?.name ?? "n/r"}`).join("; ") || "Not verified",
      r.unionRecords.map((u) => `${formatRecord(u.local)}; ${formatRecord(u.parent)}`).join(" | ") || "N/A",
      r.counselRecords.map((x) => `${formatRecord(x.attorney)}; ${formatRecord(x.firm)}`).join(" | ") || "Insufficient verified data",
      r.c.filingDate ? fmtDate(r.c.filingDate) : "Unknown",
    ])),
  ];
  return new Response("﻿" + lines.join("\r\n") + "\r\n", {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="neo-cases-${new Date().toISOString().slice(0, 10)}.csv"`,
      "Cache-Control": "public, max-age=300",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
