import * as Sentry from "@sentry/nextjs";

const dsn = process.env.SENTRY_DSN || process.env.NEXT_PUBLIC_SENTRY_DSN;

Sentry.init({
  dsn,
  enabled: Boolean(dsn),
  environment: process.env.VERCEL_ENV || process.env.NODE_ENV || "development",
  release: process.env.VERCEL_GIT_COMMIT_SHA || process.env.NEXT_PUBLIC_BUILD_STAMP,
  tracesSampleRate: process.env.NODE_ENV === "development" ? 1.0 : 0.2,
  integrations: [Sentry.serveTunnelIntegration()],
  dataCollection: {
    userInfo: false,
    cookies: false,
    httpHeaders: false,
    httpBodies: [],
    urlQueryParams: false,
    databaseQueryData: false,
  },
  beforeSend(event) {
    // Strip cookies and authorization headers so session secrets never leave the server.
    if (event.request?.headers) {
      const headers = { ...event.request.headers };
      delete headers.authorization;
      delete headers.cookie;
      delete headers["x-marq-setup-token"];
      event.request.headers = headers;
    }
    if (event.request?.cookies) {
      delete event.request.cookies;
    }
    return event;
  },
});
