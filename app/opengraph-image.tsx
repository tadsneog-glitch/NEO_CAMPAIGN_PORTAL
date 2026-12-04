import { OG_CONTENT_TYPE, OG_SIZE, renderCard } from "@/lib/og/card";
import { brand } from "@/lib/config/brand";

export const alt = `${brand.productName} by ${brand.brandName}`;
export const size = OG_SIZE;
export const contentType = OG_CONTENT_TYPE;

export default async function Image() {
  return renderCard({
    eyebrow: "Campaign intelligence for employers, counsel and HR",
    title: "NLRB cases, election records and labor law news",
    lines: [
      "Union petitions and unfair labor practice cases nationwide",
      "Union and employer-counsel win/loss records, with sources",
      "Labor law developments and legislation",
    ],
    footer: "Public data · free to browse, no sign-in needed",
  });
}
