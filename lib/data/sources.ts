/**
 * Source & coverage register. States are honest: a connector is "active"
 * only when it is deployed and has succeeded. Nothing is deployed yet.
 */
import type { SourceHealth } from "@/lib/domain/types";

export const SOURCES: SourceHealth[] = [
  {
    id: "nlrb-case-search", name: "NLRB case search & CSV download (NxGen)", url: "https://www.nlrb.gov/advanced-search",
    state: "inactive_not_built", lastAttemptedAt: null, lastSucceededAt: null, dataAsOf: null, cadence: "Goal: every 60 min (incremental)",
    coverage: "Public case and election information from NxGen. Downloads limited to 100,000 records each; acquisitions must be partitioned and reconciled.",
    setupPath: "Connector awaits a verified sample export to confirm columns. Until then, staff can use the admin CSV import.",
  },
  {
    id: "nlrb-election-results", name: "NLRB Election Results CSV (advanced search export)", url: "https://www.nlrb.gov/advanced-search",
    state: "inactive_not_built", lastAttemptedAt: null, lastSucceededAt: null, dataAsOf: null, cadence: "Goal: nightly (manual import until automated download is verified)",
    coverage: "Election tallies and closing reasons from 1994 onward. No certification-date column (closing date is used and disclosed). No counsel data. Parser and classification are built and tested; not deployed and not loaded.",
    setupPath: "Database (step 3) and admin CSV import needed to load it. See docs/SOURCES/nlrb-election-results.md.",
  },
  {
    id: "nlrb-recent", name: "NLRB recent activity (last two weeks)", url: "https://www.nlrb.gov/last-two-weeks-activity",
    state: "inactive_not_built", lastAttemptedAt: null, lastSucceededAt: null, dataAsOf: null, cadence: "Goal: every 60 min",
    coverage: "Discovery feed for new filings, tallies and certifications.", setupPath: null,
  },
  {
    id: "nlrb-rep-reports", name: "NLRB representation case reports", url: "https://www.nlrb.gov/reports/nlrb-case-activity-reports/representation-cases",
    state: "inactive_not_built", lastAttemptedAt: null, lastSucceededAt: null, dataAsOf: null, cadence: "Goal: nightly reconciliation",
    coverage: "Aggregate counts used to reconcile ingested totals.", setupPath: null,
  },
  {
    id: "congress-api", name: "Congress.gov API", url: "https://api.congress.gov/",
    state: "inactive_no_credentials", lastAttemptedAt: null, lastSucceededAt: null, dataAsOf: null, cadence: "Goal: every 6 hours",
    coverage: "Federal bills, actions, text versions.", setupPath: "Request a free API key at api.congress.gov and set CONGRESS_API_KEY on the server.",
  },
  {
    id: "federal-register", name: "Federal Register API", url: "https://www.federalregister.gov/developers/documentation/api/v1",
    state: "inactive_not_built", lastAttemptedAt: null, lastSucceededAt: null, dataAsOf: null, cadence: "Goal: every 6 hours",
    coverage: "Proposed and final rules (DOL, NLRB). Endpoint to be verified before coding.", setupPath: null,
  },
  {
    id: "ecfr", name: "eCFR", url: "https://www.ecfr.gov/developers/documentation/api/v1",
    state: "inactive_not_built", lastAttemptedAt: null, lastSucceededAt: null, dataAsOf: null, cadence: "Goal: every 6 hours",
    coverage: "Current regulation text and history. Endpoint to be verified.", setupPath: null,
  },
  {
    id: "olms", name: "DOL OLMS (LM reports, persuader reporting)", url: "https://www.dol.gov/agencies/olms",
    state: "inactive_not_built", lastAttemptedAt: null, lastSucceededAt: null, dataAsOf: null, cadence: "Goal: nightly",
    coverage: "Union financial reports and consultant (LM-20/LM-21) filings. Access method to be verified.", setupPath: null,
  },
  {
    id: "ohio-legislature", name: "Ohio General Assembly", url: "https://www.legislature.ohio.gov/",
    state: "inactive_not_built", lastAttemptedAt: null, lastSucceededAt: null, dataAsOf: null, cadence: "Goal: every 6 hours",
    coverage: "First state in the state coverage matrix. Access method to be verified.", setupPath: null,
  },
  ...(["LinkedIn", "X", "Facebook (public pages)", "YouTube"] as const).map((p): SourceHealth => ({
    id: `social-${p.toLowerCase().split(" ")[0]}`, name: `${p} — permitted API only`, url: "",
    state: "inactive_no_credentials", lastAttemptedAt: null, lastSucceededAt: null, dataAsOf: null, cadence: "Goal: every 2 hours",
    coverage: "Discovery leads only, never proof of case facts. No scraping, no login bypass. Coverage will not be exhaustive.",
    setupPath: `Requires an approved ${p} developer/API credential and its usage terms; quotas will be documented once access exists.`,
  })),
];

export const STATE_COVERAGE: { state: string; status: "planned_priority" | "not_covered" }[] = [
  { state: "OH", status: "planned_priority" },
  ...["AL","AK","AZ","AR","CA","CO","CT","DE","DC","FL","GA","HI","ID","IL","IN","IA","KS","KY","LA","ME","MD","MA","MI","MN","MS","MO","MT","NE","NV","NH","NJ","NM","NY","NC","ND","OK","OR","PA","RI","SC","SD","TN","TX","UT","VT","VA","WA","WV","WI","WY"]
    .map((s) => ({ state: s, status: "not_covered" as const })),
];
