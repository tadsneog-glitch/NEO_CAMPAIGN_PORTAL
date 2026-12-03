/**
 * Public read-model types. Nothing here may hold private member data,
 * bookmarks, or admin notes. A missing value is `null`, never 0 or "".
 */

export type CaseCategory = "representation" | "ulp" | "other";
/** NLRB case-type codes. R-cases: RC, RM, RD, UD, UC, AC. ULP: CA, CB, CC, CD, CE, CG, CP. */
export type CaseType = string;
/** Official status as reported by the source. Never inferred from absence. */
export type CaseStatus = "open" | "closed" | "unknown";

export interface Organization {
  id: string;
  name: string;
  kind: "employer" | "union_local" | "union_parent" | "law_firm";
}

export interface UnionParty {
  local: Organization | null;
  parent: Organization | null;
  verified: boolean;
}

export interface BargainingUnit {
  id: string;
  description: string | null;
  /** Proposed bargaining-unit size (NOT company headcount). */
  proposedCount: number | null;
  countSource: string | null;
  countAsOf: string | null; // ISO date
  eligibleVoters: number | null;
}

export interface Location {
  facility: string | null;
  city: string | null;
  state: string | null;
}

export type PartyRole = "employer" | "union" | "petitioner" | "other";

/** A dated appearance of counsel. Current counsel is not counsel for earlier outcomes. */
export interface RepresentationAssignment {
  attorneyId: string | null;
  attorneyName: string | null;
  firm: Organization | null;
  partyRole: PartyRole;
  appearedOn: string; // ISO date
  withdrewOn: string | null; // ISO date
  verified: boolean;
  source: string;
}

export type DocketKind = "procedural" | "allegation" | "ruling" | "tally" | "certification";

export interface DocketEvent {
  date: string;
  kind: DocketKind;
  description: string;
  sourceUrl: string | null;
}

export interface CaseDocument {
  title: string;
  date: string | null;
  url: string;
}

export interface NlrbCase {
  caseNumber: string;
  name: string;
  caseType: CaseType;
  category: CaseCategory;
  status: CaseStatus;
  /** The source's own status wording when it adds detail, e.g. "Open - Blocked". */
  statusDetail?: string | null;
  employer: { legalName: string | null; dba: string | null; orgId: string | null };
  unions: UnionParty[];
  /** Required explanation when `unions` is empty. */
  unionNotApplicable: string | null;
  units: BargainingUnit[];
  companyHeadcount: { value: number; source: string } | null;
  /**
   * Unfair labor practice charges only: "Number of workers employed" as stated on the
   * charge (the case-search "No. of Employees" column). The charging party's own figure,
   * not verified, possibly one establishment; never a bargaining unit or company headcount.
   */
  /** When the portal last read this case's NLRB page successfully (counsel and parties come from there). */
  casePageCheckedAt?: string | null;
  chargeWorkersEmployed?: { value: number; source: string; asOf: string | null } | null;
  locations: Location[];
  region: { number: string; name: string } | null;
  representatives: RepresentationAssignment[];
  filingDate: string | null;
  electionDate: string | null;
  closedDate: string | null;
  latestActivity: string | null;
  sourceUrl: string | null;
  sourceVerifiedAt: string | null; // ISO timestamp
  portalRefreshedAt: string | null; // ISO timestamp
  summary: string | null;
  docket: DocketEvent[];
  documents: CaseDocument[];
  relatedArticleIds: string[];
  /** True for development fixtures. Fixtures are never verified production data. */
  isDemo: boolean;
}

export type ResultType =
  | "certified_representative" // union certified
  | "certified_no_representative"
  | "provisional_tally"
  | "challenged"
  | "rerun_ordered"
  | "runoff_ordered"
  | "withdrawn"
  | "dismissed"
  | "settled"
  | "pending"
  /** Source signals conflict or are ambiguous; held for editorial review, never counted. */
  | "needs_review";

/** One recorded outcome. Many records may exist per canonical election; latest non-superseded wins. */
export interface ElectionResult {
  resultId: string;
  /** Canonical identity: case + unit + election sequence (rerun/runoff increments the sequence). */
  electionKey: string;
  caseNumber: string;
  caseType: CaseType;
  unitId: string;
  electionDate: string | null;
  certificationDate: string | null; // ISO timestamp (UTC)
  resultType: ResultType;
  unionsOnBallot: UnionParty[];
  /** Org id of the certified local (or parent if no local) when resultType = certified_representative. */
  certifiedUnionLocalId: string | null;
  certifiedUnionParentId: string | null;
  supersedesResultId: string | null;
  recordedAt: string; // ISO timestamp
  sourceUrl: string | null;
  identityDisputed: boolean;
}

export type ArticleCategory =
  | "nlrb_decision"
  | "court_decision"
  | "organizing"
  | "bargaining"
  | "wage_hour"
  | "regulation"
  | "consultant_reporting"
  | "agency_announcement"
  | "guidance"
  | "other";

export interface Article {
  id: string;
  title: string;
  summary: string;
  category: ArticleCategory;
  jurisdiction: string;
  eventDate: string | null;
  publishedAt: string | null;
  verifiedAt: string | null;
  sources: { label: string; url: string }[];
  relevance: string;
  relatedCaseNumbers: string[];
  verification: "verified" | "unverified" | "analysis" | "social_claim" | "in_review";
  corrections: { date: string; note: string }[];
  isDemo: boolean;
}

export type LegalItemKind = "bill" | "enacted_law" | "regulation" | "agency_guidance" | "decision";

export interface LegalItem {
  id: string;
  kind: LegalItemKind;
  officialId: string;
  title: string;
  jurisdiction: string; // "US" or state code
  subjects: string[];
  sponsor: string | null;
  introducedOn: string | null;
  enactedOn: string | null;
  effectiveOn: string | null;
  status: string;
  latestAction: { date: string; text: string } | null;
  officialTextUrl: string | null;
  versions: { label: string; date: string; url: string; current: boolean }[];
  citations: string[];
  audiences: string[];
  impact: string | null;
  related: string[];
  statusEvents: { date: string; type: "amended" | "repealed" | "expired" | "superseded" | "enjoined" | "stayed" | "other"; note: string }[];
  verifiedAt: string | null;
  isDemo: boolean;
}

export interface SourceHealth {
  id: string;
  name: string;
  url: string;
  state: "active" | "inactive_no_credentials" | "inactive_not_built" | "degraded" | "failing";
  lastAttemptedAt: string | null;
  lastSucceededAt: string | null;
  dataAsOf: string | null;
  cadence: string;
  coverage: string;
  setupPath: string | null;
}
