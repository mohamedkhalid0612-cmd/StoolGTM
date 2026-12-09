import type { Metadata } from "next";
import Link from "next/link";
import { Wordmark } from "@/components/shell/Wordmark";

export const metadata: Metadata = { title: "Page not found" };

/** 404 for any unknown address (CR-012 shell board row 12). Links only, so it works signed in or out. */
export default function NotFound() {
  return (
    <main id="main" className="flex min-h-dvh flex-col items-center justify-center gap-8 bg-canvas px-4 py-12">
      <Wordmark href="/" />
      <section aria-labelledby="nf-title" className="w-full max-w-lg rounded-card bg-surface p-6 text-center shadow-card sm:p-8">
        <p className="text-sm font-semibold tracking-wide text-ink-muted uppercase">Error 404</p>
        <h1 id="nf-title" className="mt-2 text-[2rem] leading-[1.05] font-medium tracking-[-0.03em] text-ink">
          We could not find that page
        </h1>
        <p className="mt-3 text-ink-muted">The address may be mistyped, or the link may be out of date.</p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Link
            href="/dashboard"
            className="inline-flex min-h-11 items-center rounded-control bg-brand px-5 text-sm font-semibold text-on-brand no-underline hover:bg-brand-strong hover:text-on-brand"
          >
            Go to Home
          </Link>
          <Link
            href="/sign-in"
            className="inline-flex min-h-11 items-center rounded-control bg-surface-sunken px-5 text-sm font-semibold text-ink no-underline hover:bg-line hover:text-ink"
          >
            Sign in
          </Link>
        </div>
      </section>
    </main>
  );
}
