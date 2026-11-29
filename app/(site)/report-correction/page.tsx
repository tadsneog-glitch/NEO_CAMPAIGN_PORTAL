import type { Metadata } from "next";
import { brand } from "@/lib/config/brand";
import { hasDatabase } from "@/lib/db/client";
import { CorrectionReportForm } from "@/components/CorrectionReportForm";

export const metadata: Metadata = { title: "Report a correction", robots: { index: false } };

export default async function ReportCorrection(props: PageProps<"/report-correction">) {
  const sp = await props.searchParams;
  const raw = typeof sp.item === "string" ? sp.item : "";
  const item = /^(case|news|legal):[A-Za-z0-9-]{1,40}$/.test(raw) ? raw : "";
  const subject = encodeURIComponent(`Correction request${item ? `: ${item}` : ""}`);
  return (
    <div className="stack" style={{ maxWidth: 720 }}>
      <h1>Report a correction</h1>
      <p>Tell us what is wrong and include a link to an official source if you have one. Editors review each report. Corrections are logged and keep their source history.</p>
      {item && <p>Item: <code>{item}</code></p>}
      {hasDatabase() && item ? <CorrectionReportForm item={item} /> : (
        <>
          {!item && <p className="notice warn">Open this form from the &ldquo;Report a correction&rdquo; link on a case, news or legislation page so the report is linked to it.</p>}
          <p><a className="btn" href={`mailto:${brand.contact.email}?subject=${subject}`}>Email a correction</a></p>
        </>
      )}
    </div>
  );
}
