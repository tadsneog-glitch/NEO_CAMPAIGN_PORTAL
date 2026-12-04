import { describe, expect, it } from "vitest";
import { iframeHeight, parseWidgetOptions, widgetScope, widgetSearch, widgetSnippets } from "@/lib/embed/widget";

describe("embeddable widget options", () => {
  it("defaults to 10 open RC cases in list view", () => {
    const o = parseWidgetOptions({});
    expect(o).toMatchObject({ limit: 10, view: "list", query: { group: "RC", status: "open", state: null, pageSize: 10 } });
    expect(widgetSearch(o)).toBe("");
  });
  it("accepts only allowed values", () => {
    const o = parseWidgetOptions({ type: "ULP", state: "oh", limit: "5", view: "compact", sort: "employer" });
    expect(widgetSearch(o)).toBe("?type=ULP&state=OH&sort=employer&limit=5&view=compact");
    expect(parseWidgetOptions({ limit: "500", view: "<script>", state: "Ohio" })).toMatchObject({ limit: 10, view: "list", query: { state: null } });
  });
  it("describes its scope in words", () => {
    expect(widgetScope(parseWidgetOptions({ type: "ULP", state: "OH" }).query)).toBe("Open · Unfair labor practice cases (CA, CB, CC, CD, CE, CG, CP) · State: OH");
  });
  it("builds paste-ready snippets with escaped values", () => {
    const o = parseWidgetOptions({ state: "OH", q: 'Acme "Co" <b>', limit: "5" });
    const s = widgetSnippets("https://portal.example.org/", o);
    expect(s.src).toBe("https://portal.example.org/embed/cases?q=Acme+%22Co%22+%3Cb%3E&state=OH&limit=5");
    expect(s.iframe).toContain(`height:${iframeHeight(o)}px`);
    expect(s.script).toBe(`<div data-neo-portal-widget data-state="OH" data-q="Acme &quot;Co&quot; &lt;b>" data-limit="5"></div>\n<script src="https://portal.example.org/embed.js" async></script>`);
    expect(s.iframe).not.toMatch(/<b>/);
  });
});
