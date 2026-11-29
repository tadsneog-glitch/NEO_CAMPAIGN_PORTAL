import type { Metadata } from "next";
import { requestPasswordReset } from "../actions";
import { EmailOnlyForm } from "@/components/AccountForms";
import { authConfigured } from "@/lib/supabase/config";

export const metadata: Metadata = { title: "Reset password", robots: { index: false } };

export default function Reset() {
  return (
    <div className="stack form-narrow">
      <h1>Reset your password</h1>
      {authConfigured() ? <EmailOnlyForm action={requestPasswordReset} submit="Send reset link" /> : <p className="notice warn">Accounts are not available yet.</p>}
    </div>
  );
}
