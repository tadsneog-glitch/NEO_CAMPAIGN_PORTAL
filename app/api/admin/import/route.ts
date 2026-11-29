import { NextResponse } from "next/server";
import { getSessionUser, isAdmin, isStaff } from "@/lib/auth/session";
import { sameOrigin } from "@/lib/auth/sameOrigin";
import { db } from "@/lib/db/client";
import { importElectionResults, ImportLockedError, previewImport } from "@/ingestion/jobs/importElectionResults";

export const maxDuration = 300;
const MAX_BYTES = 120 * 1024 * 1024; // NLRB caps exports at 100,000 rows

/** Staff CSV import: mode=preview (no writes) or mode=commit (requires the previewed file hash). */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "Bad origin." }, { status: 403 });
  const u = await getSessionUser();
  if (!isStaff(u)) return NextResponse.json({ error: "Staff only." }, { status: 403 });
  if (isAdmin(u) && u!.aal !== "aal2") return NextResponse.json({ error: "Two-factor verification required." }, { status: 403 });
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BYTES) return NextResponse.json({ error: "File too large." }, { status: 413 });
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "Choose a CSV file." }, { status: 400 });
  const text = await file.text();
  try {
    if (form!.get("mode") === "commit") {
      const preview = await previewImport(db(), text);
      if (preview.fileSha256 !== form!.get("sha256")) return NextResponse.json({ error: "Preview this exact file before importing it." }, { status: 409 });
      const r = await importElectionResults(db(), text, { triggeredBy: u!.id, allowVolumeDrop: form!.get("allowVolumeDrop") === "on" });
      return NextResponse.json({ result: { ...r, report: r.report } });
    }
    return NextResponse.json({ preview: await previewImport(db(), text) });
  } catch (e) {
    if (e instanceof ImportLockedError) return NextResponse.json({ error: e.message }, { status: 409 });
    return NextResponse.json({ error: (e as Error).message.slice(0, 500) }, { status: 400 });
  }
}
