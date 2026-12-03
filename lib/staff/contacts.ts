/**
 * Staff-only employer and employer-counsel phone numbers (from NLRB case pages).
 * Callers must check isStaff() first; nothing here is ever passed to public
 * renders, CSV exports, embeds or Open Graph previews.
 */
import "server-only";
import { db } from "@/lib/db/client";

export interface StaffContact { name: string; firm: string | null; phone: string; kind: "employer" | "counsel" }

export async function loadStaffContacts(caseNumbers: string[]): Promise<Map<string, StaffContact[]>> {
  const out = new Map<string, StaffContact[]>();
  if (!caseNumbers.length) return out;
  const rows = await db()<{ case_number: string; name: string; firm: string | null; phone: string; ptype: string }[]>`
    select ec.case_number, p.name, nullif(p.firm, '') as firm, ec.phone, p.ptype
    from employer_contacts ec join case_participants p on p.id = ec.participant_id
    where ec.case_number = any(${caseNumbers}) and ec.still_listed
    order by ec.case_number, case when p.ptype = 'Employer' then 0 else 1 end, p.name`;
  for (const r of rows) {
    const list = out.get(r.case_number) ?? [];
    list.push({ name: r.name, firm: r.firm, phone: r.phone, kind: r.ptype === "Employer" ? "employer" : "counsel" });
    out.set(r.case_number, list);
  }
  return out;
}
