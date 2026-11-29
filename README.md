# NEO CAMPAIGN PORTAL

Public NLRB campaign intelligence portal for NEO Consulting Group (North Eastern Ohio Group LLC).
The full specification is in [`CLAUDE.md`](CLAUDE.md). Status and next steps are in [`docs/PROGRESS.md`](docs/PROGRESS.md).

> **Current state:** runs on real NLRB election data when `DATABASE_URL` points at a loaded database, and on clearly labelled demo fixtures (with a DEMO banner) when it doesn't. Nothing is deployed. See [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md).

## Run locally
Requires Node.js 22+.

```bash
npm install
cp .env.example .env.local
npm run dev          # http://localhost:3000
```

## Local database (optional)
```bash
createdb neo_dev
DATABASE_URL=postgres://localhost/neo_dev npx tsx scripts/migrate.mts --with-local-shim   # shim = local stand-in for Supabase auth/storage
DATABASE_URL=postgres://localhost/neo_dev npx tsx scripts/import-election-results.mts <nlrb-election-results.csv>
```

## Checks
```bash
npm run check        # typecheck + lint + unit tests
npm run test:db      # database tests (needs a throwaway Postgres; TEST_DATABASE_ADMIN_URL)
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
| `db/migrations/` | SQL schema, RLS policies, storage policies, indexes |
| `ingestion/` | Source connectors and import/reprocess jobs |
| `app/(site)/account`, `app/(site)/admin` | Member accounts and staff workspace |
| `scripts/` | Migrate, import, dry-run report, grant role |
| `tests/` | Vitest unit tests; `tests/db/` runs against real Postgres |
| `docs/` | Architecture, source assessment, methodology, progress log |
