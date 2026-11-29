import type { Metadata } from "next";
import Link from "next/link";
import { signIn } from "../actions";
import { EmailPasswordForm } from "@/components/AccountForms";
import { safeNext } from "@/lib/auth/safeNext";
import { authConfigured } from "@/lib/supabase/config";

export const metadata: Metadata = { title: "Sign in", robots: { index: false } };

export default async function Login(props: PageProps<"/account/login">) {
  const sp = await props.searchParams;
  return (
    <div className="stack form-narrow">
      <h1>Sign in</h1>
      {sp.error === "link" && <p className="notice warn" role="alert">That link is invalid or has expired. Request a new one.</p>}
      {!authConfigured() ? <p className="notice warn">Accounts are not available yet.</p> : <EmailPasswordForm action={signIn} submit="Sign in" autoComplete="current-password" next={safeNext(sp.next)} />}
      <p><Link href="/account/reset">Forgot your password?</Link> · <Link href="/account/signup">Create an account</Link></p>
    </div>
  );
}
