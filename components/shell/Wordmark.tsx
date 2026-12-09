import Link from "next/link";
import { cx } from "@/lib/ui/cx";

/**
 * Logo mark: three lime bars on a dark green tile (owner request 2026-12-03, replaces the plain-text-only rule P-19).
 * Pure CSS so it stays sharp at any size. `tone="light"` is for dark backgrounds.
 */
export function LogoMark({ className = "", tone = "dark" }: { className?: string; tone?: "dark" | "light" }) {
  const bar = cx("block w-[5px] rounded-[2px]", tone === "dark" ? "bg-accent" : "bg-primary");
  return (
    <span aria-hidden className={cx("flex size-8 shrink-0 items-end justify-center gap-[3px] rounded-[10px] pb-2", tone === "dark" ? "bg-primary" : "bg-accent", className)}>
      <span className={cx(bar, "h-2.5")} />
      <span className={cx(bar, "h-4")} />
      <span className={cx(bar, "h-3")} />
    </span>
  );
}

/** Logo mark plus the StoolGTM name in Inter. */
export function Wordmark({ href = "/dashboard", className = "", onClick }: { href?: string; className?: string; onClick?: () => void }) {
  return (
    <Link href={href} onClick={onClick} className={cx("inline-flex items-center gap-2.5 text-xl font-semibold tracking-[-0.02em] whitespace-nowrap text-primary no-underline hover:text-primary", className)}>
      <LogoMark />
      StoolGTM
    </Link>
  );
}
