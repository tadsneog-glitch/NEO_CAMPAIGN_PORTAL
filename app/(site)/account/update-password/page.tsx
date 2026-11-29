import type { Metadata } from "next";
import { updatePassword } from "../actions";
import { NewPasswordForm } from "@/components/AccountForms";
import { requireUser } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Choose a new password", robots: { index: false } };

export default async function UpdatePassword() {
  await requireUser("/account/update-password");
  return (
    <div className="stack form-narrow">
      <h1>Choose a new password</h1>
      <NewPasswordForm action={updatePassword} />
    </div>
  );
}
