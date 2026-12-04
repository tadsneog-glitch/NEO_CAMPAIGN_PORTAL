import Link from "next/link";
import { brand } from "@/lib/config/brand";
import type { CaseStatus } from "@/lib/domain/types";
import { fmtDateTime, STATUS_LABEL } from "@/lib/format";
import { formatRecord, type RecordSummary } from "@/lib/records/methodology";
import { EmailLink, PhoneLink } from "@/components/ContactLinks";

export function DemoBanner({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <div className="demo-banner" role="note">
      <div className="container">
        <strong>DEMO DATA.</strong> Every case, news item and law entry shown here is fictional development data. Live NLRB
        ingestion is not connected yet, so nothing here is a real case or a verified record. <Link href="/methodology#sources">Source status</Link>
      </div>
    </div>
  );
}

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="container cols">
        <div>
          <strong>{brand.productName}</strong>
          <p>{brand.brandName} · {brand.legalName}</p>
        </div>
        <div>
          <p>{brand.educationalNotice}</p>
        </div>
        <div>
          <p>
            <EmailLink email={brand.contact.email} /><br />
            <PhoneLink phone={brand.contact.phone} label={`Call NEO Consulting Group at ${brand.contact.phone}`} /><br />
            <a href={brand.contact.website} rel="noopener">{brand.contact.website.replace(/^https?:\/\//, "")}</a>
          </p>
          <p><Link href="/methodology">Methodology &amp; sources</Link> · <Link href="/report-correction">Report a correction</Link> · <Link href="/widget">Add the case widget to a website</Link></p>
        </div>
      </div>
    </footer>
  );
}

export function StatusBadge({ status }: { status: CaseStatus }) {
  return <span className={`badge ${status}`}>{STATUS_LABEL[status]}</span>;
}

export function Freshness({ asOf, label = "Last verified" }: { asOf: string | null; label?: string }) {
  return <small className="muted">{label}: {asOf ? fmtDateTime(asOf) : "never"} · scheduled updates (not live)</small>;
}

export function NA({ why }: { why: string }) {
  return <span className="na">N/A<span className="cell-sub">{why}</span></span>;
}

export function RecordCell({ s, kind, yearLabel }: { s: RecordSummary | null; kind: "local" | "parent" | "attorney" | "firm"; yearLabel: number }) {
  if (!s) return <span className="na">Insufficient verified data</span>;
  const text = formatRecord(s);
  return (
    <span>
      <Link href={`/records/${kind}/${encodeURIComponent(s.subjectId)}?year=${yearLabel}`} aria-label={`${s.subjectLabel} ${yearLabel} record: ${text}. Open supporting cases.`}>
        {text}
      </Link>
    </span>
  );
}
