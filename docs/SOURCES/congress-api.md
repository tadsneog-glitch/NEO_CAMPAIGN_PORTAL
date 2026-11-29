# Source contract: Congress.gov API (federal bills)

Connector: `ingestion/connectors/congress/` · Job: `ingestion/jobs/syncCongressBills.ts` · Scheduled as `congress-bills`.

## Access (verified live 2026-11-29)
- Base URL `https://api.congress.gov/v3`. Free key from https://api.congress.gov/sign-up/ (an api.data.gov key).
- The key is sent in the `X-Api-Key` header (api.data.gov gateway convention; the Congress.gov README documents only the `api_key` query parameter, and the header works). Keys never go in URLs or logs.
- Rate limit: documented as 5,000 requests/hour. The key tested here reported `X-RateLimit-Limit: 20000`. The connector throttles to `CONGRESS_REQUESTS_PER_HOUR` (default 4,500) and stops each run after `CONGRESS_RUN_BUDGET` requests (default 1,500).
- A wrong key returns `403 API_KEY_INVALID`. The run fails without retrying and leaves the stored data unchanged.

## Endpoints used and shapes confirmed against live responses
| Call | Fields relied on |
| --- | --- |
| `GET /bill/{congress}?sort=updateDate asc&fromDateTime=…Z&toDateTime=…Z&offset&limit≤250` | `bills[]` {congress, type, number, title, updateDate (date only in list), url, latestAction{actionDate,text}}; `pagination` {count, next} |
| `GET /bill/{congress}/{type}/{number}` | `bill` {title, introducedDate, updateDate (full timestamp), policyArea{name}, sponsors[]{fullName}, laws[]{number,type} (absent when none), latestAction, textVersions{count,url}} |
| `GET /bill/{congress}/{type}/{number}/text` | `textVersions[]` {type, date, formats[]{type ("Formatted Text"/"PDF"/"Formatted XML"), url}} |

Confirmed examples: H.R. 20 and S. 852 (PRO Act, 119th Congress) both have policy area `Labor and Employment`. H.R. 1 (119th) lists `laws: [{"number":"119-21","type":"Public Law"}]`. The 119th Congress listed 20,228 bills on 2026-11-29.

Every response is validated with zod. If a field we depend on is missing, that is **schema drift**: the run fails, the page is not written, and the checkpoint stays where it was.

## What is ingested
- Partitions: the Congress in session and the previous one (119 and 118 on this date). Older Congresses can be added with `--congress N`.
- Relevance:
  - Policy area `Labor and Employment` (the official CRS classification) is published automatically. Only factual fields are published; impact analysis waits for editorial review.
  - Title keyword matches (NLRA/NLRB, collective bargaining, right-to-work, FLSA/overtime/minimum wage, worker classification, OSHA) are stored **unpublished** and queued as review items.
  - A bill that later stops matching is kept unchanged and flagged for review. It is never deleted or unpublished automatically.
- Status comes only from official fields:
  - `Became Public Law 119-21` only when `laws` lists the law.
  - Otherwise, `Pending in Congress (not enacted)` for the current Congress, or `Not enacted in the 118th Congress` for earlier ones.
  - Action text such as "Became Public Law" is never parsed into a status.
- Text versions are kept only when their URL is on `https://www.congress.gov/`. Versions are ordered by date and the latest is marked current.
- Raw detail JSON is stored in `legal_items.raw`. `source_hash` covers the normalized fields, so a change that touches only raw fields does not count as an update.

## Incremental logic
- Windows are `[previous completedThrough − 2 h, run start]`. Pages overlap by 10 items, and replays are idempotent. A budget stop commits the finished part of a page and saves `offset`; the next run resumes the same window.
- Bootstrap (no checkpoint) lists the whole Congress. An empty bootstrap is refused.
- **Bootstrap cost:** about one detail request per bill, roughly 20,000 for the 119th Congress plus about as many for the 118th, plus one text request per relevant bill. At the default budget that takes about 14 scheduled runs per Congress (about 3.5 days). To finish faster, run once by hand from the worker host:

```bash
npm run job -- congress-bills --congress 119 --budget 18000
```

Then run the same command with `--congress 118`. Keep `--budget` under the key's hourly limit, or the throttle will pause the run.

## Coverage disclosure
Federal bills only. Enacted-law text, regulations (Federal Register/eCFR), agency guidance, decisions and state legislation are separate connectors and are not built yet. The relevance rule is a disclosed heuristic, not a complete catalog of every bill affecting employers.

## Sandbox note
Node's built-in `fetch` ignores `HTTPS_PROXY` unless `NODE_USE_ENV_PROXY=1` is set. That matters only in proxied development sandboxes; production hosts call the API directly.
