import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { cx } from "@/lib/ui/cx";

/**
 * Round icon controls of the top bar and cards (CR-012 elements board B and C).
 *
 *   <IconButton label="Search" icon={Search} onClick={open} />
 *   <IconButton label="Notifications" icon={Bell} indicator={{ count: 3, label: "3 unread" }} aria-expanded={open} />
 *   <IconLink label="Open Companies" icon={ArrowRight} href="/companies" />
 *
 * - 44 × 44 px circle (also on phones), 1 px line border on white; hover and open (`aria-expanded="true"`) turn it grey,
 *   open also darkens the border; keyboard focus is the shared 2 px ring.
 * - `label` is the accessible name. An indicator (a red dot, or a count: "99+" above 99) is drawn only; its meaning goes into
 *   the name: label "Notifications" + indicator label "3 unread" is read as "Notifications, 3 unread".
 * - `tone="glass"` is the see-through button on the insight card (white icon and edge, white focus ring).
 * - `loading` keeps the size, shows a spinner, disables the button and sets `aria-busy`.
 */
export interface IconIndicator {
  /** A number shows a count badge; leave it out for a dot. 0 shows nothing. */
  count?: number;
  /** What the indicator means, added to the accessible name: "3 unread". */
  label: string;
}

type Tone = "surface" | "glass";

const TONES: Record<Tone, string> = {
  surface:
    "border border-line bg-surface text-ink hover:bg-surface-sunken aria-expanded:border-line-strong aria-expanded:bg-surface-sunken disabled:hover:bg-surface",
  glass: "border border-on-insight/30 bg-on-insight/14 text-on-insight hover:bg-on-insight/24 focus-visible:outline-focus-dark",
};

const BASE =
  "relative inline-flex size-11 shrink-0 items-center justify-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-45";

function accessibleName(label: string, indicator?: IconIndicator): string {
  if (!indicator || indicator.count === 0) return label;
  return `${label}, ${indicator.label}`;
}

function Indicator({ indicator }: { indicator?: IconIndicator }) {
  if (!indicator || indicator.count === 0) return null;
  if (indicator.count === undefined) {
    return <i aria-hidden className="absolute top-[9px] right-[10px] size-[9px] rounded-full bg-danger shadow-[0_0_0_2px_var(--p-surface)]" />;
  }
  return (
    <i
      aria-hidden
      className="absolute top-1 right-[3px] flex h-[19px] min-w-[19px] items-center justify-center rounded-full bg-danger px-[5px] text-[11px] leading-none font-bold text-on-brand not-italic tabular-nums shadow-[0_0_0_2px_var(--p-surface)]"
    >
      {indicator.count > 99 ? "99+" : indicator.count}
    </i>
  );
}

function Spinner() {
  return <span aria-hidden className="size-4 animate-spin rounded-full border-2 border-line border-t-brand" />;
}

export interface IconButtonProps extends Omit<React.ComponentProps<"button">, "children" | "aria-label"> {
  label: string;
  icon: LucideIcon;
  indicator?: IconIndicator;
  tone?: Tone;
  loading?: boolean;
}

export function IconButton({ label, icon: Icon, indicator, tone = "surface", loading = false, className, disabled, type = "button", ...rest }: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={accessibleName(label, indicator)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cx(BASE, TONES[tone], className)}
      {...rest}
    >
      {loading ? <Spinner /> : <Icon aria-hidden className="size-[18px]" strokeWidth={1.8} />}
      <Indicator indicator={indicator} />
    </button>
  );
}

export interface IconLinkProps extends Omit<React.ComponentProps<typeof Link>, "children" | "aria-label"> {
  label: string;
  icon: LucideIcon;
  indicator?: IconIndicator;
  tone?: Tone;
}

export function IconLink({ label, icon: Icon, indicator, tone = "surface", className, ...rest }: IconLinkProps) {
  return (
    <Link aria-label={accessibleName(label, indicator)} className={cx(BASE, TONES[tone], "no-underline", className)} {...rest}>
      <Icon aria-hidden className="size-[18px]" strokeWidth={1.8} />
      <Indicator indicator={indicator} />
    </Link>
  );
}
