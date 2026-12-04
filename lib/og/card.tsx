/**
 * Branded social preview cards (Open Graph, 1200×630; LinkedIn, X, Facebook, Slack, iMessage).
 * Text wordmark only: no logo is invented. Public page facts only; never account,
 * member or staff-only data. Rendered server-side with next/og.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { ImageResponse } from "next/og";
import { brand } from "@/lib/config/brand";
import { SITE_URL } from "@/lib/config/site";

export const OG_SIZE = { width: 1200, height: 630 };
export const OG_CONTENT_TYPE = "image/png";

const NAVY = "#0B2545", BLUE = "#134074", GRAY = "#F4F5F7", CRIMSON = "#8D0801";

let fonts: Promise<{ name: string; data: Buffer; weight: 400 | 600 | 800; style: "normal" }[]> | null = null;
function loadFonts() {
  const f = (pkg: string, file: string) => readFile(path.join(process.cwd(), "node_modules", "@fontsource", pkg, "files", file));
  fonts ??= Promise.all([
    f("montserrat", "montserrat-latin-800-normal.woff").then((data) => ({ name: "Montserrat", data, weight: 800 as const, style: "normal" as const })),
    f("montserrat", "montserrat-latin-600-normal.woff").then((data) => ({ name: "Montserrat", data, weight: 600 as const, style: "normal" as const })),
    f("open-sans", "open-sans-latin-400-normal.woff").then((data) => ({ name: "Open Sans", data, weight: 400 as const, style: "normal" as const })),
    f("open-sans", "open-sans-latin-600-normal.woff").then((data) => ({ name: "Open Sans", data, weight: 600 as const, style: "normal" as const })),
  ]);
  return fonts;
}

/** Shorten to a whole word with an ellipsis. */
export function clip(s: string | null | undefined, max: number): string {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), Math.floor(max * 0.6))).replace(/[\s,;:·–-]+$/, "")}…`;
}

export interface CardContent {
  /** Small line above the title, e.g. "NLRB case 10-RC-400011". */
  eyebrow: string;
  title: string;
  /** Up to four short fact lines. */
  lines?: string[];
  /** A status chip, e.g. "Open"; `priority` uses the crimson accent. */
  chip?: { text: string; priority?: boolean } | null;
  footer?: string;
}

const host = () => SITE_URL.replace(/^https?:\/\//, "");

export async function renderCard(c: CardContent): Promise<ImageResponse> {
  // Montserrat ExtraBold averages about 0.62 em per character; the text area is 1,072 px wide.
  // Pick the largest size at which the title fits in two lines; otherwise shorten it.
  const raw = (c.title ?? "").replace(/\s+/g, " ").trim();
  const perLine = (px: number) => Math.floor(1072 / (px * 0.62));
  const size = [76, 64, 54, 46].find((px) => raw.length <= (raw.length <= perLine(px) ? perLine(px) : perLine(px) * 2 - 6)) ?? 46;
  const twoLines = raw.length > perLine(size);
  const title = clip(raw, perLine(size) * 2 - 6);
  // Open Sans at 28 px fits about 66 characters on one line.
  const lines = (c.lines ?? []).filter(Boolean).slice(0, twoLines ? 3 : 4).map((l) => clip(l, 66));
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: NAVY, color: "#fff", fontFamily: "Open Sans" }}>
        <div style={{ display: "flex", height: 10, background: BLUE }} />
        <div style={{ display: "flex", flexDirection: "column", flex: 1, padding: "48px 64px 0 64px" }}>
          <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between" }}>
            <div style={{ display: "flex", fontFamily: "Montserrat", fontWeight: 800, fontSize: 30, letterSpacing: 3 }}>{brand.productName.toUpperCase()}</div>
            <div style={{ display: "flex", fontSize: 24, color: "#C9D3E3" }}>{brand.brandName}</div>
          </div>
          <div style={{ display: "flex", alignItems: "center", marginTop: 44, gap: 18 }}>
            <div style={{ display: "flex", fontFamily: "Montserrat", fontWeight: 600, fontSize: 26, color: "#C9D3E3", letterSpacing: 1 }}>{clip(c.eyebrow, 70)}</div>
            {c.chip && (
              <div style={{ display: "flex", fontSize: 22, fontWeight: 600, padding: "4px 16px", borderRadius: 999, background: c.chip.priority ? CRIMSON : "#E6F2EA", color: c.chip.priority ? "#fff" : "#14532D" }}>{c.chip.text}</div>
            )}
          </div>
          <div style={{ display: "flex", marginTop: 14, fontFamily: "Montserrat", fontWeight: 800, fontSize: size, lineHeight: 1.15 }}>{title}</div>
          <div style={{ display: "flex", flexDirection: "column", marginTop: 22, gap: 6 }}>
            {lines.map((l, i) => <div key={i} style={{ display: "flex", fontSize: 28, color: "#E5EAF2" }}>{l}</div>)}
          </div>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", background: GRAY, color: NAVY, padding: "20px 64px", fontSize: 24 }}>
          <div style={{ display: "flex" }}>{clip(c.footer ?? "Public NLRB case data · scheduled updates", 52)}</div>
          <div style={{ display: "flex", fontWeight: 600, color: BLUE }}>{host()}</div>
        </div>
      </div>
    ),
    { ...OG_SIZE, fonts: await loadFonts() },
  );
}
