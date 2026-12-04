import { OG_CONTENT_TYPE, OG_SIZE, renderCard } from "@/lib/og/card";
import { getCase } from "@/lib/data/repository";
import { caseCard } from "@/lib/og/content";

export const alt = "NLRB case summary from NEO Campaign Portal";
export const size = OG_SIZE;
export const contentType = OG_CONTENT_TYPE;

const CASE_RE = /^\d{2}-[A-Z]{2}-\d{4,7}$/;

export default async function Image({ params }: { params: Promise<{ caseNumber: string }> }) {
  const { caseNumber } = await params;
  const d = CASE_RE.test(caseNumber) ? await getCase(caseNumber) : null;
  if (!d) return renderCard({ eyebrow: "NLRB case", title: "Case not found", lines: ["Browse all cases on the portal"] });
  return renderCard(caseCard(d.row.c, d.row.totalProposed));
}
