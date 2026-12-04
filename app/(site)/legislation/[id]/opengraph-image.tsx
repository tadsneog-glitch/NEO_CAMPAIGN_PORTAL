import { OG_CONTENT_TYPE, OG_SIZE, renderCard } from "@/lib/og/card";
import { getLegal } from "@/lib/data/repository";
import { legalCard } from "@/lib/og/content";

export const alt = "Legislation entry from NEO Campaign Portal";
export const size = OG_SIZE;
export const contentType = OG_CONTENT_TYPE;

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const l = await getLegal((await params).id);
  return renderCard(l ? legalCard(l) : { eyebrow: "Legislation", title: "Entry not found" });
}
