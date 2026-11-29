import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import { ADMIN_URL, as, freshDatabase } from "./helpers";

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const EDITOR = "00000000-0000-4000-8000-0000000000ed";

describe.skipIf(!ADMIN_URL)("row-level security", () => {
  let sql: postgres.Sql; let drop: () => Promise<void>;
  beforeAll(async () => {
    ({ sql, drop } = await freshDatabase());
    await sql`insert into auth.users (id, email) values (${A}, 'a@example.test'), (${B}, 'b@example.test'), (${EDITOR}, 'e@example.test')`;
    await sql`insert into user_roles (user_id, role) values (${EDITOR}, 'editor')`;
    await sql`insert into cases (case_number, name, case_type, category, status) values ('00-RC-000001', 'Demo', 'RC', 'representation', 'open')`;
    await sql`insert into profiles (user_id, full_name) values (${A}, 'Alice'), (${B}, 'Bob')`;
    await sql`insert into bookmarks (user_id, item_type, item_id) values (${A}, 'case', '00-RC-000001')`;
    await sql`insert into articles (id, title, summary, category, jurisdiction, verification, published) values
      ('pub', 'P', 'S', 'other', 'US', 'verified', true), ('draft', 'D', 'S', 'other', 'US', 'analysis', false)`;
    await sql`insert into review_items (kind, ref, reason) values ('election_result', 'x', 'signals_disagree')`;
    await sql`insert into storage.objects (bucket_id, name, owner) values ('avatars', ${A + "/p.webp"}, ${A})`;
  });
  afterAll(async () => { await drop?.(); });

  it("guests can read public cases but not unpublished articles", async () => {
    const r = await as(sql, "anon", null, async (tx) => ({
      cases: await tx`select case_number from cases`,
      articles: await tx`select id from articles`,
    }));
    expect(r.cases).toHaveLength(1);
    expect(r.articles.map((a) => a.id)).toEqual(["pub"]);
  });

  it("guests cannot write public data or read private/staff tables", async () => {
    await expect(as(sql, "anon", null, (tx) => tx`insert into cases (case_number, name, case_type, category) values ('00-RC-000002','x','RC','representation')`)).rejects.toThrow();
    expect(await as(sql, "anon", null, (tx) => tx`select * from profiles`.catch(() => []))).toHaveLength(0);
    await expect(as(sql, "anon", null, (tx) => tx`select * from review_items`)).rejects.toThrow(/permission denied/);
  });

  it("members see only their own profile and bookmarks", async () => {
    const r = await as(sql, "authenticated", B, async (tx) => ({
      profiles: await tx`select user_id from profiles`,
      bookmarks: await tx`select * from bookmarks`,
      updated: await tx`update profiles set full_name = 'hacked' where user_id = ${A} returning 1`,
    }));
    expect(r.profiles.map((p) => p.user_id)).toEqual([B]);
    expect(r.bookmarks).toHaveLength(0);
    expect(r.updated).toHaveLength(0);
  });

  it("a member cannot create rows owned by someone else", async () => {
    await expect(as(sql, "authenticated", B, (tx) => tx`insert into bookmarks (user_id, item_type, item_id) values (${A}, 'case', 'x')`)).rejects.toThrow(/row-level security/);
  });

  it("members cannot grant themselves roles or write public data", async () => {
    await expect(as(sql, "authenticated", A, (tx) => tx`insert into user_roles (user_id, role) values (${A}, 'admin')`)).rejects.toThrow(/row-level security/);
    const r = await as(sql, "authenticated", A, (tx) => tx`update cases set status = 'closed' returning 1`);
    expect(r).toHaveLength(0);
  });

  it("editors can work the review queue but cannot see member profiles", async () => {
    const r = await as(sql, "authenticated", EDITOR, async (tx) => ({
      review: await tx`select id from review_items`,
      profiles: await tx`select user_id from profiles`,
      drafts: await tx`select id from articles where not published`,
    }));
    expect(r.review).toHaveLength(1);
    expect(r.profiles).toHaveLength(0);
    expect(r.drafts).toHaveLength(1);
  });

  it("anyone may submit a correction report, but only staff can read them", async () => {
    await as(sql, "anon", null, (tx) => tx`insert into correction_reports (item, message) values ('case:00-RC-000001', 'The union name is misspelled.')`);
    await sql`insert into correction_reports (item, message) values ('case:00-RC-000001', 'Persisted report text')`;
    expect(await as(sql, "anon", null, (tx) => tx`select 1 from correction_reports`.catch(() => []))).toHaveLength(0);
    expect(await as(sql, "authenticated", EDITOR, (tx) => tx`select 1 from correction_reports`)).toHaveLength(1);
  });

  it("profile photos are owner-only in storage", async () => {
    expect(await as(sql, "authenticated", B, (tx) => tx`select name from storage.objects`)).toHaveLength(0);
    expect(await as(sql, "authenticated", A, (tx) => tx`select name from storage.objects`)).toHaveLength(1);
    await expect(as(sql, "authenticated", B, (tx) => tx`insert into storage.objects (bucket_id, name, owner) values ('avatars', ${A + "/evil.webp"}, ${B})`)).rejects.toThrow(/row-level security/);
    expect(await as(sql, "authenticated", B, (tx) => tx`delete from storage.objects returning 1`)).toHaveLength(0);
  });

  it("completed_at is computed by the database, not trusted from the client", async () => {
    const r = await as(sql, "authenticated", A, async (tx) => {
      const inc = await tx`update profiles set completed_at = now() where user_id = ${A} returning completed_at`;
      const done = await tx`update profiles set job_role = 'hr', organization = 'Acme', country = 'US', state = 'OH', interests = '{organizing}'
        where user_id = ${A} returning completed_at`;
      return { inc: inc[0].completed_at, done: done[0].completed_at };
    });
    expect(r.inc).toBeNull();
    expect(r.done).not.toBeNull();
  });

  it("deleting an auth user cascades to all private data", async () => {
    await sql`delete from auth.users where id = ${B}`;
    expect(await sql`select 1 from profiles where user_id = ${B}`).toHaveLength(0);
  });
});
