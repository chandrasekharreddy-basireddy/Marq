// Managed Sentry v11 tunnel route handler for Vercel.
// Provided in TypeScript so `@sentry/nextjs` does not emit an untyped `route.js`
// during Vercel builds (tsconfig keeps `allowJs: false`).
export { POST } from "@sentry/nextjs/tunnel";
