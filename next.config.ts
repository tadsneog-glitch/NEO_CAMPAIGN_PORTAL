import type { NextConfig } from "next";

const security = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [
      // Default: nothing may be framed (protects account/admin routes).
      { source: "/((?!embed/).*)", headers: [...security, { key: "X-Frame-Options", value: "DENY" }, { key: "Content-Security-Policy", value: "frame-ancestors 'none'" }] },
      // Public widget: framing allowed from origins listed in EMBED_ALLOWED_ORIGINS (space-separated), default any https origin.
      { source: "/embed/:path*", headers: [...security, { key: "Content-Security-Policy", value: `frame-ancestors ${process.env.EMBED_ALLOWED_ORIGINS ?? "https:"}` }] },
    ];
  },
};

export default nextConfig;
