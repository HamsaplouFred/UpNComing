import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // sql.js is bundled (Turbopack's externals don't resolve under the Bun runtime); its WebAssembly
  // file is loaded by absolute path from node_modules (lib/db.ts).
  poweredByHeader: false,
  devIndicators: false,
  agentRules: false,
  experimental: { agentUpgrade: false },
  // Cloudflare serves plain http too; send it to https so search engines index one address (Google had http://).
  async redirects() {
    return [
      {
        source: "/:path*",
        has: [
          { type: "header", key: "cf-visitor", value: '.*"scheme":"http".*' },
          { type: "host", value: "(?<host>.+)" },
        ],
        destination: "https://:host/:path*",
        permanent: true,
      },
    ];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
        ],
      },
      {
        // A wallet address in the path should never leak to other sites through the Referer.
        source: "/wallet/:path*",
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
    ];
  },
};

export default nextConfig;
