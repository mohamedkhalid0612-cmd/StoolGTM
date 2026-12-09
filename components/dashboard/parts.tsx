import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { cx } from "@/lib/ui/cx";

/** Small pieces shared by the Home cards (CR-012 Home board). Nothing here loads data. */

/**
 * Size touches the Home board has over the library's card: the note under the title sits 4 px under it on a 16 px line
 * (the library: 6 px and 18 px), and on a phone the card has 18 px padding and an 18 px title (the library: 20 and 20).
 */
export const PHONE_CARD = "max-sm:p-[18px] max-sm:[&_h2]:text-lg [&_h2+div]:mt-1 [&_h2+div]:leading-4";
/** ICP and Searches used keep a 12 px gap between their parts (the board; the library's body gap is 14). */
export const TIGHT_CARD = "gap-3!";

/** A grey placeholder block while numbers load. Decorative: the page has one status line, "Loading your numbers…". */
export function Block({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <div
      aria-hidden
      style={style}
      className={cx(
        "animate-pulse rounded-[10px] bg-[linear-gradient(90deg,var(--p-surface-sunken),color-mix(in_srgb,var(--p-surface-sunken)_50%,var(--p-surface)),var(--p-surface-sunken))]",
        className,
      )}
    />
  );
}

/** The dashed box that says a card has nothing to draw yet ("No companies added in this period."). */
export function Dashed({ children, className, role }: { children: React.ReactNode; className?: string; role?: "status" | "alert" }) {
  return (
    <div role={role} className={cx("flex min-h-[7.5rem] items-center justify-center rounded-[16px] border border-dashed border-line-strong px-4 py-5 text-center text-sm text-ink-muted", className)}>
      <p className="m-0 max-w-[34rem]">{children}</p>
    </div>
  );
}

/** "Open the shortlist →": a link at the foot of a card, 44 px tall. */
export function CardLink({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) {
  return (
    <Link href={href} className={cx("inline-flex min-h-11 items-center gap-1.5 self-start text-[13px] font-semibold text-link", className)}>
      {children}
      <ArrowRight aria-hidden className="size-4 shrink-0" />
    </Link>
  );
}

type ChipTone = "info" | "success" | "warning" | "danger" | "neutral";

const CHIP: Record<ChipTone, string> = {
  info: "bg-accent-soft text-brand",
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-danger",
  neutral: "bg-surface-sunken text-ink",
};

/** A status chip in a card's header. The words carry the meaning; the colour only helps. */
export function StatusChip({ tone, children, icon: Icon }: { tone: ChipTone; children: React.ReactNode; icon?: React.ComponentType<{ className?: string; "aria-hidden"?: boolean }> }) {
  return (
    <span className={cx("inline-flex h-6 items-center gap-1.5 rounded-full px-[9px] text-xs font-semibold whitespace-nowrap", CHIP[tone])}>
      {Icon ? <Icon aria-hidden className="size-3 shrink-0" /> : null}
      {children}
    </span>
  );
}
