import type { Metadata } from "next";
import { requireUser } from "@/lib/auth/session";
import { safeNext } from "@/lib/auth/safeNext";
import { MfaSetup } from "@/components/MfaSetup";

export const metadata: Metadata = { title: "Two-factor authentication", robots: { index: false } };

export default async function Mfa(props: PageProps<"/account/mfa">) {
  await requireUser("/account/mfa");
  const next = safeNext((await props.searchParams).next, "/account");
  return (
    <div className="stack form-narrow">
      <h1>Two-factor authentication</h1>
      <p>Administrators must use a second factor before opening the admin workspace.</p>
      <MfaSetup next={next} />
    </div>
  );
}
