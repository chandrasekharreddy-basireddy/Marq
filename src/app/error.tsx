"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas px-4">
      <div className="editorial-card max-w-md p-8 text-center">
        <p className="font-mono text-xs font-semibold uppercase tracking-widest text-danger">Portal Notice</p>
        <h1 className="mt-2 font-serif text-2xl font-semibold text-ink">Something went wrong</h1>
        <p className="mt-2 text-sm text-ink-muted">
          An unexpected error occurred while loading your academic records. Please try again.
        </p>
        <button
          onClick={reset}
          className="mt-6 inline-flex rounded-lg bg-navy px-5 py-2.5 text-sm font-medium text-white hover:bg-navy-mid"
        >
          Try Again
        </button>
      </div>
    </main>
  );
}
