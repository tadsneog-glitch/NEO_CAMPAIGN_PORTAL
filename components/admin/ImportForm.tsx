"use client";
import { useState } from "react";

interface ElectionPreview { kind: "election_results"; report: { rows: number; byResultType: Record<string, number>; byReviewReason: Record<string, number>; identicalDuplicatesDropped: number; conflictingDuplicateGroups: number; dateBasis: string };
  fileSha256: string; newRows: number; existingRows: number; previousRowsIn: number | null; volumeDrop: boolean }
interface FilingsPreview { kind: "recent_filings"; report: { rows: number; cases: number; byCaseType: Record<string, number>; byStatus: Record<string, number>; open: number; withEmployees: number;
  byReviewReason: Record<string, number>; identicalDuplicatesDropped: number; conflictingDuplicateGroups: number; exportedAt: string | null };
  fileSha256: string; newCases: number; existingCases: number; newOpenCases: number; previousRowsIn: number | null; volumeDrop: boolean; volumeDetail?: string | null }
type Preview = ElectionPreview | FilingsPreview;
const list = (o: Record<string, number>) => <ul>{Object.entries(o).map(([k, v]) => <li key={k}>{k.replaceAll("_", " ")}: {v.toLocaleString()}</li>)}</ul>;

export function ImportForm() {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [allowDrop, setAllowDrop] = useState(false);
  const [staged, setStaged] = useState<{ uploadId: number; fileName: string | null; bytes: number } | null>(null);

  /** Store the file for examination only (e.g. a new NLRB export type); nothing is imported. */
  async function stage() {
    if (!file) return;
    setBusy(true); setError(""); setStaged(null);
    const body = new FormData();
    body.set("file", file); body.set("mode", "stage");
    const res = await fetch("/api/admin/import", { method: "POST", body });
    const j = await res.json().catch(() => ({ error: "Unexpected response." }));
    setBusy(false);
    if (!res.ok) { setError(j.error ?? "Failed."); return; }
    setStaged(j.staged);
  }

  async function send(mode: "preview" | "commit") {
    if (!file) return;
    setBusy(true); setError(""); if (mode === "preview") { setPreview(null); setResult(null); }
    const body = new FormData();
    body.set("file", file); body.set("mode", mode);
    if (mode === "commit" && preview) { body.set("sha256", preview.fileSha256); if (allowDrop) body.set("allowVolumeDrop", "on"); }
    const res = await fetch("/api/admin/import", { method: "POST", body });
    const j = await res.json().catch(() => ({ error: "Unexpected response." }));
    setBusy(false);
    if (!res.ok) { setError(j.error ?? "Failed."); return; }
    if (mode === "preview") setPreview(j.preview); else setResult(j.result);
  }

  return (
    <div className="stack">
      <div className="card stack">
        <div><label htmlFor="csv">CSV file</label><small className="muted" id="csv-hint">Accepts the NLRB Election Results export and the Recent Filings (case search) export; the type is detected from its columns. Files may have no .csv ending. Columns are checked before anything is written.</small><input id="csv" type="file" aria-describedby="csv-hint" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setPreview(null); setResult(null); setStaged(null); }} /></div>
        <div className="row">
          <button className="btn" type="button" disabled={!file || busy} onClick={() => send("preview")}>{busy && !preview ? "Reading…" : "Preview"}</button>
          <button className="btn secondary" type="button" disabled={!file || busy} onClick={stage} aria-describedby="stage-hint">Stage for review (no import)</button>
        </div>
        <small className="muted" id="stage-hint">For other NLRB exports (for example Recent Filings): stores the file so its format can be examined. Nothing is imported or published.</small>
        {staged && <p className="notice" role="status">Staged as upload #{staged.uploadId}{staged.fileName ? ` (${staged.fileName})` : ""}, {(staged.bytes / 1e6).toFixed(1)} MB. Nothing was imported.</p>}
        <p role="status" aria-live="polite">{busy ? "Working… large files can take a minute." : ""}</p>
        {error && <p className="notice warn" role="alert">{error}</p>}
      </div>
      {preview && (
        <section className="card stack" aria-labelledby="pv">
          <h2 id="pv">Preview (nothing written yet)</h2>
          {preview.kind === "recent_filings" ? (<>
            <p><strong>NLRB Recent Filings (case search) export</strong>{preview.report.exportedAt ? `, exported ${new Date(preview.report.exportedAt).toLocaleString("en-US", { timeZone: "America/New_York" })} ET` : ""}</p>
            <p>{preview.report.rows.toLocaleString()} rows · {preview.report.cases.toLocaleString()} cases · {preview.newCases.toLocaleString()} new · {preview.existingCases.toLocaleString()} already stored · {preview.report.open.toLocaleString()} open ({preview.newOpenCases.toLocaleString()} not yet in the portal) · {preview.report.withEmployees.toLocaleString()} with a unit size · {preview.report.identicalDuplicatesDropped} exact duplicates dropped · {preview.report.conflictingDuplicateGroups} conflicting duplicate groups</p>
            <div className="grid grid-2">
              <div><h3>By case type</h3>{list(preview.report.byCaseType)}<h3>By status</h3>{list(preview.report.byStatus)}</div>
              <div><h3>Held for review</h3>{Object.keys(preview.report.byReviewReason).length ? list(preview.report.byReviewReason) : <p className="muted">None</p>}</div>
            </div>
          </>) : (<>
            <p><strong>NLRB Election Results export</strong></p>
            <p>{preview.report.rows.toLocaleString()} rows · {preview.newRows.toLocaleString()} new · {preview.existingRows.toLocaleString()} already stored · {preview.report.identicalDuplicatesDropped} exact duplicates dropped · {preview.report.conflictingDuplicateGroups} conflicting duplicate groups</p>
            <p className="muted">Date basis: {preview.report.dateBasis}</p>
            <div className="grid grid-2">
              <div><h3>By result</h3>{list(preview.report.byResultType)}</div>
              <div><h3>Held for review</h3>{list(preview.report.byReviewReason)}</div>
            </div>
          </>)}
          {preview.volumeDrop && (
            <div className="notice warn" role="alert">
              {"volumeDetail" in preview && preview.volumeDetail
                ? <>This file has far fewer rows than the last import of the same case category ({preview.volumeDetail}). That can mean a partial download.</>
                : <>This file has far fewer rows than the last import ({preview.previousRowsIn?.toLocaleString()}). That can mean a partial download.</>}
              <label className="check"><input type="checkbox" checked={allowDrop} onChange={(e) => setAllowDrop(e.target.checked)} /> I confirm this smaller file is intended (nothing is deleted either way)</label>
            </div>
          )}
          <button className="btn" type="button" disabled={busy} onClick={() => send("commit")}>{busy ? "Importing…" : "Import this file"}</button>
        </section>
      )}
      {result && (
        <section className="card" role="status" aria-labelledby="rs">
          <h2 id="rs">Import queued</h2>
          <p>The background worker is importing this file (upload #{String(result.uploadId)}){result.kind === "recent_filings" ? "" : ", then recalculating win/loss records"}. This usually takes a few minutes.</p>
          <p>Follow it under <a href="/admin">Admin → Recent ingestion runs</a>. If no worker is running, it waits until one starts.</p>
        </section>
      )}
    </div>
  );
}
