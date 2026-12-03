import { linkifyContacts, mailHref, telHref } from "@/lib/contact/links";

/** A phone number that opens the phone app when tapped (plain text if it isn't a valid number). */
export function PhoneLink({ phone, label }: { phone: string; label?: string }) {
  const href = telHref(phone);
  return href ? <a className="contact-link" href={href} aria-label={label ?? `Call ${phone}`}>{phone}</a> : <>{phone}</>;
}

/** An email address that opens the mail app when tapped. */
export function EmailLink({ email, subject }: { email: string; subject?: string }) {
  const href = mailHref(email, subject);
  return href ? <a className="contact-link" href={href} aria-label={`Email ${email}`}>{email}</a> : <>{email}</>;
}

/** Free text with any phone numbers and email addresses made tappable. Text stays escaped by React. */
export function LinkifiedText({ text }: { text: string }) {
  return (
    <>
      {linkifyContacts(text).map((p, i) =>
        p.kind === "text" ? <span key={i}>{p.text}</span>
          : <a key={i} className="contact-link" href={p.href} rel="nofollow">{p.text}</a>)}
    </>
  );
}
