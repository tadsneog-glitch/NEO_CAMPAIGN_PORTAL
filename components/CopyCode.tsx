"use client";
import { useId, useState } from "react";

/** A read-only code box with a Copy button. */
export function CopyCode({ label, code }: { label: string; code: string }) {
  const id = useId();
  const [msg, setMsg] = useState("");
  async function copy() {
    try { await navigator.clipboard.writeText(code); setMsg("Copied."); }
    catch { setMsg("Copy failed: select the code and copy it by hand."); }
  }
  return (
    <div className="copy-code">
      <label htmlFor={id}>{label}</label>
      <textarea id={id} readOnly rows={code.split("\n").length + 1} value={code} onFocus={(e) => e.currentTarget.select()} spellCheck={false} />
      <div className="row">
        <button type="button" className="btn" onClick={copy}>Copy code</button>
        <span role="status" aria-live="polite" className="muted">{msg}</span>
      </div>
    </div>
  );
}
