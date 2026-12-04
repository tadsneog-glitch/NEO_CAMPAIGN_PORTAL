import type { NextConfig } from "next";

const security = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  experimental: {
    // proxy.ts runs on /api/admin/* and Next buffers at most this much of a request body
    // for it (default 10 MB), silently truncating the rest. NLRB exports exceed 10 MB, so
    // match the importer's own cap (MAX_BYTES in app/api/admin/import/route.ts).
    proxyClientMaxBodySize: "120mb",
  },
  async headers() {
    return [
      // Default: nothing may be framed (protects account/admin routes).
      { source: "/((?!embed/).*)", headers: [...security, { key: "X-Frame-Options", value: "DENY" }, { key: "Content-Security-Policy", value: "frame-ancestors 'none'" }] },
      // Public widget: framing allowed from the portal itself and the origins in EMBED_ALLOWED_ORIGINS (space-separated), default any https origin.
      { source: "/embed/:path*", headers: [...security, { key: "Content-Security-Policy", value: `frame-ancestors 'self' ${process.env.EMBED_ALLOWED_ORIGINS ?? "https:"}` }] },
    ];
  },
};

export default nextConfig;
