import type { Metadata } from "next";
import Link from "next/link";
import { authConfigured, AVATAR_BUCKET } from "@/lib/supabase/config";
import { getSessionUser, isStaff } from "@/lib/auth/session";
import { supabaseServer } from "@/lib/supabase/server";
import { deleteAccount, deletePhoto, deleteSavedSearch, savePrefs, signOut } from "./actions";
import { DeleteAccountForm, PhotoUpload, PrefsForm } from "@/components/AccountForms";
import { INTERESTS, JOB_ROLES } from "@/lib/validation/profile";

export const metadata: Metadata = { title: "Account", robots: { index: false } };

export default async function AccountPage(props: PageProps<"/account">) {
  const sp = await props.searchParams;
  if (!authConfigured()) return <NotConfigured />;
  const user = await getSessionUser();
  if (!user) {
    return (
      <div className="stack" style={{ maxWidth: 720 }}>
        <h1>Account</h1>
        <p>You don&apos;t need an account. Every public case, news item and legislation entry is open to guests.</p>
        <div className="row"><Link className="btn" href="/account/signup">Create a free account</Link><Link className="btn secondary" href="/account/login">Sign in</Link></div>
        <Benefits />
      </div>
    );
  }
  const supabase = await supabaseServer();
  const [{ data: profile }, { data: prefs }, { data: searches }, { data: bookmarks }] = await Promise.all([
    supabase.from("profiles").select("*").maybeSingle(),
    supabase.from("notification_prefs").select("*").maybeSingle(),
    supabase.from("saved_searches").select("id,name,query,created_at").order("created_at", { ascending: false }),
    supabase.from("bookmarks").select("item_type,item_id,created_at").order("created_at", { ascending: false }),
  ]);
  const photoUrl = profile?.photo_path
    ? (await supabase.storage.from(AVATAR_BUCKET).createSignedUrl(profile.photo_path.replace(/\.webp$/, "_thumb.webp"), 600)).data?.signedUrl
    : null;
  const complete = Boolean(profile?.completed_at);

  return (
    <div className="stack">
      <div className="row spread">
        <h1>Your dashboard</h1>
        <form action={signOut}><button className="btn secondary" type="submit">Sign out</button></form>
      </div>
      {sp.denied && <p className="notice warn" role="alert">That area is for NEO staff only.</p>}
      {!complete && (
        <div className="notice warn" role="status">
          <strong>Finish your profile to use member features</strong> such as saved searches and bookmarks. Public pages stay fully available meanwhile.{" "}
          <Link href="/account/profile">Complete profile</Link>
        </div>
      )}

      <div className="grid grid-2">
        <section className="card" aria-labelledby="me">
          <h2 id="me">Profile</h2>
          <div className="row">
            {/* eslint-disable-next-line @next/next/no-img-element -- short-lived private signed URL; must not pass through the public image optimizer */}
            {photoUrl ? <img src={photoUrl} alt="Your profile photo" width={64} height={64} style={{ borderRadius: "50%" }} /> : null}
            <div>
              <strong>{profile?.full_name ?? "Name not set"}</strong>
              <span className="cell-sub">{profile?.job_role ? JOB_ROLES[profile.job_role as keyof typeof JOB_ROLES] : "Role not set"} · {profile?.independent ? "Independent" : profile?.organization ?? "Organization not set"}</span>
              <span className="cell-sub">{user.email} · private profile{profile?.public_opt_in ? " (public name opt-in on)" : ""}</span>
            </div>
          </div>
          <p><Link href="/account/profile">Edit profile</Link> · <Link href="/account/update-password">Change password</Link>{isStaff(user) && <> · <Link href="/admin">Staff admin</Link></>}</p>
          <PhotoUpload hasPhoto={Boolean(profile?.photo_path)} />
          {profile?.photo_path && <form action={deletePhoto}><button className="btn secondary" type="submit">Remove photo</button></form>}
        </section>

        <section className="card" aria-labelledby="foryou">
          <h2 id="foryou">For you</h2>
          {complete ? (
            <ul>
              {profile?.state && <li><Link href={`/cases?state=${profile.state}`}>Open RC cases in {profile.state}</Link></li>}
              {profile?.state && <li><Link href={`/cases?state=${profile.state}&type=ULP`}>Unfair labor practice cases in {profile.state}</Link></li>}
              {(profile?.interests as string[] | undefined)?.includes("legislation") && <li><Link href="/legislation">Legislation &amp; regulation</Link></li>}
              {(profile?.interests as string[] | undefined)?.includes("decisions") && <li><Link href="/news?category=nlrb_decision">Recent NLRB decisions</Link></li>}
              <li className="muted">Interests: {(profile?.interests as string[]).map((i) => INTERESTS[i as keyof typeof INTERESTS]).join(", ")}</li>
            </ul>
          ) : <p className="muted">Complete your profile to see suggestions based on your state and interests.</p>}
        </section>
      </div>

      <section className="card" id="saved" aria-labelledby="saved-h">
        <h2 id="saved-h">Saved searches</h2>
        {!complete ? <p className="muted">Available after you complete your profile.</p> : searches?.length ? (
          <ul className="list-plain">{searches.map((s) => (
            <li key={s.id} className="row spread">
              <Link href={`/cases${s.query ? `?${s.query}` : ""}`}>{s.name}</Link>
              <form action={deleteSavedSearch}><input type="hidden" name="id" value={s.id} /><button className="btn secondary" type="submit" aria-label={`Delete saved search ${s.name}`}>Delete</button></form>
            </li>
          ))}</ul>
        ) : <p className="muted">None yet. Use &ldquo;Save this search&rdquo; on the case list.</p>}
      </section>

      <section className="card" aria-labelledby="bm">
        <h2 id="bm">Bookmarks</h2>
        {!complete ? <p className="muted">Available after you complete your profile.</p> : bookmarks?.length ? (
          <ul>{bookmarks.map((b) => <li key={`${b.item_type}:${b.item_id}`}><Link href={b.item_type === "case" ? `/cases/${b.item_id}` : b.item_type === "news" ? `/news/${b.item_id}` : `/legislation/${b.item_id}`}>{b.item_id}</Link></li>)}</ul>
        ) : <p className="muted">None yet.</p>}
      </section>

      <div className="grid grid-2">
        <section className="card" aria-labelledby="prefs"><h2 id="prefs">Email preferences</h2>
          <PrefsForm action={savePrefs} alerts={prefs?.case_alerts ?? false} marketing={prefs?.marketing ?? false} messageEmails={prefs?.message_emails ?? false} />
        </section>
        <section className="card" aria-labelledby="data"><h2 id="data">Your data</h2>
          <p><a className="btn secondary" href="/api/account/export">Download my data (JSON)</a></p>
          <details><summary>Delete account</summary><DeleteAccountForm action={deleteAccount} /></details>
        </section>
      </div>
    </div>
  );
}

function Benefits() {
  return (
    <section className="card">
      <h2>What members get</h2>
      <ul>
        <li>Saved case filters and bookmarks (private to you)</li>
        <li>A personalized dashboard based on your state and interests</li>
        <li>Optional email alerts (opt-in only, separate from account emails)</li>
      </ul>
      <p className="muted">Profiles are private by default. There is no public member directory.</p>
    </section>
  );
}

function NotConfigured() {
  return (
    <div className="stack" style={{ maxWidth: 720 }}>
      <h1>Account</h1>
      <p>You don&apos;t need an account. Every public case, news item and legislation entry is open to guests.</p>
      <div className="notice warn" role="status"><strong>Member accounts are not available yet.</strong> Sign-up opens once the authentication provider is connected. No personal data is collected in the meantime.</div>
      <Benefits />
    </div>
  );
}
