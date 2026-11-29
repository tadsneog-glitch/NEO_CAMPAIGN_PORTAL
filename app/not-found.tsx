import Link from "next/link";
import { SiteHeader } from "@/components/SiteHeader";
import { SiteFooter } from "@/components/common";

export default function GlobalNotFound() {
  return (
    <>
      <SiteHeader />
      <main id="main"><div className="container card">
        <h1>Page not found</h1>
        <p><Link href="/">Go to the dashboard</Link> or <Link href="/cases">browse cases</Link>.</p>
      </div></main>
      <SiteFooter />
    </>
  );
}
