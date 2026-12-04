import { OG_CONTENT_TYPE, OG_SIZE, renderCard } from "@/lib/og/card";
import { getArticle } from "@/lib/data/repository";
import { articleCard } from "@/lib/og/content";

export const alt = "Labor law update from NEO Campaign Portal";
export const size = OG_SIZE;
export const contentType = OG_CONTENT_TYPE;

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const a = await getArticle((await params).id);
  return renderCard(a ? articleCard(a) : { eyebrow: "Labor Law & Current Events", title: "Item not found" });
}
