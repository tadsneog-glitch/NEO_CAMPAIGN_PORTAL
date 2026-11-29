# Setup & deployment checklist

Nothing is deployed yet. These are the steps once the owner authorizes accounts and costs.

## 1. Supabase project (database, auth, storage)
1. Create a project at supabase.com (Free tier works for development; Pro is about $25/month and adds daily backups). Choose a US region.
2. Apply migrations with the **direct** connection string (Project Settings → Database):
   ```bash
   DATABASE_URL="postgresql://postgres:<password>@db.<ref>.supabase.co:5432/postgres" npm run db:migrate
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

## 5. Hosting (not yet chosen; needs owner decision)
- Web app: Vercel (Hobby is free for non-commercial use; Pro is about $20/user/month) or any Node 22 host.
- Scheduled worker (`npm run worker`, built): Railway, Render or Fly.io, from about $5–10/month. Needs `DATABASE_URL` (session connection, not the transaction pooler) and `CONGRESS_API_KEY`. See docs/OPERATIONS.md.
- Rate limiting is in-memory per instance. With more than one instance, move it to Postgres or Redis.

## 6. Backups & recovery
Supabase Pro includes daily backups (7-day retention). Before launch, restore one into a scratch project and run `npm run test:db` against it to confirm recovery works.
