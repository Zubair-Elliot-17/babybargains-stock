import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Revisits and hover-prefetches are reused for 30s; router.refresh() after a change drops them all.
  // Recall, Stock and Transfers opt out (unstable_dynamicStaleTime = 0).
  experimental: { staleTimes: { dynamic: 30, static: 30 } },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
    ];
  },
};

export default nextConfig;
