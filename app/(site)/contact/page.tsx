import type { Metadata } from "next";
import { brand } from "@/lib/config/brand";
import { EmailLink, PhoneLink } from "@/components/ContactLinks";

export const metadata: Metadata = { title: "Contact NEO" };

export default function ContactPage() {
  const c = brand.contact;
  return (
    <div className="stack" style={{ maxWidth: 720 }}>
      <h1>Contact {brand.brandName}</h1>
      <div className="card">
        <dl className="facts">
          <dt>Email</dt><dd><EmailLink email={c.email} /></dd>
          <dt>Phone</dt><dd><PhoneLink phone={c.phone} label={`Call NEO Consulting Group at ${c.phone}`} /></dd>
          <dt>Website</dt><dd><a href={c.website} rel="noopener">{c.website}</a></dd>
        </dl>
      </div>
      <p className="muted">{brand.legalName}. {brand.educationalNotice}</p>
    </div>
  );
}
