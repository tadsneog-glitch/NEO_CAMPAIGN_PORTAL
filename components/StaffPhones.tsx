import { PhoneLink } from "@/components/ContactLinks";
import type { StaffContact } from "@/lib/staff/contacts";

/** Tappable staff-only phone numbers for one side (employer or its counsel). Renders nothing for guests. */
export function StaffPhones({ contacts, kind }: { contacts: StaffContact[] | undefined; kind: StaffContact["kind"] }) {
  const xs = (contacts ?? []).filter((c) => c.kind === kind);
  if (!xs.length) return null;
  return (
    <span className="staff-phones">
      {xs.map((c, i) => (
        <span key={i} className="cell-sub">
          <span className="badge" title="Visible to NEO staff only">Staff</span>{" "}
          {kind === "counsel" ? `${c.name}: ` : ""}<PhoneLink phone={c.phone} label={`Call ${c.name}: ${c.phone}`} />
        </span>
      ))}
    </span>
  );
}
