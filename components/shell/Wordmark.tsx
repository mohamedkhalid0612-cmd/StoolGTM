import Link from "next/link";

/** Plain text wordmark in Inter (approved P-19). No logo file exists, so none is drawn or invented. */
export function Wordmark({ href = "/dashboard", className = "" }: { href?: string; className?: string }) {
  return (
    <Link href={href} className={`text-xl font-semibold tracking-[-0.02em] whitespace-nowrap text-primary no-underline hover:text-primary ${className}`}>
      StoolGTM
    </Link>
  );
}
