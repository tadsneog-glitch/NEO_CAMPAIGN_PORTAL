import { describe, expect, it } from "vitest";
import { describeDatabaseUrl, formatDbUrlDescription } from "@/lib/db/describeUrl";

describe("describeDatabaseUrl", () => {
  it("accepts a Session pooler string and never prints the password", () => {
    const d = describeDatabaseUrl("postgresql://postgres.abcdefghijklmnopqrst:Harbor7Lantern42@aws-0-us-east-2.pooler.supabase.com:5432/postgres");
    expect(d).toMatchObject({ ok: true, user: "postgres.abcdefghijklmnopqrst", port: "5432", passwordLength: 16, passwordHasSymbols: false });
    expect(formatDbUrlDescription(d)).not.toContain("Harbor7Lantern42");
  });
  it.each([
    ["postgresql://postgres.x:[YOUR-PASSWORD]@aws-0-us-east-2.pooler.supabase.com:5432/postgres", /placeholder/],
    ["postgresql://postgres:pw@db.abc.supabase.co:5432/postgres", /direct connection/],
    ["postgresql://postgres.x:pw@aws-0-us-east-2.pooler.supabase.com:6543/postgres", /6543/],
    ["postgresql://postgres:pw@aws-0-us-east-2.pooler.supabase.com:5432/postgres", /postgres\.<project-id>/],
    [" postgresql://postgres.x:pw@aws-0-us-east-2.pooler.supabase.com:5432/postgres\n", /spaces/],
    ['"postgresql://postgres.x:pw@aws-0-us-east-2.pooler.supabase.com:5432/postgres"', /quotes/],
    ["postgresql://postgres.x:p@ss#1@aws-0-us-east-2.pooler.supabase.com:5432/postgres", /not a valid URL|PROBLEMS/],
    ["", /empty/],
  ])("flags %s", (url, re) => {
    expect(formatDbUrlDescription(describeDatabaseUrl(url))).toMatch(re);
  });
});
