import { withSentryConfig } from "@sentry/nextjs/config";

/** @type {import('next').NextConfig} */
const securityHeaders = [
  { key: "X-DNS-Prefetch-Control", value: "on" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}`,
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://api.fontshare.com",
      "font-src 'self' https://fonts.gstatic.com https://cdn.fontshare.com data:",
      "img-src 'self' data: blob:",
      "connect-src 'self'",
      "worker-src 'self'",
      "manifest-src 'self'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join("; "),
  },
];

const BUILD_STAMP = new Date().toISOString().slice(0, 13).replace(/[-T:]/g, "");

const nextConfig = {
  env: {
    // Replaces the shell-dependent `$(date ...)` that failed on Windows.
    NEXT_PUBLIC_BUILD_STAMP: process.env.NEXT_PUBLIC_BUILD_STAMP || BUILD_STAMP,
  },
  reactStrictMode: true,
  // pdfkit reads its font metrics at runtime; keep it out of the webpack bundle.
  serverExternalPackages: ["pdfkit"],
  // pdfkit loads its font metrics from disk at runtime; without this the
  // serverless bundle is missing them and PDF generation throws.
  outputFileTracingIncludes: {
    "/api/student/transcript/pdf": ["./node_modules/pdfkit/js/data/**/*"],
  },
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: securityHeaders,
      },
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
        ],
      },
    ];
  },
};

export default withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG || "matrix-ta",
  project: process.env.SENTRY_PROJECT || "marq",
  silent: !process.env.CI,
  widenClientFileUpload: true,
  _experimental: {
    vercelCronsMonitoring: true,
  },
});
