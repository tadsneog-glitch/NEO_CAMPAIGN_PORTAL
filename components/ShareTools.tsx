"use client";
import { useState, useSyncExternalStore } from "react";

const noop = () => () => {};

/** Public sharing only: the URL passed here must be a public page. */
export function ShareTools({ url, title }: { url: string; title: string }) {
  const [msg, setMsg] = useState("");
  const enc = encodeURIComponent;
  // Server snapshot is false, so the server and client render the same markup at first.
  const canNative = useSyncExternalStore(noop, () => "share" in navigator, () => false);

  async function copy() {
    try { await navigator.clipboard.writeText(url); setMsg("Link copied."); }
    catch { setMsg("Copy failed — select the address bar to copy the link."); }
  }
  async function native() {
    try { await navigator.share({ title, url }); } catch { /* user cancelled */ }
  }

  return (
    <div className="row no-print" role="group" aria-label="Share this page">
      <button type="button" className="btn secondary" onClick={copy}>Copy link</button>
      {canNative && <button type="button" className="btn secondary" onClick={native}>Share…</button>}
      <a className="btn secondary" href={`mailto:?subject=${enc(title)}&body=${enc(url)}`}>Email</a>
      <a className="btn secondary" href={`https://www.linkedin.com/sharing/share-offsite/?url=${enc(url)}`} target="_blank" rel="noopener noreferrer">LinkedIn</a>
      <a className="btn secondary" href={`https://x.com/intent/post?url=${enc(url)}&text=${enc(title)}`} target="_blank" rel="noopener noreferrer">X</a>
      <button type="button" className="btn secondary" onClick={() => window.print()}>Print summary</button>
      <span role="status" aria-live="polite" className="muted">{msg}</span>
    </div>
  );
}
