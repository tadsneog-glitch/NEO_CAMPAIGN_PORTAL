"use client";
import { useActionState, useState } from "react";
import { submitCorrection, type ReportState } from "@/app/(site)/report-correction/actions";

export function CorrectionReportForm({ item }: { item: string }) {
  const [s, run, pending] = useActionState<ReportState, FormData>(submitCorrection, {});
  const [t] = useState(() => Date.now());
  // Controlled so text survives a rejected submission (React resets uncontrolled fields after an action).
  const [message, setMessage] = useState("");
  const [email, setEmail] = useState("");
  if (s.ok) return <p className="notice" role="status">{s.message}</p>;
  return (
    <form action={run} className="card stack">
      {s.message && <p className="notice warn" role="alert">{s.message}</p>}
      <input type="hidden" name="item" value={item} />
      <input type="hidden" name="t" value={t} />
      <div className="hp" aria-hidden="true"><label htmlFor="website">Leave this empty</label><input id="website" name="website" tabIndex={-1} autoComplete="off" /></div>
      <div><label htmlFor="msg">What is wrong, and what is the correct information?</label><textarea id="msg" name="message" rows={6} minLength={10} maxLength={4000} required value={message} onChange={(e) => setMessage(e.target.value)} /></div>
      <div><label htmlFor="em">Your email (optional, only used to follow up)</label><input id="em" name="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
      <button className="btn" type="submit" disabled={pending}>Send report</button>
    </form>
  );
}
