import type { NextConfig } from "next";

// One ID per build. Kept in process.env so that every build worker sees the same value.
process.env.APP_BUILD_ID ??= Date.now().toString(36);

const nextConfig: NextConfig = {
  env: { NEXT_PUBLIC_APP_BUILD_ID: process.env.APP_BUILD_ID },
  /* config options here */
  experimental: {
    agentFeedback: true,
    // Dev-only: only validate instant navigation for segments that export `instant` themselves.
    // Every page here sits behind a per-user session cookie, so there is no shared static shell to validate.
    instantInsights: {
      validationLevel: "manual-warning",
    },
    // Server Actions (e.g. lookupLabelAction) reject requests whose forwarded host doesn't match the
    // origin. Allow the ngrok tunnel so actions work when the app is opened through it.
    serverActions: {
      allowedOrigins: ["alene-offscreen-unprevalently.ngrok-free.dev", "*.trycloudflare.com"],
      // Login pictures are uploaded through a server action (up to 5 MB each); the default limit is 1 MB.
      bodySizeLimit: "6mb",
    },
  },
  // Produces a small self-contained server in .next/standalone, which the Dockerfile copies into the image.
  output: "standalone",
  cacheComponents: true,
  partialPrefetching: true,
  // Dev only: let phones and other computers on the local network (and the ngrok tunnel) load the dev
  // server's scripts. Without this their pages show but nothing is interactive. Add each address (or
  // hostname) you test from.
  allowedDevOrigins: [
    "192.168.18.3",
    "10.158.41.195",
    "alene-offscreen-unprevalently.ngrok-free.dev",
    "*.trycloudflare.com",
  ],
  // The app has no landing page: / goes to the dashboard, whose proxy/layout sends signed-out visitors to /login.
  async redirects() {
    return [
      { source: "/", destination: "/dashboard", permanent: false },
      // Old addresses from before the sidebar and the URLs were brought into line. Kept so bookmarks still work.
      { source: "/distribution/issue/:path*", destination: "/lab/usage/issue/:path*", permanent: true },
      { source: "/distribution/used/:path*", destination: "/lab/usage/used/:path*", permanent: true },
      { source: "/distribution/return/:path*", destination: "/lab/usage/return/:path*", permanent: true },
      { source: "/distribution/handoffs/:path*", destination: "/lab/usage/handoffs/:path*", permanent: true },
      { source: "/distribution/void/:path*", destination: "/lab/usage/void/:path*", permanent: true },
      { source: "/distribution/receive/:path*", destination: "/store/receive/:path*", permanent: true },
      { source: "/distribution/stock/:path*", destination: "/store/stock/:path*", permanent: true },
      { source: "/distribution/counts/:path*", destination: "/store/stock/counts/:path*", permanent: true },
      { source: "/distribution", destination: "/lab/usage/issue", permanent: true },
      { source: "/reports/registers/:path*", destination: "/lab/registers/:path*", permanent: true },
      { source: "/admin/item-types/:path*", destination: "/lab/item-types/:path*", permanent: true },
      { source: "/admin/test-catalog/:path*", destination: "/lab/test-catalog/:path*", permanent: true },
    ];
  },
  // The service worker must always be fetched fresh, or a fix to it would never reach the devices.
  async headers() {
    return [
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;