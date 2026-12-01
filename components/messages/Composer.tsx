"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";

/** Message box with an optional file. Sends through /api/messages/send (checked server-side). */
export function Composer({ conversationId }: { conversationId: string }) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function send(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const body = String(fd.get("body") ?? "").trim();
    const file = fd.get("file");
    if (!body && !(file instanceof File && file.size > 0)) { setError("Write a message or choose a file."); return; }
    setBusy(true); setError("");
    const res = await fetch("/api/messages/send", { method: "POST", body: fd });
    const j = await res.json().catch(() => ({ error: "Unexpected response." }));
    setBusy(false);
    if (!res.ok) { setError(j.error ?? "The message could not be sent."); if (!String(j.error ?? "").startsWith("Your message was sent")) return; }
    form.current?.reset();
    router.refresh();
  }
  return (
    <form ref={form} onSubmit={send} className="card stack" aria-label="Write a message">
      <input type="hidden" name="conversation_id" value={conversationId} />
      <div>
        <label htmlFor="msg-body">Message</label>
        <textarea id="msg-body" name="body" rows={3} maxLength={4000} placeholder="Write a message…"
          onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); form.current?.requestSubmit(); } }} />
      </div>
      <div className="row spread">
        <div>
          <label htmlFor="msg-file">Attach a file (optional)</label>
          <input id="msg-file" name="file" type="file" aria-describedby="file-hint" />
          <small className="muted" id="file-hint">PDF, Word (.docx), Excel (.xlsx), JPEG/PNG/WebP, or text/CSV, up to 10 MB. Images are re-saved with location data removed.</small>
        </div>
        <button className="btn" type="submit" disabled={busy}>{busy ? "Sending…" : "Send"}</button>
      </div>
      <p role="status" aria-live="polite" className={error ? "notice warn" : "sr-only"}>{error}</p>
    </form>
  );
}
