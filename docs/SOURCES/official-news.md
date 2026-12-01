# Source contract: official news (NLRB RSS feeds and the Federal Register)

**Connector:** `ingestion/connectors/news/officialFeeds.ts`. **Job:** `ingestion/jobs/syncNews.ts`, worker job `news-sync`, every 2 hours at minute 41 (America/New_York). Items appear on **Labor Law & Current Events**.

## Sources (checked 2026-12-01)
| Source | Endpoint | Used for | Category in the portal |
| --- | --- | --- | --- |
| NLRB press releases | `https://www.nlrb.gov/rss/rssPressReleases.xml` | Agency announcements | Agency announcements |
| NLRB announcements | `…/rssAnnouncements.xml` | Settlements and appointments | Agency announcements |
| NLRB Board decisions | `…/rssBoardDecisions.xml` | Decisions (case number and party) | NLRB decisions |
| NLRB ALJ decisions | `…/rssJudgesDecisions.xml` | Judges' decisions (party; case number when given) | NLRB decisions |
| NLRB appellate court | `…/rssAppellateCourt.xml` | Court of appeals decisions in NLRB cases | Court decisions |
| NLRB GC memos | `…/rssGCMemos.xml` | General Counsel memoranda | Agency guidance (memos) |
| Federal Register API v1 | `https://www.federalregister.gov/api/v1/documents.json` | **Rules and proposed rules** from the NLRB, Wage and Hour Division, OLMS, OSHA and EEOC (last 45 days per run, paginated) | Regulation; Wage & hour (WHD); Consultant reporting (OLMS) |

- **NLRB feeds** come from `https://www.nlrb.gov/resources/rss-feeds`. They're RSS 2.0, and each shows its **10 most recent** items.
- **Not used:**
  - NLRB regional and weekly-summary feeds, operations-management (OM) memos and advice memos. They could be added later.
  - Federal Register notices. These are mostly administrative, such as NLRB Privacy Act system-of-records notices.
- **The DOL newsroom (www.dol.gov)** answers automated requests with "Access Denied" (Akamai), so it is **not** used, and we don't work around it. DOL rules arrive through the Federal Register.
- **The Federal Register** once answered this build sandbox with "Your IP address has been blocked" and later worked again. The job treats such a response as a failure of that source only.

## Publishing rules
- **What's published.** These are official government records (public domain), published automatically as **verified facts**, as CLAUDE.md allows for routine verified factual updates.
- **Summaries.** The agency's own text, with markup stripped and shortened. Decisions are listed only as "issued … in case …"; outcomes are never characterised, and readers are pointed to the decision.
- **Relevance notes are fixed and factual per type.** For example:
  - an ALJ decision "is not Board precedent";
  - a proposed rule "is not in effect";
  - GC memos "are guidance, not law".

  No generated analysis is produced. Tailored "why it matters" analysis would need an AI service and editorial review (owner decision).
- **Case links.** Case numbers found in an item link to `/cases/<number>` only when the portal has that case.
- **Dates** are Eastern calendar dates of the official publication (an item posted 7 p.m. ET on Nov 20 is dated Nov 20).

## Safeguards
- **Untrusted text.** Retrieved text is treated as untrusted: tags stripped, entities decoded, lengths capped. Links must be `https` on `nlrb.gov` or `www.federalregister.gov`.
- **Format drift.** A feed that isn't RSS or JSON, or an item missing required fields, is format drift. That source fails, and the others continue.
- **Empty feeds and removals.** An empty feed counts as a failure, not a removal. Items are never deleted or unpublished because a feed stopped listing them.
- **Repeat-safe.** Upserts are keyed by source and external id (RSS guid or FR document number). An item that appears in two NLRB feeds keeps its first version. Replays change nothing (tested).
- **Lease:** `sync:news`.

## Live check (2026-12-01, local database)
- **NLRB:** 60 items.
- **Federal Register:** 5 rules and proposed rules in the last 4 months, including the WHD independent-contractor final rule (2026-11-23) and NLRB "Rules and Regulations, Series 8" (2026-11-10).
- **Case links:** Board decisions linked to their cases, for example 29-RC-384320.
