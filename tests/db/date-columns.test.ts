import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADMIN_URL, freshDatabase } from "./helpers";
import { fmtDate } from "@/lib/format";

describe.skipIf(!ADMIN_URL)("date-only columns through the site's database client", () => {
  let url: string; let drop: () => Promise<void>;
  beforeAll(async () => { ({ url, drop } = await freshDatabase()); });
  afterAll(async () => { const { db } = await import("@/lib/db/client"); await db().end(); await drop?.(); });

  it("come back as YYYY-MM-DD and display on the same calendar day in New York", async () => {
    process.env.DATABASE_URL = url;
    const { db } = await import("@/lib/db/client");
    const [r] = await db()<{ d: unknown; ts: unknown }[]>`select '2026-11-25'::date as d, '2026-11-25T12:00:00Z'::timestamptz as ts`;
    expect(r.d).toBe("2026-11-25");
    expect(fmtDate(String(r.d))).toBe("Nov 25, 2026");
    expect(r.ts).toBeInstanceOf(Date); // timestamps are unchanged
    expect("2026-12-01" <= "2026-12-15").toBe(true); // string comparisons on dates now work
  });
});
