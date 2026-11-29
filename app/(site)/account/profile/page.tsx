import type { Metadata } from "next";
import Link from "next/link";
import { saveProfile } from "../actions";
import { ProfileForm } from "@/components/AccountForms";
import { requireUser } from "@/lib/auth/session";
import { supabaseServer } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Your profile", robots: { index: false } };

export default async function ProfilePage() {
  await requireUser("/account/profile");
  const { data } = await (await supabaseServer()).from("profiles").select("*").maybeSingle();
  return (
    <div className="stack" style={{ maxWidth: 760 }}>
      <h1>Your profile</h1>
      <p className="muted">Your profile is private. NEO staff cannot browse member profiles, and nothing here appears on public pages unless you opt in below.</p>
      <ProfileForm action={saveProfile} initial={data ?? {}} />
      <p><Link href="/account">← Back to your dashboard</Link></p>
    </div>
  );
}
