/**
 * DEVELOPMENT FIXTURES — FICTIONAL DATA.
 *
 * Every name, number and date here is invented to exercise the UI and the
 * record methodology. Region "00" and case numbers beginning "00-" do not
 * exist at the NLRB. Every record carries isDemo: true and the UI shows a
 * DEMO banner whenever fixtures are served. Never present these as real cases.
 */
import type {
  Article, ElectionResult, LegalItem, NlrbCase, Organization, RepresentationAssignment, UnionParty,
} from "@/lib/domain/types";

const o = (id: string, name: string, kind: Organization["kind"]): Organization => ({ id, name, kind });

export const ORGS = {
  localA: o("demo-local-a", "Demo Workers Local 101 (fixture)", "union_local"),
  localB: o("demo-local-b", "Demo Workers Local 202 (fixture)", "union_local"),
  localC: o("demo-local-c", "Sample Trades Local 7 (fixture)", "union_local"),
  parentA: o("demo-parent-a", "Demo Workers International (fixture)", "union_parent"),
  parentB: o("demo-parent-b", "Sample Trades Council (fixture)", "union_parent"),
  firmA: o("demo-firm-a", "Example & Placeholder LLP (fixture)", "law_firm"),
  firmB: o("demo-firm-b", "Fixture Law Group (fixture)", "law_firm"),
  firmU: o("demo-firm-u", "Union-Side Demo Counsel PC (fixture)", "law_firm"),
};

const UA: UnionParty = { local: ORGS.localA, parent: ORGS.parentA, verified: true };
const UB: UnionParty = { local: ORGS.localB, parent: ORGS.parentA, verified: true };
const UC: UnionParty = { local: ORGS.localC, parent: ORGS.parentB, verified: true };

const emp = (attorneyId: string, attorneyName: string, firm: Organization, appearedOn: string, withdrewOn: string | null = null): RepresentationAssignment =>
  ({ attorneyId, attorneyName, firm, partyRole: "employer", appearedOn, withdrewOn, verified: true, source: "Demo fixture (no real source)" });
const uni = (attorneyName: string, appearedOn: string): RepresentationAssignment =>
  ({ attorneyId: `demo-u-${attorneyName}`, attorneyName, firm: ORGS.firmU, partyRole: "union", appearedOn, withdrewOn: null, verified: true, source: "Demo fixture (no real source)" });

const REGION = { number: "00", name: "Demo Region (fictional)" };
const VERIFIED = "2026-11-28T14:00:00Z";
const REFRESHED = "2026-11-28T14:05:00Z";

function c(p: Partial<NlrbCase> & Pick<NlrbCase, "caseNumber" | "name" | "caseType">): NlrbCase {
  return {
    category: /^R/.test(p.caseType) ? "representation" : /^C/.test(p.caseType) ? "ulp" : "other",
    status: "open",
    employer: { legalName: null, dba: null, orgId: null },
    unions: [], unionNotApplicable: null, units: [], companyHeadcount: null,
    locations: [], region: REGION, representatives: [],
    filingDate: null, electionDate: null, closedDate: null, latestActivity: null,
    sourceUrl: null, sourceVerifiedAt: VERIFIED, portalRefreshedAt: REFRESHED,
    summary: null, docket: [], documents: [], relatedArticleIds: [], isDemo: true,
    ...p,
  };
}

export const CASES: NlrbCase[] = [
  c({
    caseNumber: "00-RC-900101", name: "Example Fixture Manufacturing LLC", caseType: "RC",
    employer: { legalName: "Example Fixture Manufacturing LLC", dba: "ExFix Plant 2", orgId: "demo-emp-1" },
    unions: [UA],
    units: [{ id: "u1", description: "All full-time and regular part-time production and maintenance employees (fictional)", proposedCount: 142, countSource: "Petition (fixture)", countAsOf: "2026-10-02", eligibleVoters: null }],
    locations: [{ facility: "Plant 2", city: "Sampleton", state: "OH" }],
    representatives: [emp("demo-att-1", "Avery Placeholder (fixture)", ORGS.firmA, "2026-10-06"), uni("Jordan Demo (fixture)", "2026-10-02")],
    filingDate: "2026-10-02", electionDate: "2026-12-08", latestActivity: "2026-11-20",
    summary: "Procedural: a representation petition was filed and an election has been scheduled. No outcome has been certified. (Fictional demo case.)",
    docket: [
      { date: "2026-10-02", kind: "procedural", description: "RC petition filed (fixture)", sourceUrl: null },
      { date: "2026-10-20", kind: "procedural", description: "Stipulated election agreement approved (fixture)", sourceUrl: null },
      { date: "2026-11-20", kind: "procedural", description: "Notice of election issued (fixture)", sourceUrl: null },
    ],
    relatedArticleIds: ["demo-news-1"],
  }),
  c({
    caseNumber: "00-RC-900102", name: "Placeholder Logistics Inc.", caseType: "RC",
    employer: { legalName: "Placeholder Logistics Inc.", dba: null, orgId: "demo-emp-2" },
    unions: [UB, UC],
    units: [
      { id: "u1", description: "Warehouse associates (fictional)", proposedCount: 310, countSource: "Petition (fixture)", countAsOf: "2026-08-14", eligibleVoters: 298 },
      { id: "u2", description: "Drivers (fictional)", proposedCount: 55, countSource: "Petition (fixture)", countAsOf: "2026-08-14", eligibleVoters: 52 },
    ],
    locations: [{ facility: "DC-East", city: "Demo City", state: "PA" }, { facility: "DC-West", city: "Fixtureville", state: "OH" }],
    representatives: [emp("demo-att-2", "Morgan Example (fixture)", ORGS.firmB, "2026-08-18")],
    filingDate: "2026-08-14", electionDate: "2026-09-25", latestActivity: "2026-10-30",
    summary: "Two units voted on a multi-union ballot. Unit 1 certified Local 202; Unit 2 certified no representative. (Fictional demo case.)",
    docket: [
      { date: "2026-08-14", kind: "procedural", description: "RC petition filed with intervenor (fixture)", sourceUrl: null },
      { date: "2026-09-25", kind: "tally", description: "Tally of ballots issued for both units (fixture)", sourceUrl: null },
      { date: "2026-10-30", kind: "certification", description: "Certifications issued (fixture)", sourceUrl: null },
    ],
  }),
  c({
    caseNumber: "00-RC-900103", name: "Sample Health Services Corp.", caseType: "RC",
    employer: { legalName: "Sample Health Services Corp.", dba: null, orgId: "demo-emp-3" },
    unions: [UA],
    units: [{ id: "u1", description: "Registered nurses (fictional)", proposedCount: null, countSource: null, countAsOf: null, eligibleVoters: null }],
    locations: [{ facility: null, city: "Testburg", state: "MI" }],
    representatives: [],
    filingDate: "2024-05-01", latestActivity: "2026-06-11",
    summary: "Older open filing (2024) with unit size not yet verified and employer counsel not yet verified. Demonstrates explicit unknowns. (Fictional demo case.)",
    docket: [{ date: "2024-05-01", kind: "procedural", description: "RC petition filed (fixture)", sourceUrl: null },
      { date: "2026-06-11", kind: "ruling", description: "Regional Director issued decision on unit scope (fixture)", sourceUrl: null }],
  }),
  c({
    caseNumber: "00-RC-900104", name: "Demo Retail Holdings", caseType: "RC",
    employer: { legalName: "Demo Retail Holdings", dba: "DemoMart", orgId: "demo-emp-4" },
    unions: [UA],
    units: [{ id: "u1", description: "Store associates (fictional)", proposedCount: 48, countSource: "Petition (fixture)", countAsOf: "2026-02-03", eligibleVoters: 46 }],
    locations: [{ facility: "Store 12", city: "Sampleton", state: "OH" }],
    representatives: [
      emp("demo-att-3", "Riley Former (fixture)", ORGS.firmB, "2026-02-05", "2026-03-15"),
      emp("demo-att-1", "Avery Placeholder (fixture)", ORGS.firmA, "2026-03-16"),
    ],
    status: "closed", filingDate: "2026-02-03", electionDate: "2026-03-10", closedDate: "2026-03-25", latestActivity: "2026-03-25",
    summary: "Change of counsel after the election: the outcome is attributed only to counsel of record on the election date. (Fictional demo case.)",
    docket: [{ date: "2026-03-10", kind: "tally", description: "Tally: majority against representation (fixture)", sourceUrl: null },
      { date: "2026-03-18", kind: "certification", description: "Certification of results issued (fixture)", sourceUrl: null }],
  }),
  c({
    caseNumber: "00-RC-900105", name: "Fictional Foods Co.", caseType: "RC",
    employer: { legalName: "Fictional Foods Co.", dba: null, orgId: "demo-emp-5" },
    unions: [UC],
    units: [{ id: "u1", description: "Production employees (fictional)", proposedCount: 77, countSource: "Petition (fixture)", countAsOf: "2026-04-01", eligibleVoters: null }],
    locations: [{ facility: null, city: "Demo City", state: "IN" }],
    representatives: [emp("demo-att-1", "Avery Placeholder (fixture)", ORGS.firmA, "2026-04-03")],
    status: "closed", filingDate: "2026-04-01", closedDate: "2026-04-28", latestActivity: "2026-04-28",
    summary: "Petition withdrawn before an election. Withdrawals are excluded from win/loss records. (Fictional demo case.)",
    docket: [{ date: "2026-04-28", kind: "procedural", description: "Petition withdrawn (fixture)", sourceUrl: null }],
  }),
  c({
    caseNumber: "00-RC-900106", name: "Example Transit Partners", caseType: "RC",
    employer: { legalName: "Example Transit Partners", dba: null, orgId: "demo-emp-6" },
    unions: [UB],
    units: [{ id: "u1", description: "Mechanics (fictional)", proposedCount: 23, countSource: "Petition (fixture)", countAsOf: "2026-09-09", eligibleVoters: 23 }],
    locations: [{ facility: "Garage A", city: "Fixtureville", state: "OH" }],
    representatives: [emp("demo-att-2", "Morgan Example (fixture)", ORGS.firmB, "2026-09-12")],
    filingDate: "2026-09-09", electionDate: "2026-11-05", latestActivity: "2026-11-05",
    summary: "Preliminary tally only — not certified. Shown in the provisional view, never in certified totals. (Fictional demo case.)",
    docket: [{ date: "2026-11-05", kind: "tally", description: "Tally of ballots issued; objections period open (fixture)", sourceUrl: null }],
  }),
  c({
    caseNumber: "00-RM-900201", name: "Placeholder Hospitality LLC", caseType: "RM",
    employer: { legalName: "Placeholder Hospitality LLC", dba: null, orgId: "demo-emp-7" },
    unions: [UC],
    units: [{ id: "u1", description: "Housekeeping staff (fictional)", proposedCount: 64, countSource: "Petition (fixture)", countAsOf: "2026-07-07", eligibleVoters: null }],
    locations: [{ facility: null, city: "Testburg", state: "MI" }],
    representatives: [emp("demo-att-1", "Avery Placeholder (fixture)", ORGS.firmA, "2026-07-07")],
    filingDate: "2026-07-07", latestActivity: "2026-08-01",
    summary: "Employer-filed (RM) petition. Not counted in RC records. (Fictional demo case.)",
  }),
  c({
    caseNumber: "00-RD-900301", name: "Sample Packaging Corp.", caseType: "RD",
    employer: { legalName: "Sample Packaging Corp.", dba: null, orgId: "demo-emp-8" },
    unions: [UA],
    units: [{ id: "u1", description: "Line workers (fictional)", proposedCount: 120, countSource: "Petition (fixture)", countAsOf: "2026-05-05", eligibleVoters: null }],
    locations: [{ facility: null, city: "Sampleton", state: "OH" }],
    filingDate: "2026-05-05", status: "unknown", latestActivity: null,
    summary: "Decertification petition. Source status unavailable, shown as 'status unknown'. (Fictional demo case.)",
  }),
  c({
    caseNumber: "00-CA-900401", name: "Example Fixture Manufacturing LLC", caseType: "CA",
    employer: { legalName: "Example Fixture Manufacturing LLC", dba: null, orgId: "demo-emp-1" },
    unions: [UA],
    locations: [{ facility: "Plant 2", city: "Sampleton", state: "OH" }],
    filingDate: "2026-10-28", latestActivity: "2026-10-28",
    summary: "Charge against employer. These are allegations under investigation, not findings. (Fictional demo case.)",
    docket: [{ date: "2026-10-28", kind: "allegation", description: "Charge filed alleging interference with protected activity (allegation; fixture)", sourceUrl: null }],
  }),
  c({
    caseNumber: "00-CA-900402", name: "Demo Software Inc.", caseType: "CA",
    employer: { legalName: "Demo Software Inc.", dba: null, orgId: "demo-emp-9" },
    unions: [], unionNotApplicable: "Charge filed by an individual employee; no union is a party.",
    locations: [{ facility: null, city: "Remote", state: "CA" }],
    filingDate: "2026-09-30", latestActivity: "2026-10-15",
    summary: "Individual charge; no union party. (Fictional demo case.)",
  }),
  c({
    caseNumber: "00-RC-900099", name: "Archive Example Works", caseType: "RC",
    employer: { legalName: "Archive Example Works", dba: null, orgId: "demo-emp-10" },
    unions: [UA],
    units: [{ id: "u1", description: "Assemblers (fictional)", proposedCount: 30, countSource: "Petition (fixture)", countAsOf: "2025-10-01", eligibleVoters: 30 }],
    locations: [{ facility: null, city: "Demo City", state: "PA" }],
    representatives: [emp("demo-att-1", "Avery Placeholder (fixture)", ORGS.firmA, "2025-10-03")],
    status: "closed", filingDate: "2025-10-01", electionDate: "2025-12-30", closedDate: "2026-01-12", latestActivity: "2026-01-12",
    summary: "Closed archive case. Election in 2025, certified 2025-12-31 late evening New York time (2026 in UTC) — counts toward 2025. (Fictional demo case.)",
  }),
];

export const ELECTIONS: ElectionResult[] = [
  // 900102 unit 1 — initially recorded as no-rep, then amended to certify Local 202.
  { resultId: "demo-r1", electionKey: "00-RC-900102:u1:1", caseNumber: "00-RC-900102", caseType: "RC", unitId: "u1",
    electionDate: "2026-09-25", certificationDate: "2026-10-28T16:00:00Z", resultType: "certified_no_representative",
    unionsOnBallot: [UB, UC], certifiedUnionLocalId: null, certifiedUnionParentId: null, supersedesResultId: null,
    recordedAt: "2026-10-28T16:00:00Z", sourceUrl: null, identityDisputed: false },
  { resultId: "demo-r2", electionKey: "00-RC-900102:u1:1", caseNumber: "00-RC-900102", caseType: "RC", unitId: "u1",
    electionDate: "2026-09-25", certificationDate: "2026-10-30T16:00:00Z", resultType: "certified_representative",
    unionsOnBallot: [UB, UC], certifiedUnionLocalId: "demo-local-b", certifiedUnionParentId: "demo-parent-a", supersedesResultId: "demo-r1",
    recordedAt: "2026-10-30T16:00:00Z", sourceUrl: null, identityDisputed: false },
  { resultId: "demo-r3", electionKey: "00-RC-900102:u2:1", caseNumber: "00-RC-900102", caseType: "RC", unitId: "u2",
    electionDate: "2026-09-25", certificationDate: "2026-10-30T16:00:00Z", resultType: "certified_no_representative",
    unionsOnBallot: [UB, UC], certifiedUnionLocalId: null, certifiedUnionParentId: null, supersedesResultId: null,
    recordedAt: "2026-10-30T16:00:00Z", sourceUrl: null, identityDisputed: false },
  { resultId: "demo-r4", electionKey: "00-RC-900104:u1:1", caseNumber: "00-RC-900104", caseType: "RC", unitId: "u1",
    electionDate: "2026-03-10", certificationDate: "2026-03-18T15:00:00Z", resultType: "certified_no_representative",
    unionsOnBallot: [UA], certifiedUnionLocalId: null, certifiedUnionParentId: null, supersedesResultId: null,
    recordedAt: "2026-03-18T15:00:00Z", sourceUrl: null, identityDisputed: false },
  { resultId: "demo-r5", electionKey: "00-RC-900105:u1:0", caseNumber: "00-RC-900105", caseType: "RC", unitId: "u1",
    electionDate: null, certificationDate: null, resultType: "withdrawn",
    unionsOnBallot: [UC], certifiedUnionLocalId: null, certifiedUnionParentId: null, supersedesResultId: null,
    recordedAt: "2026-04-28T15:00:00Z", sourceUrl: null, identityDisputed: false },
  { resultId: "demo-r6", electionKey: "00-RC-900106:u1:1", caseNumber: "00-RC-900106", caseType: "RC", unitId: "u1",
    electionDate: "2026-11-05", certificationDate: null, resultType: "provisional_tally",
    unionsOnBallot: [UB], certifiedUnionLocalId: null, certifiedUnionParentId: null, supersedesResultId: null,
    recordedAt: "2026-11-05T22:00:00Z", sourceUrl: null, identityDisputed: false },
  { resultId: "demo-r7", electionKey: "00-RC-900099:u1:1", caseNumber: "00-RC-900099", caseType: "RC", unitId: "u1",
    electionDate: "2025-12-30", certificationDate: "2026-01-01T03:30:00Z", resultType: "certified_representative",
    unionsOnBallot: [UA], certifiedUnionLocalId: "demo-local-a", certifiedUnionParentId: "demo-parent-a", supersedesResultId: null,
    recordedAt: "2026-01-01T03:30:00Z", sourceUrl: null, identityDisputed: false },
];

export const ARTICLES: Article[] = [
  {
    id: "demo-news-1", title: "DEMO: Sample regional office schedules election in fictional manufacturing case",
    summary: "Fictional placeholder item showing how a verified factual update linked to a case will appear. No real event is described.",
    category: "organizing", jurisdiction: "US (demo)", eventDate: "2026-11-20", publishedAt: "2026-11-21", verifiedAt: "2026-11-21T12:00:00Z",
    sources: [{ label: "Demo source (no real link)", url: "#demo" }], relevance: "Employers and counsel tracking election timelines.",
    relatedCaseNumbers: ["00-RC-900101"], verification: "verified", corrections: [], isDemo: true,
  },
  {
    id: "demo-news-2", title: "DEMO: Example analysis of a hypothetical board decision",
    summary: "Fictional placeholder showing how attributable firm analysis is labeled separately from verified facts.",
    category: "nlrb_decision", jurisdiction: "US (demo)", eventDate: "2026-11-10", publishedAt: "2026-11-12", verifiedAt: null,
    sources: [{ label: "Demo source (no real link)", url: "#demo" }], relevance: "HR leaders and labor counsel.",
    relatedCaseNumbers: [], verification: "analysis", corrections: [{ date: "2026-11-13", note: "Demo correction: clarified date (fixture)." }], isDemo: true,
  },
  {
    id: "demo-news-3", title: "DEMO: Unverified social post about a fictional case",
    summary: "Fictional placeholder showing how an unverified social claim is labeled. Social posts are leads, not proof, and never overwrite official docket facts.",
    category: "other", jurisdiction: "US (demo)", eventDate: null, publishedAt: "2026-11-25", verifiedAt: null,
    sources: [{ label: "Demo social post (no real link)", url: "#demo" }], relevance: "Discovery lead only.",
    relatedCaseNumbers: ["00-CA-900401"], verification: "social_claim", corrections: [], isDemo: true,
  },
];

export const LEGAL_ITEMS: LegalItem[] = [
  {
    id: "demo-bill-1", kind: "bill", officialId: "DEMO H.R. 0000", title: "Demo Workplace Example Act (fictional bill)",
    jurisdiction: "US", subjects: ["organizing"], sponsor: "Demo Sponsor (fictional)", introducedOn: "2026-02-01", enactedOn: null, effectiveOn: null,
    status: "Introduced (fictional)", latestAction: { date: "2026-02-01", text: "Referred to committee (fixture)" }, officialTextUrl: null,
    versions: [{ label: "Introduced", date: "2026-02-01", url: "#demo", current: true }], citations: [], audiences: ["Employers", "Labor counsel"],
    impact: "Placeholder. A proposed bill is not law.", related: [], statusEvents: [], verifiedAt: null, isDemo: true,
  },
  {
    id: "demo-reg-1", kind: "regulation", officialId: "DEMO 00 CFR 000", title: "Demo reporting rule (fictional regulation)",
    jurisdiction: "US", subjects: ["consultant_reporting"], sponsor: null, introducedOn: null, enactedOn: null, effectiveOn: "2026-07-01",
    status: "Effective, enjoined in one fictional district (demo)", latestAction: { date: "2026-08-15", text: "Preliminary injunction (fixture)" }, officialTextUrl: null,
    versions: [{ label: "Proposed rule", date: "2025-11-01", url: "#demo", current: false }, { label: "Final rule", date: "2026-04-01", url: "#demo", current: true }],
    citations: [], audiences: ["Labor relations consultants"], impact: "Placeholder. A regulation is not legislation.", related: ["demo-bill-1"],
    statusEvents: [{ date: "2026-08-15", type: "enjoined", note: "Geographically limited injunction (fixture)" }], verifiedAt: null, isDemo: true,
  },
  {
    id: "demo-oh-1", kind: "bill", officialId: "DEMO OH SB 000", title: "Demo Ohio employment example bill (fictional)",
    jurisdiction: "OH", subjects: ["wage_hour"], sponsor: "Demo Sponsor (fictional)", introducedOn: "2026-03-03", enactedOn: null, effectiveOn: null,
    status: "In committee (fictional)", latestAction: { date: "2026-03-10", text: "Hearing held (fixture)" }, officialTextUrl: null,
    versions: [{ label: "As introduced", date: "2026-03-03", url: "#demo", current: true }], citations: [], audiences: ["Ohio employers", "HR"],
    impact: "Placeholder.", related: [], statusEvents: [], verifiedAt: null, isDemo: true,
  },
];
