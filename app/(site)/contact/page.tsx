import type { Metadata } from "next";
import { brand } from "@/lib/config/brand";

export const metadata: Metadata = { title: "Contact NEO" };

export default function ContactPage() {
  const c = brand.contact;
  return (
    <div className="stack" style={{ maxWidth: 720 }}>
      <h1>Contact {brand.brandName}</h1>
      <div className="card">
        <dl className="facts">
          <dt>Email</dt><dd><a href={`mailto:${c.email}`}>{c.email}</a></dd>
          <dt>Phone</dt><dd><a href={`tel:${c.phone.replace(/\D/g, "")}`}>{c.phone}</a></dd>
          <dt>Website</dt><dd><a href={c.website} rel="noopener">{c.website}</a></dd>
        </dl>
      </div>
      <p className="muted">{brand.legalName}. {brand.educationalNotice}</p>
    </div>
  );
}
