"use client";
import { useActionState } from "react";
import { correctCase, type CorrectionState } from "@/app/(site)/admin/actions";

export function CorrectionForm() {
  const [s, run, pending] = useActionState<CorrectionState, FormData>(correctCase, {});
  return (
    <form action={run} className="card filters">
      <div><label htmlFor="cn">Case number</label><input id="cn" name="case_number" type="text" placeholder="05-RC-123456" required /></div>
      <div><label htmlFor="fld">Field</label>
        <select id="fld" name="field" required defaultValue="">
          <option value="" disabled>Choose…</option>
          <option value="name">Case name</option><option value="employer_legal_name">Employer legal name</option><option value="employer_dba">Employer DBA</option>
          <option value="status">Status (open / closed / unknown)</option><option value="closed_date">Closed date (YYYY-MM-DD)</option><option value="summary">Summary</option>
        </select></div>
      <div><label htmlFor="val">New value</label><input id="val" name="value" type="text" /></div>
      <div style={{ gridColumn: "1 / -1" }}><label htmlFor="rsn">Reason (kept in the audit trail)</label><input id="rsn" name="reason" type="text" required minLength={5} /></div>
      <div><button className="btn" type="submit" disabled={pending}>Save correction</button></div>
      {s.message && <p role={s.ok ? "status" : "alert"} className={`notice ${s.ok ? "" : "warn"}`} style={{ gridColumn: "1 / -1" }}>{s.message}</p>}
    </form>
  );
}
