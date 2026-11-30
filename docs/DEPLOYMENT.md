# Setup & deployment checklist

**Status (2026-11-30):** deployed on Render (website `https://neo-campaign-portal.onrender.com` and background worker) with Supabase (project in us-east-2). Steps 1–5 below are done. The production runbook is docs/OPERATIONS.md. The steps stay here for rebuilding the setup or adding environments.

## 1. Supabase project (database, auth, storage)
1. Create a project at supabase.com (Free tier works for development; Pro is about $25/month and adds daily backups). Choose **East US (Ohio)**, the same area as the Render services.
2. Copy the **Session pooler** connection string (Connect → Session pooler, port 5432). Use it for `DATABASE_URL` everywhere.
   - Supabase's direct connection (`db.<ref>.supabase.co`) is IPv6-only unless the paid IPv4 add-on is enabled. Render connects over IPv4, so it needs the pooler. (Confirm this on Supabase's Connect screen.)
   - Don't use the transaction pooler (port 6543): the worker's queue needs a session connection.
   - Migrations run automatically on every Render deploy (`preDeployCommand`). To run them by hand:

   ```bash
   DATABASE_URL="<session pooler string>" npm run db:migrate
   ```

   Do **not** use `--with-local-shim` on Supabase.
3. **Auth → Providers → Email:** enable email + password and keep "Confirm email" on.
4. **Auth → URL Configuration:** Site URL = your public URL. Add `<site>/auth/confirm` to Redirect URLs.
5. **Auth → Email Templates:** point links at the token-hash route:
   - Confirm signup: `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email&next=/account/profile`
   - Reset password: `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery&next=/account/update-password`
6. **Auth → Multi-Factor:** enable TOTP (required for admins).
7. **Auth → SMTP:** configure a custom SMTP sender before launch. The built-in sender is heavily rate-limited.
8. Storage: migration `0002_storage.sql` creates the private `avatars` bucket and owner-only policies.

## 2. Environment variables
See `.env.example`. `SUPABASE_SERVICE_ROLE_KEY` and `DATABASE_URL` are server-only secrets. Set them in the hosting provider's encrypted settings, never in the repository.

## 3. Owner bootstrap (no default admin password exists)
1. The owner signs up on the site and verifies their email.
2. Run once: `DATABASE_URL=... npx tsx scripts/grant-role.mts owner@example.com admin`
3. The owner signs in and completes two-factor setup at `/account/mfa`. `/admin` requires it.
4. Grant editors the same way with role `editor`.

## 4. Load NLRB data
`/admin/import`: download NLRB Advanced Search → Election Results → CSV, preview, then import. Or, from a shell:
`DATABASE_URL=... npx tsx scripts/import-election-results.mts <file.csv>`. It takes about 15 seconds for 35,000 rows.

## 5. Hosting on Render (website + worker)
`render.yaml` defines both services as a Render Blueprint:

| Service | Type | Commands | Instance |
| --- | --- | --- | --- |
| `neo-campaign-portal` | web | build `npm ci && npm run build`, pre-deploy `npm run db:migrate`, start `npm run start`, health `/api/health` | default (0.5 CPU / 512 MB), always on |
| `neo-campaign-portal-worker` | background worker | build `npm ci`, pre-deploy `npm run db:migrate`, start `npm run worker` | default (0.5 CPU / 512 MB) |

**Cost:**
- Render: about $7/month per service, so about $14/month on the free Hobby workspace (the Pro workspace is $25/month plus compute).
- Supabase is separate.
- Prices were found by searching Render's site on 2026-11-29; render.com itself couldn't be opened from the build environment. Confirm them on render.com/pricing before applying.
- Free instances are deliberately not used. Workers have no free tier, and free web services sleep after 15 idle minutes and can't run pre-deploy migrations.

**Steps (owner):**
1. Merge `claude/quirky-davinci-7shm0x` into `main`. The Blueprint deploys `main`, which doesn't have the worker or `render.yaml` yet.
2. In Render, open **New → Blueprint**, connect the `NEO_CAMPAIGN_PORTAL` GitHub repository and select `render.yaml`.
3. Enter the secrets Render asks for (`sync: false`):

   | Service | Variable | Value |
   | --- | --- | --- |
   | web | `DATABASE_URL` | the Session pooler string |
   | web | `NEXT_PUBLIC_SITE_URL` | `https://neo-campaign-portal.onrender.com` until a custom domain exists |
   | web | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | from Supabase → Project Settings → API |
   | worker | `DATABASE_URL` | the same Session pooler string |
   | worker | `CONGRESS_API_KEY` | the Congress.gov key |

   `RATE_LIMIT_SALT` is generated automatically. `EMBED_ALLOWED_ORIGINS` defaults to the company website.
4. Apply. Both services build, and each pre-deploy step runs migrations. A lock makes concurrent runs safe: tested, one applies and the other waits.
5. Check:
   - `https://<web>/api/health` returns `{"ok":true,"database":"ok"}`.
   - The worker's Render log shows `worker.started` with `congress-bills` among its active jobs.
   - `/admin` shows "Worker running".
6. Set Supabase **Auth → URL Configuration** to the Render URL (section 1, step 4).
7. Run the one-time Congress bootstrap from the worker's **Shell** tab (docs/SOURCES/congress-api.md):

```bash
npm run job -- congress-bills --congress 119 --budget 18000
```

   Then run it again with `--congress 118`.
8. **Optional custom domain** (for example `portal.neoconsultinggroup.org`): web service → Settings → Custom Domains, add the DNS record Render shows, then update `NEXT_PUBLIC_SITE_URL` and Supabase's Site URL.

**Notes:**
- Node 22 is pinned through `.node-version` and `engines`. Render sets `PORT`, and `next start` listens on it.
- On deploy or restart Render sends SIGTERM. The worker finishes or releases its job within 20 s and removes its heartbeat. An interrupted sync resumes from its checkpoint.
- Rate limiting is in-memory per instance. With more than one web instance, move it to Postgres or Redis.
- Pushes to `main` redeploy both services automatically.

## 6. Backups & recovery
Supabase Pro includes daily backups (7-day retention). Before launch, restore one into a scratch project and run `npm run test:db` against it to confirm recovery works.
