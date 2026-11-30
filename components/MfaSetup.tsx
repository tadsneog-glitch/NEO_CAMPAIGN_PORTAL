"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/browser";

/** TOTP two-factor: enroll (QR code) or verify an existing factor to reach aal2. */
export function MfaSetup({ next }: { next: string }) {
  const router = useRouter();
  const [factorId, setFactorId] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState("");

  useEffect(() => {
    (async () => {
      const sb = supabaseBrowser();
      const { data } = await sb.auth.mfa.listFactors();
      const verified = data?.totp?.find((f) => f.status === "verified");
      if (verified) { setFactorId(verified.id); return; }
      // Drop setups that were started but never verified (e.g. after a reload);
      // otherwise they pile up and a repeated name is rejected by the auth provider.
      for (const f of data?.all ?? []) {
        if (f.factor_type === "totp" && f.status === "unverified") await sb.auth.mfa.unenroll({ factorId: f.id });
      }
      const { data: en, error } = await sb.auth.mfa.enroll({ factorType: "totp", friendlyName: `NEO portal ${new Date().toISOString().replace(/\.\d+Z$/, "Z")}` });
      if (error || !en) { setMsg("Could not start two-factor setup."); return; }
      setFactorId(en.id); setQr(en.totp.qr_code); setSecret(en.totp.secret);
    })();
  }, []);

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    if (!factorId) return;
    const { error } = await supabaseBrowser().auth.mfa.challengeAndVerify({ factorId, code: code.trim() });
    if (error) { setMsg("That code didn't work. Check your authenticator app's time and try again."); return; }
    router.replace(next); router.refresh();
  }

  return (
    <form onSubmit={verify} className="card stack form-narrow">
      {qr && (<>
        <p>Scan this code with an authenticator app (for example 1Password, Authy, or Google Authenticator).</p>
        {/* eslint-disable-next-line @next/next/no-img-element -- inline data-URI QR code from the auth provider */}
        <img src={qr} alt="Two-factor setup QR code" width={200} height={200} />
        <p className="muted">Can&apos;t scan? Enter this key: <code>{secret}</code></p>
      </>)}
      <div><label htmlFor="code">6-digit code</label><input id="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" value={code} onChange={(e) => setCode(e.target.value)} required /></div>
      <button className="btn" type="submit" disabled={!factorId}>Verify</button>
      <p role="status" aria-live="polite">{msg}</p>
    </form>
  );
}
