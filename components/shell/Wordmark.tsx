import Link from "next/link";

/**
 * StoolGTM wordmark with the logo mark from the owner's UI preview (2026-12-03, "Discover polish: logo"): three lime bars on a dark green rounded square,
 * drawn in code (no logo file). The mark is decorative; the text carries the name.
 */
export function Wordmark({ href = "/dashboard", className = "" }: { href?: string; className?: string }) {
  return (
    <Link href={href} className={`inline-flex items-center gap-2.5 text-xl font-semibold tracking-[-0.02em] whitespace-nowrap text-primary no-underline hover:text-primary ${className}`}>
      <span aria-hidden className="flex size-[1.7em] shrink-0 items-end justify-center gap-[3px] rounded-[0.5em] bg-primary pb-[0.45em]">
        <span className="h-[0.5em] w-[0.25em] rounded-[2px] bg-accent" />
        <span className="h-[0.85em] w-[0.25em] rounded-[2px] bg-accent" />
        <span className="h-[0.65em] w-[0.25em] rounded-[2px] bg-accent" />
      </span>
      StoolGTM
    </Link>
  );
}
