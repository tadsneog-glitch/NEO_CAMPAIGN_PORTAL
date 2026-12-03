/**
 * Employer-side phone numbers as listed on the NLRB case page. Server component:
 * renders nothing unless the signed-in user is staff (editor/admin), so the
 * numbers never reach public HTML, previews, exports or embeds.
 */
import "server-only";
import { getSessionUser, isStaff } from "@/lib/auth/session";
import { db, hasDatabase } from "@/lib/db/client";
import { fmtDate } from "@/lib/format";
import { PhoneLink } from "@/components/ContactLinks";

export async function StaffEmployerContacts({ caseNumber }: { caseNumber: string }) {
  if (!hasDatabase()) return null;
  const u = await getSessionUser();
  if (!isStaff(u)) return null;
  const rows = await db()<{ ptype: string; name: string; firm: string; phone: string; still_listed: boolean; first_seen_at: Date; last_seen_at: Date }[]>`
    select p.ptype, p.name, p.firm, ec.phone, ec.still_listed, ec.first_seen_at, ec.last_seen_at
    from employer_contacts ec join case_participants p on p.id = ec.participant_id
    where ec.case_number = ${caseNumber}
    order by ec.still_listed desc, case when p.ptype = 'Employer' then 0 when p.ptype ilike '%legal%' then 1 else 2 end, p.name`;
  return (
    <section className="card" aria-labelledby="staff-contacts">
      <h2 id="staff-contacts">Employer contacts <span className="badge">Staff only</span></h2>
      {rows.length === 0 ? <p className="muted">No employer-side phone numbers recorded yet (the case page may not have been checked, or NLRB lists none).</p> : (
        <ul className="list-plain">
          {rows.map((r, i) => (
            <li key={i}>
              <strong>{r.name}</strong>{r.firm ? ` · ${r.firm}` : ""} <span className="cell-sub">{r.ptype === "Employer" ? "Employer" : r.ptype.toLowerCase().includes("legal") ? "Employer's legal representative" : r.ptype}</span>
              <span className="cell-sub"><PhoneLink phone={r.phone} label={`Call ${r.name}: ${r.phone}`} />{r.still_listed ? ` · listed on NLRB case page (checked ${fmtDate(r.last_seen_at.toISOString())})` : ` · no longer listed (last seen ${fmtDate(r.last_seen_at.toISOString())})`}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="muted">Source: NLRB case page. Visible to editors and admins only; not shown publicly or included in exports.</p>
    </section>
  );
}
