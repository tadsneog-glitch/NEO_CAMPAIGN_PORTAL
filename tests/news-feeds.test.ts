import { describe, expect, it } from "vitest";
import { FeedDriftError, isoDate, NLRB_FEEDS, parseFederalRegister, parseNlrbRss, plain } from "@/ingestion/connectors/news/officialFeeds";
import { frDoc, rss } from "./support/newsFixtures";

const feed = (k: string) => NLRB_FEEDS.find((f) => f.key === k)!;

describe("official news feeds", () => {
  it("lists Board decisions plainly, with the case number and an Eastern-time date", () => {
    const [i] = parseNlrbRss(rss([{ title: "NLRB Case 00-RC-000123", link: "https://apps.nlrb.gov/link/document.aspx/abc", desc: "NLRB Case 00-RC-000123 - Demo Paving, Inc.", date: "Mon, 30 Nov 2026 21:43:06 -0500" }]), feed("board"));
    expect(i).toMatchObject({ title: "NLRB Board decision: Demo Paving, Inc. (00-RC-000123)", category: "nlrb_decision", eventDate: "2026-11-30", caseNumbers: ["00-RC-000123"] });
    expect(i.summary).toBe("NLRB Board decision issued November 30, 2026 in case 00-RC-000123 (Demo Paving, Inc.).");
  });

  it("keeps the agency's own text for announcements, stripped of markup", () => {
    const [i] = parseNlrbRss(rss([{ title: "Settlement in Demo Co, Case No. 00-CA-000777", link: "https://www.nlrb.gov/news-outreach/news-story/demo", desc: "&lt;p&gt;Region 00 approved a &lt;b&gt;settlement&lt;/b&gt;.&lt;/p&gt;&lt;script&gt;x&lt;/script&gt;", date: "Mon, 26 Jan 2026 19:10:54 +0000" }]), feed("announcements"));
    expect(i.summary).toBe("Region 00 approved a settlement . x");
    expect(i.caseNumbers).toEqual(["00-CA-000777"]);
    expect(i.category).toBe("agency_announcement");
  });

  it("rejects off-site links and layout changes", () => {
    expect(() => parseNlrbRss(rss([{ title: "x", link: "https://evil.example/x", desc: "y", date: "Mon, 26 Jan 2026 19:10:54 +0000" }]), feed("press"))).toThrow(FeedDriftError);
    expect(() => parseNlrbRss("<html>Access Denied</html>", feed("press"))).toThrow(FeedDriftError);
  });

  it("maps Federal Register rules by agency; proposed rules are flagged as not in effect", () => {
    const { items } = parseFederalRegister({ count: 3, results: [frDoc("2026-1"), frDoc("2026-2", { type: "Proposed Rule", slug: "labor-management-standards-office" }), frDoc("2026-3", { slug: "national-labor-relations-board", type: "Notice" })] });
    expect(items.map((i) => [i.category, i.title.slice(0, 40)])).toEqual([
      ["wage_hour", "Final rule (Wage and Hour Division (DOL)"], ["consultant_reporting", "Proposed rule (Office of Labor-Managemen"], ["regulation", "Notice (NLRB): Demo rule 2026-3"]]);
    expect(items[1].relevance).toMatch(/not in effect/);
    expect(() => parseFederalRegister({ results: "nope" })).toThrow(FeedDriftError);
  });

  it("dates are Eastern calendar dates; text is plain", () => {
    expect(isoDate(new Date("Fri, 20 Nov 2026 19:18:27 -0500"))).toBe("2026-11-20");
    expect(plain("&amp;lt;b&amp;gt;Hi&amp;lt;/b&amp;gt; &amp;amp; bye")).toBe("Hi & bye");
  });
});
