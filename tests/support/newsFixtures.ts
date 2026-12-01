/** Synthetic feeds with the same structure as NLRB RSS and the Federal Register API (fictional items). */
export const rss = (items: { title: string; link: string; desc: string; date: string; guid?: string }[]) => `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title>NLRB</title>
${items.map((i) => `<item><title>${i.title}</title><link>${i.link}</link><description>${i.desc}</description><pubDate>${i.date}</pubDate><dc:creator>NLRB</dc:creator><guid isPermaLink="false">${i.guid ?? i.link}</guid></item>`).join("\n")}
</channel></rss>`;
export const frDoc = (n: string, o: Partial<{ title: string; type: string; abstract: string; slug: string; date: string }> = {}) => ({
  title: o.title ?? `Demo rule ${n}`, type: o.type ?? "Rule", abstract: o.abstract ?? `Abstract for ${n}.`, document_number: n,
  publication_date: o.date ?? "2026-11-23", html_url: `https://www.federalregister.gov/documents/2026/11/23/${n}/demo`,
  pdf_url: `https://www.govinfo.gov/content/pkg/FR-2026-11-23/pdf/${n}.pdf`, agencies: [{ slug: o.slug ?? "wage-and-hour-division", name: "Wage and Hour Division" }],
});
