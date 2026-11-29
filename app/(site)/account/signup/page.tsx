import type { Metadata } from "next";
import Link from "next/link";
import { signUp } from "../actions";
import { EmailPasswordForm } from "@/components/AccountForms";
import { authConfigured } from "@/lib/supabase/config";

export const metadata: Metadata = { title: "Create an account", robots: { index: false } };

export default function Signup() {
  return (
    <div className="stack form-narrow">
      <h1>Create a free account</h1>
      <p className="muted">Optional. Guests can use every public page. Members can save searches and bookmarks. After verifying your email you&apos;ll complete a short profile.</p>
      {!authConfigured() ? <p className="notice warn">Accounts are not available yet.</p> : <EmailPasswordForm action={signUp} submit="Create account" autoComplete="new-password" />}
      <p>Already a member? <Link href="/account/login">Sign in</Link></p>
    </div>
  );
}
