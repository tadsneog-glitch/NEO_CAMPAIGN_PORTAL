import { NextResponse } from "next/server";
import { getSessionUser, isAdmin, isStaff } from "@/lib/auth/session";
import { sameOrigin } from "@/lib/auth/sameOrigin";
import { db } from "@/lib/db/client";
import { fileSha256, ImportLockedError, previewImport, SOURCE_ID } from "@/ingestion/jobs/importElectionResults";
import { enqueueManualRun } from "@/jobs/worker";
import { previewRecentFilings, RF_SOURCE_ID } from "@/ingestion/jobs/importRecentFilings";

/** Which NLRB export this is, from its header line (the importer supports two). */
function exportKind(text: string): "election_results" | "recent_filings" {
  const header = text.slice(0, Math.max(0, text.indexOf("\n")) || 2000);
  return header.includes("Region Assigned") && header.includes("Unit Sought") ? "recent_filings" : "election_results";
}

export const maxDuration = 300;
const MAX_BYTES = 120 * 1024 * 1024; // NLRB caps exports at 100,000 rows

/**
 * Staff CSV import: mode=preview (no writes), mode=commit (requires the previewed file
 * hash), or mode=stage (store any NLRB export for examination; never imported).
 */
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
  const fileName = file.name.replace(/[^\w.\- ()]/g, "_").slice(0, 200) || null;
  const kind = exportKind(text);
  if (form!.get("mode") === "stage") {
    if (!text.trim()) return NextResponse.json({ error: "The file is empty." }, { status: 400 });
    const name = file.name.replace(/[^\w.\- ()]/g, "_").slice(0, 200) || null;
    const [up] = await db()<{ id: number }[]>`insert into import_uploads (source_id, file_sha256, content, uploaded_by, status, file_name)
      values ('nlrb-case-search', ${fileSha256(text)}, ${text}, ${u!.id}, 'staged', ${name}) returning id`;
    await db()`insert into audit_events (actor, action, target, detail) values (${u!.id}, 'upload.staged', ${`import_upload:${up.id}`},
      ${db().json({ fileName: name, bytes: text.length })})`;
    return NextResponse.json({ staged: { uploadId: up.id, fileName: name, bytes: text.length } });
  }
  try {
    if (form!.get("mode") === "commit") {
      // Same check as re-running the preview, without parsing the file twice.
      if (fileSha256(text) !== form!.get("sha256")) return NextResponse.json({ error: "Preview this exact file before importing it." }, { status: 409 });
      // The import itself runs on the background worker: parsing and writing 35k+ rows
      // plus the records recalculation exceeded the web instance's 512 MB.
      const [up] = await db()<{ id: number }[]>`insert into import_uploads (source_id, file_sha256, content, allow_volume_drop, uploaded_by, file_name)
        values (${kind === "recent_filings" ? RF_SOURCE_ID : SOURCE_ID}, ${fileSha256(text)}, ${text}, ${form!.get("allowVolumeDrop") === "on"}, ${u!.id}, ${fileName}) returning id`;
      const jobId = await enqueueManualRun(process.env.DATABASE_URL!, "import-election-file", u!.id, { uploadId: up.id }, { unique: true });
      await db()`insert into audit_events (actor, action, target, detail) values (${u!.id}, 'import.queued', ${`import_upload:${up.id}`}, ${db().json({ jobId })})`;
      return NextResponse.json({ result: { status: "queued", uploadId: up.id, kind } });
    }
    if (kind === "recent_filings") return NextResponse.json({ preview: await previewRecentFilings(db(), text, fileName) });
    return NextResponse.json({ preview: { kind: "election_results", ...(await previewImport(db(), text)) } });
  } catch (e) {
    if (e instanceof ImportLockedError) return NextResponse.json({ error: e.message }, { status: 409 });
    return NextResponse.json({ error: (e as Error).message.slice(0, 500) }, { status: 400 });
  }
}
