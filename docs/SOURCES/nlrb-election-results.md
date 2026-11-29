# Source contract: NLRB "Election Results" CSV export

**Origin:** nlrb.gov Advanced Search → Election Results → Download (owner-supplied file, downloaded 2026-11-29 03:33 ET).
**Connector:** `ingestion/connectors/nlrb/electionResultsCsv.ts`. **Dry run:** `npx tsx scripts/nlrb-elections-report.mts <file.csv> [year]`.

## Columns (exactly 31; any change aborts the import as schema drift)
Region, Case Number, Case Name, Status, Date Filed, Date Closed, Reason Closed, City, States & Territories, Unit ID,
Ballot Type, Tally Type, Tally Date, No of Eligible Voters, Void Ballots, Labor Union1–3 with Votes for Labor Union1–3,
Votes Against, Total Ballots Counted, Runoff Required, Challenged Ballots, Challenges are Determinative, Union to Certify,
Voting Unit (Unit A–D). Dates are MM/DD/YYYY. Unit descriptions may span several lines inside quotes.

## Profile of the sample (35,589 rows, 33,195 cases, tallies 1994–2026)
- Case types: RC 30,309 · RD 4,118 · RM 772 · UD 388 · UC 2. Status: Closed 35,217 · Open 372.
- **No certification-date column.** Records use the case closing date on a certification-type closing as the date basis. This is disclosed next to every record.
- **No attorney or law-firm data**, and no proposed unit size (only eligible voters). Lawyer records need a separate counsel source.
- **"Union to Certify" is not the certified outcome.** It is filled on 204 open cases and disagrees with the official close reason in ~1,800 latest tallies.
- **Close reason is case-level**, so it can't be split per unit in multi-unit cases.
- 37 exact duplicate rows; 89 conflicting duplicate groups; 85–90 rows with a tally date after the closing date; one tally dated in the future.
- 15,156 distinct union name strings. Local/parent are derived from the name text and marked unverified; aliases merge only after admin approval.

## Classification (latest tally per case + unit; earlier tallies are superseded)
| Result | Rule |
| --- | --- |
| certified_representative | Closed, reason "Certific. of Representative", Union to Certify names a union on the ballot, and the tally doesn't show that union losing the majority |
| certified_no_representative | Closed, reason "Certification of Results", Union to Certify blank, and no union majority in the tally |
| withdrawn / dismissed / settled | Close reason Withdrawal* / Dismissal* / other non-election closing |
| provisional_tally | Open case with a tally, or an earlier tally superseded by a rerun/runoff |
| needs_review | Signals disagree, multi-unit case, union not on ballot, conflicting duplicates, tally after close, amended certification, missing or invalid date |

Dry-run result on the sample: 19,933 certified representative · 8,781 certified no representative · 3,849 needs review · 2,330 provisional · 582 withdrawn · 68 dismissed · 9 other.

## Limits & acquisition
- Exports are capped at 100,000 rows. Larger pulls must be split by date range and the row counts reconciled.
- Automated download through the site's export endpoint has not been exercised (it was blocked in this environment). Until it is verified and permitted, files come in through the admin CSV import, which runs this same connector.
