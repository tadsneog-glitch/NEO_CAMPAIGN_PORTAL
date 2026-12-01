# Source contract: NLRB "Recent Filings" CSV export (case search)

**Origin:** NLRB case search, representation cases, download with all dates. The owner supplied `recent_filings__all_dates_--20261130201333.csv`, exported 2026-11-30 20:13:33 ET, through the admin "Stage for review" upload.
**Connector:** `ingestion/connectors/nlrb/recentFilingsCsv.ts`. **Job:** `ingestion/jobs/importRecentFilings.ts`. Imported through Admin → Import CSV; the importer detects the type from the columns, and the worker does the import.

## Columns (exactly 13; any change aborts the import as schema drift)
Name, Case Number, City, States & Territories, Date Filed, Region Assigned, Status, Date Closed, Reason Closed, No. of Eligible Voters, No. of Employees, Certified Representative, Unit Sought. Dates are MM/DD/YYYY. "Unit Sought" spans several lines inside quotes.

## Profile of the sample
- **Size:** 58,053 rows, 58,050 distinct cases. 3 case numbers appear twice with identical rows, and are dropped as duplicates.
- **Case types:** RC 43,712 · RD 8,847 · RM 2,093 · UC 1,920 · UD 1,165 · WH 171 · AC 142. Filed 1984-05-07 to 2026-11-30.
- **Status:** Closed 57,165 · Open 855 · **Open - Blocked 30**. 885 open in total; open filings date back to 1999.
- **No. of Employees:** filled on 57,640 cases, including 885 of 885 open. Range 1 to 300,000. 4 rows hold negative values such as `-80`; those are left blank and held for review.
- **No. of Eligible Voters:** filled on 33,142 cases. When both are filled it equals No. of Employees in only 8,366 of 33,031 cases, so the two are different measures and are kept separate.
- **Certified Representative:** filled on 22,833 cases, mostly closed certifications plus 169 open ones. It is name text only.
- **No union is named on open petitions,** and there is no petitioner column. The union column for new petitions stays "not in source" until another source provides it.
- **Overlap with the election export:** 33,193 of 33,194 election-export cases appear here. 24,857 cases are new, 578 of them open (353 RC). 10 cases shown as open from the election export are closed in this newer file.

## Mapping
| Source | Portal | Notes |
| --- | --- | --- |
| Case Number | `cases.case_number` | Must match `NN-XX-NNNN…`, otherwise held for review |
| Name | `cases.name`, `employer_legal_name` | Editor-locked fields kept |
| Status | `cases.status` (open/closed), `cases.status_detail` (source text) | "Open - Blocked" counts as open, and the detail shows on the case page |
| Date Filed / Date Closed / Reason Closed | `filing_date` / `closed_date` / `reason_closed` | |
| Region Assigned | `region_number`, `region_name` | |
| City, States & Territories | `cases.city/state`, `case_locations` | |
| Unit Sought | `bargaining_units` (`unit_id = 'petition'`).description | An empty "Included: Excluded:" template is stored as no description |
| No. of Employees | `bargaining_units.proposed_count` | Labelled 'NLRB case search export, "No. of Employees" (petitioned unit, as reported)', as of the export date. This is **column 3** of the case list. |
| No. of Eligible Voters | `bargaining_units.eligible_voters` | Shown as a separate measure |
| Certified Representative | `cases.certified_representative` | Unverified text. It isn't used for union records, which come from the election export. |
| whole row | `cases.raw_case_search` | Raw values kept beside the normalized ones |

## Safeguards
- **Strict 13-column check.** Empty or malformed files abort before any write.
- **Lease.** One import at a time (`import:nlrb-recent-filings`).
- **Volume drop.** Checked per case category (representation, ULP, other): a category with less than half the rows it had in the last successful import containing that category is held for admin confirmation. Exports are scoped by case type (an open-ULP download and an all-RC download are different files), so they aren't compared with each other.
- **Repeat-safe.** Idempotent upserts: replaying the real file inserts and updates nothing (verified).
- **Nothing deleted.** No case is ever deleted or closed because it is missing from a file.
- **Status as-of guard.** `cases.status_as_of` records the export time of the file that set the status, taken from NLRB's `--YYYYMMDDHHMMSS` file-name stamp in Eastern time. An older file, from either export, cannot roll a newer status back.
- **Conflicts and bad values.** Conflicting duplicate rows, invalid case numbers or dates, unknown statuses and non-numeric or negative counts go to the review queue (`kind = case_search_row`).

## Caveats to disclose
- **Unfair labor practice (C) cases.** The same 13 columns. For a charge, "No. of Employees" is the "number of workers employed" stated on the charge by the charging party, not a bargaining unit, and it may cover one establishment. It is **not** stored as a unit: it stays in `raw_case_search` and is shown separately as "workers employed, as stated on the charge (not verified)". The Employees column says "No bargaining unit: unfair labor practice charge". Open-ULP export of 2026-12-01: 24,441 open charges (CA 18,865, CB 5,536, CC 15, CD 14, CG 6, CE 4, CP 1), filed 1991 to 2026 (14,065 in 2026). "No. of Eligible Voters", "Certified Representative" and "Unit Sought" are empty.
- **Unit-size meaning.** "No. of Employees" is NLRB's reported unit figure at petition. We present it as the petitioned unit's size, as reported, not a verified headcount.
- **Very large values.** 20 cases report 10,000 or more employees, and 4 report 100,000 or more. They are shown as reported, with no correction.
- **Coverage.** This export covers representation cases only (and WH/AC). Unfair labor practice (C) cases need their own export.

## Measured performance
The full file imports through the worker in about 7 s, with a worker peak of about 310 MB (512 MB instance).
