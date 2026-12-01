"use client";
import { useActionState, useState } from "react";
import { useRouter } from "next/navigation";
import type { FormState } from "@/app/(site)/account/actions";
import { JOB_ROLES, INTERESTS } from "@/lib/validation/profile";

type Action = (s: FormState, f: FormData) => Promise<FormState>;

function Status({ s }: { s: FormState }) {
  if (!s.message) return null;
  return <p role={s.ok ? "status" : "alert"} className={`notice ${s.ok ? "" : "warn"}`}>{s.message}</p>;
}
function Err({ s, name }: { s: FormState; name: string }) {
  const m = s.errors?.[name];
  return m ? <span id={`${name}-err`} className="field-error" role="alert">{m}</span> : null;
}
const described = (s: FormState, name: string) => (s.errors?.[name] ? { "aria-invalid": true, "aria-describedby": `${name}-err` } : {});

export function EmailPasswordForm({ action, submit, next, autoComplete }: { action: Action; submit: string; next?: string; autoComplete: "current-password" | "new-password" }) {
  const [s, run, pending] = useActionState(action, {});
  if (s.ok && autoComplete === "new-password") return <Status s={s} />;
  return (
    <form action={run} className="card stack form-narrow" noValidate>
      <Status s={s} />
      {next && <input type="hidden" name="next" value={next} />}
      <div><label htmlFor="email">Email</label><input key={String(s.values?.email ?? "")} id="email" name="email" type="email" autoComplete="email" defaultValue={String(s.values?.email ?? "")} required {...described(s, "email")} /><Err s={s} name="email" /></div>
      <div><label htmlFor="password">Password</label><input id="password" name="password" type="password" autoComplete={autoComplete} required minLength={autoComplete === "new-password" ? 12 : undefined} {...described(s, "password")} />
        {autoComplete === "new-password" && <small className="muted">At least 12 characters.</small>}<Err s={s} name="password" /></div>
      <button className="btn" type="submit" disabled={pending}>{pending ? "Please wait…" : submit}</button>
    </form>
  );
}

export function EmailOnlyForm({ action, submit }: { action: Action; submit: string }) {
  const [s, run, pending] = useActionState(action, {});
  return (
    <form action={run} className="card stack form-narrow" noValidate>
      <Status s={s} />
      <div><label htmlFor="email">Email</label><input id="email" name="email" type="email" autoComplete="email" required {...described(s, "email")} /><Err s={s} name="email" /></div>
      <button className="btn" type="submit" disabled={pending}>{submit}</button>
    </form>
  );
}

export function NewPasswordForm({ action }: { action: Action }) {
  const [s, run, pending] = useActionState(action, {});
  return (
    <form action={run} className="card stack form-narrow" noValidate>
      <Status s={s} />
      <div><label htmlFor="password">New password</label><input id="password" name="password" type="password" autoComplete="new-password" required {...described(s, "password")} /><Err s={s} name="password" /></div>
      <div><label htmlFor="confirm">Confirm new password</label><input id="confirm" name="confirm" type="password" autoComplete="new-password" required {...described(s, "confirm")} /><Err s={s} name="confirm" /></div>
      <button className="btn" type="submit" disabled={pending}>Update password</button>
    </form>
  );
}

export interface ProfileValues {
  full_name?: string | null; job_role?: string | null; organization?: string | null; independent?: boolean; country?: string | null; state?: string | null;
  interests?: string[]; title?: string | null; website?: string | null; bio?: string | null; public_opt_in?: boolean; messaging_discoverable?: boolean;
}

export function ProfileForm({ action, initial }: { action: Action; initial: ProfileValues }) {
  const [s, run, pending] = useActionState(action, {});
  const vals = (s.values as ProfileValues | undefined) ?? initial;
  const [independent, setIndependent] = useState(Boolean(initial.independent));
  return (
    // Re-key on each response so fields show the values just submitted (React resets forms after an action).
    <form key={JSON.stringify(s.values ?? null)} action={run} className="stack" noValidate>
      <Status s={s} />
      <fieldset className="card stack">
        <legend>Required</legend>
        <div><label htmlFor="full_name">Name</label><input id="full_name" name="full_name" type="text" autoComplete="name" defaultValue={vals.full_name ?? ""} required {...described(s, "full_name")} /><Err s={s} name="full_name" /></div>
        <div><label htmlFor="job_role">Role</label>
          <select id="job_role" name="job_role" defaultValue={vals.job_role ?? ""} required {...described(s, "job_role")}>
            <option value="" disabled>Choose…</option>
            {Object.entries(JOB_ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select><Err s={s} name="job_role" /></div>
        <div><label htmlFor="organization">Organization</label>
          <input id="organization" name="organization" type="text" autoComplete="organization" defaultValue={vals.organization ?? ""} disabled={independent} {...described(s, "organization")} />
          <label className="check"><input type="checkbox" name="independent" checked={independent} onChange={(e) => setIndependent(e.target.checked)} /> Independent / not applicable</label>
          <Err s={s} name="organization" /></div>
        <div className="grid grid-2">
          <div><label htmlFor="country">Country (2-letter code)</label><input id="country" name="country" type="text" maxLength={2} autoComplete="country" defaultValue={vals.country ?? "US"} required {...described(s, "country")} /><Err s={s} name="country" /></div>
          <div><label htmlFor="state">State (2-letter code, required in the US)</label><input id="state" name="state" type="text" maxLength={2} defaultValue={vals.state ?? ""} {...described(s, "state")} /><Err s={s} name="state" /></div>
        </div>
        <fieldset {...described(s, "interests")}>
          <legend>Areas of interest</legend>
          <div className="grid grid-2">
            {Object.entries(INTERESTS).map(([k, v]) => (
              <label key={k} className="check"><input type="checkbox" name="interests" value={k} defaultChecked={vals.interests?.includes(k)} /> {v}</label>
            ))}
          </div>
          <Err s={s} name="interests" />
        </fieldset>
      </fieldset>
      <fieldset className="card stack">
        <legend>Optional</legend>
        <div><label htmlFor="title">Title</label><input id="title" name="title" type="text" defaultValue={vals.title ?? ""} /></div>
        <div><label htmlFor="website">Website (https://)</label><input id="website" name="website" type="url" defaultValue={vals.website ?? ""} {...described(s, "website")} /><Err s={s} name="website" /></div>
        <div><label htmlFor="bio">Short bio</label><textarea id="bio" name="bio" rows={4} maxLength={1000} defaultValue={vals.bio ?? ""} /></div>
        <label className="check"><input type="checkbox" name="public_opt_in" defaultChecked={vals.public_opt_in} /> Allow my name and title to appear publicly where I contribute (off by default; there is no public member directory)</label>
      </fieldset>
      <fieldset className="card stack">
        <legend>Messages</legend>
        <label className="check"><input type="checkbox" name="messaging_discoverable" defaultChecked={vals.messaging_discoverable} aria-describedby="disc-hint" /> Let other members find and message me</label>
        <small className="muted" id="disc-hint">Off by default. When on, signed-in members can find you by name, title or organization and start a conversation. They see your name, title, organization, role and state, never your email. You can always message the NEO team either way.</small>
      </fieldset>
      <button className="btn" type="submit" disabled={pending}>{pending ? "Saving…" : "Save profile"}</button>
    </form>
  );
}

export function PrefsForm({ action, alerts, marketing, messageEmails = false }: { action: Action; alerts: boolean; marketing: boolean; messageEmails?: boolean }) {
  const [s, run, pending] = useActionState(action, {});
  return (
    <form action={run} className="stack">
      <Status s={s} />
      <p className="muted">Account emails (verification, password reset) are always sent. Everything below is optional.</p>
      <label className="check"><input type="checkbox" name="case_alerts" defaultChecked={alerts} /> Email me about changes to cases I bookmark</label>
      <label className="check"><input type="checkbox" name="marketing" defaultChecked={marketing} /> Occasional news from NEO Consulting Group</label>
      <label className="check"><input type="checkbox" name="message_emails" defaultChecked={messageEmails} /> Email me when I have new messages (the email never includes message text)</label>
      <button className="btn secondary" type="submit" disabled={pending}>Save preferences</button>
    </form>
  );
}

export function DeleteAccountForm({ action }: { action: Action }) {
  const [s, run, pending] = useActionState(action, {});
  return (
    <form action={run} className="stack">
      <Status s={s} />
      <p>This permanently deletes your account, profile, photo, bookmarks and saved searches.</p>
      <div><label htmlFor="confirm-del">Type DELETE to confirm</label><input id="confirm-del" name="confirm" type="text" autoComplete="off" {...described(s, "confirm")} /><Err s={s} name="confirm" /></div>
      <button className="btn danger" type="submit" disabled={pending}>Delete my account</button>
    </form>
  );
}

export function PhotoUpload({ hasPhoto }: { hasPhoto: boolean }) {
  const router = useRouter();
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  async function onChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true); setMsg("Uploading…");
    const body = new FormData(); body.set("photo", file);
    const res = await fetch("/api/account/photo", { method: "POST", body });
    const j = await res.json().catch(() => ({}));
    setBusy(false);
    setMsg(res.ok ? "Photo updated." : j.error ?? "Upload failed.");
    e.target.value = "";
    if (res.ok) router.refresh();
  }
  return (
    <div>
      <label htmlFor="photo">{hasPhoto ? "Replace photo" : "Add a photo (optional)"}</label>
      <input id="photo" type="file" accept="image/jpeg,image/png,image/webp" onChange={onChange} disabled={busy} />
      <small className="muted">JPEG, PNG or WebP, up to 5 MB. Photos are re-encoded and location data is removed.</small>
      <p role="status" aria-live="polite" className="muted">{msg}</p>
    </div>
  );
}
