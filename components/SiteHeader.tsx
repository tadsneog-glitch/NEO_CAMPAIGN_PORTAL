"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { brand } from "@/lib/config/brand";

const NAV = [
  { href: "/", label: "Dashboard" },
  { href: "/cases", label: "Active Cases" },
  { href: "/news", label: "Labor Law & Current Events" },
  { href: "/legislation", label: "Legislation" },
  { href: "/methodology", label: "Methodology & Sources" },
];

export function SiteHeader() {
  const path = usePathname();
  const isActive = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));
  return (
    <header className="site-header">
      <a className="skip-link" href="#main">Skip to main content</a>
      <div className="container bar">
        {/* Editable text wordmark — no official logo has been supplied. */}
        <Link href="/" className="wordmark" aria-label={`${brand.productName} home`}>
          <b>{brand.productName}</b>
          <span>{brand.brandName}</span>
        </Link>
        <nav className="nav" aria-label="Primary">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} aria-current={isActive(n.href) ? "page" : undefined}>{n.label}</Link>
          ))}
        </nav>
        <div className="header-actions">
          <Link className="btn ghost" href="/messages" aria-current={isActive("/messages") ? "page" : undefined}>Messages</Link>
          <Link className="btn ghost" href="/account">Account</Link>
          <Link className="btn secondary" href="/contact">Contact NEO</Link>
        </div>
      </div>
    </header>
  );
}
