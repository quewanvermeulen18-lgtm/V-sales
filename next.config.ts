import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
];

// Extra hosts allowed to call Server Actions when the app sits behind a proxy
// whose host differs from the browser origin (e.g. GitHub Codespaces).
const allowedOrigins = (process.env.SERVER_ACTIONS_ALLOWED_ORIGINS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const nextConfig: NextConfig = {
  // Every page in the Command Center is per-user and permission-scoped, so we
  // render dynamically on each request instead of using Cache Components.
  poweredByHeader: false,
  experimental: {
    serverActions: {
      // CSV lead imports accept files up to 2 MB.
      bodySizeLimit: "3mb",
      ...(allowedOrigins.length ? { allowedOrigins } : {}),
    },
  },
  serverExternalPackages: ["@prisma/client", "bcryptjs"],
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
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
