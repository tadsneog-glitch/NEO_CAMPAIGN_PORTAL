/**
 * Grant or revoke a staff role. Used once to bootstrap the owner as admin
 * (there is no default admin account or password), then for staff changes.
 * The person must already have signed up and verified their email.
 *   DATABASE_URL=... npx tsx scripts/grant-role.mts <email> <editor|admin> [--revoke]
 */
import postgres from "postgres";

const [email, role] = process.argv.slice(2);
const revoke = process.argv.includes("--revoke");
if (!process.env.DATABASE_URL || !email || !["editor", "admin"].includes(role)) {
  console.error("usage: DATABASE_URL=... tsx scripts/grant-role.mts <email> <editor|admin> [--revoke]"); process.exit(2);
}
const sql = postgres(process.env.DATABASE_URL, { max: 1, onnotice: () => {} });
const [u] = await sql<{ id: string }[]>`select id from auth.users where lower(email) = lower(${email})`;
if (!u) { console.error(`No account for ${email}. Sign up and verify the email first.`); await sql.end(); process.exit(1); }
if (revoke) await sql`delete from user_roles where user_id = ${u.id} and role = ${role}`;
else await sql`insert into user_roles (user_id, role) values (${u.id}, ${role}) on conflict do nothing`;
await sql`insert into audit_events (actor, action, target, detail) values (null, ${revoke ? "role.revoke" : "role.grant"}, ${`user:${u.id}`}, ${sql.json({ role, via: "cli" })})`;
console.log(`${revoke ? "Revoked" : "Granted"} ${role} for ${email}.${role === "admin" && !revoke ? " They must set up two-factor at /account/mfa before using /admin." : ""}`);
await sql.end();
