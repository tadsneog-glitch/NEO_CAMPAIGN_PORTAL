import { describe, expect, it } from "vitest";
import { linkifyContacts, mailHref, telHref } from "@/lib/contact/links";

describe("tap-to-call links", () => {
  it("dials US numbers in every common format with +1", () => {
    for (const p of ["216-882-4416", "(216) 882-4416", "216.882.4416", "2168824416", "1-216-882-4416", "+1 216 882 4416"]) {
      expect(telHref(p)).toBe("tel:+12168824416");
    }
  });
  it("pauses and dials extensions", () => {
    expect(telHref("(720) 221-5128 x123")).toBe("tel:+17202215128,123");
    expect(telHref("720-221-5128 ext. 45")).toBe("tel:+17202215128,45");
  });
  it("accepts international numbers written with +", () => {
    expect(telHref("+44 20 7946 0958")).toBe("tel:+442079460958");
  });
  it("refuses things that are not phone numbers", () => {
    for (const p of ["", "12345", "08-CA-371000", "javascript:alert(1)", "call me"]) expect(telHref(p)).toBeNull();
  });
});

describe("tap-to-email links", () => {
  it("builds mailto links, with an encoded subject", () => {
    expect(mailHref("info@neoconsultinggroup.org")).toBe("mailto:info@neoconsultinggroup.org");
    expect(mailHref("a@b.co", "Report #3 & more")).toBe("mailto:a@b.co?subject=Report%20%233%20%26%20more");
  });
  it("refuses anything else", () => {
    for (const e of ["", "not an email", "a@b", "x@y.com?bcc=z@w.com", "javascript:x@y.com", "a b@c.com"]) expect(mailHref(e)).toBeNull();
  });
});

describe("linking phone numbers and emails inside message text", () => {
  it("finds them and leaves the rest as text", () => {
    const parts = linkifyContacts("Call Jane at (216) 882-4416 x12 or email jane.doe@example.com today.");
    expect(parts).toEqual([
      { kind: "text", text: "Call Jane at " },
      { kind: "tel", text: "(216) 882-4416 x12", href: "tel:+12168824416,12" },
      { kind: "text", text: " or email " },
      { kind: "email", text: "jane.doe@example.com", href: "mailto:jane.doe@example.com" },
      { kind: "text", text: " today." },
    ]);
  });
  it("does not turn case numbers, long IDs or dates into phone links", () => {
    for (const t of ["See 08-CA-371000 and 21-CB-400132", "Order 123456789012345", "Filed 12/01/2026", "ID 9-216-882-4416-7"]) {
      expect(linkifyContacts(t).every((p) => p.kind === "text")).toBe(true);
    }
  });
  it("keeps markup as plain text (React escapes it)", () => {
    expect(linkifyContacts("<img src=x onerror=alert(1)> 216-882-4416")[0]).toEqual({ kind: "text", text: "<img src=x onerror=alert(1)> " });
  });
});
