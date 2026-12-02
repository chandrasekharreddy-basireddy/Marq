import Link from "next/link";

export default function NotFound() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas px-4">
      <div className="editorial-card max-w-md p-8 text-center">
        <p className="font-mono text-xs font-semibold uppercase tracking-widest text-academic">Error 404</p>
        <h1 className="mt-2 font-serif text-3xl font-semibold text-ink">Page Not Found</h1>
        <p className="mt-2 text-sm text-ink-muted">
          The requested academic record or portal page does not exist.
        </p>
        <Link
          href="/"
          className="mt-6 inline-flex rounded-lg bg-navy px-5 py-2.5 text-sm font-medium text-white hover:bg-navy-mid"
        >
          Return to SaiU Marks Portal
        </Link>
      </div>
    </main>
  );
}
