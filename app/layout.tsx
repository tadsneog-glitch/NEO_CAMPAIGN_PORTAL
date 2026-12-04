import type { Metadata } from "next";
import "@fontsource/montserrat/600.css";
import "@fontsource/montserrat/800.css";
import "@fontsource/open-sans/400.css";
import "@fontsource/open-sans/600.css";
import "@fontsource/open-sans/700.css";
import "./globals.css";
import { brand } from "@/lib/config/brand";
import { SITE_URL } from "@/lib/config/site";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: `${brand.productName} | ${brand.brandName}`, template: `%s | ${brand.productName}` },
  description: "Public NLRB campaign intelligence: representation and unfair labor practice cases, election records with transparent methodology, labor law news and legislation.",
  openGraph: { siteName: brand.productName, type: "website" },
  twitter: { card: "summary_large_image" },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
