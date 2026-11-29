# NEO CAMPAIGN PORTAL

Public NLRB campaign intelligence portal for NEO Consulting Group (North Eastern Ohio Group LLC).
The full specification is in [`CLAUDE.md`](CLAUDE.md). Status and next steps are in [`docs/PROGRESS.md`](docs/PROGRESS.md).

> **Current state: development build with fictional demo data.** No real NLRB data is connected and nothing is deployed.
> Every page shows a DEMO banner while fixtures are served.

## Run locally
Requires Node.js 22+.

```bash
npm install
cp .env.example .env.local
npm run dev          # http://localhost:3000
```

## Checks
```bash
npm run check        # typecheck + lint + unit tests
npm run build        # production build
```

## Layout
| Path | Purpose |
| --- | --- |
| `app/(site)/` | Public pages: dashboard, cases, case detail, record drilldowns, news, legislation, methodology, account, contact, corrections |
| `app/embed/` | Frameable public widget (only `/embed/*` may be framed) |
| `app/api/cases.csv` | Public CSV export (formula-injection-safe) |
| `lib/config/brand.ts` | Company identity, contact details, colors (single source) |
| `lib/records/methodology.ts` | Win/loss record calculation (pure, tested) |
| `lib/data/` | Query parsing, repository, demo fixtures, source register |
| `tests/` | Vitest unit tests |
| `docs/` | Architecture, source assessment, methodology, progress log |
