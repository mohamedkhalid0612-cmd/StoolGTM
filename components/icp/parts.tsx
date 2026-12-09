"use client";

import Link from "next/link";
import { CircleAlert, CircleCheck, Info, LoaderCircle, TriangleAlert, type LucideIcon } from "lucide-react";
import { cx } from "@/lib/ui/cx";
import { useTooltip } from "@/components/ui/useTooltip";

/**
 * Small pieces shared by the ICP and Offers pages (CR-012 G3 boards "ICP and ICP review" and "Offers"). Tokens only, no raw colours.
 *
 *   <Notice tone="warn" title="Research is off">…</Notice>          the board's banner: 16 px corners, tinted background, bold title
 *   <PrimaryButton href="/offers" trailingIcon={ArrowRight}>Continue to offers</PrimaryButton>
 *   <TipChip tone="ok" icon={Globe} label="Verified on your website" description="…" />   24 px chip, tooltip on hover and focus
 *   <SwatchBar label="Verified on your website" valueText="7 of 13" pct={54} swatchClass="hatch" />   a drawn bar with its label line
 *   <WorkingLine>Reading your website…</WorkingLine>                a spinner and one bold line
 */

type NoticeTone = "info" | "warn" | "danger" | "ok";

const NOTICE: Record<NoticeTone, { box: string; icon: LucideIcon }> = {
  info: { box: "bg-info-soft text-info", icon: Info },
  warn: { box: "bg-warning-soft text-warning", icon: TriangleAlert },
  danger: { box: "bg-danger-soft text-danger", icon: CircleAlert },
  ok: { box: "bg-success-soft text-success", icon: CircleCheck },
};

/**
 * The board's `.banner`. Errors are `role="alert"` (read out at once); the others `role="status"` (read out politely). `action` sits under
 * the words (a button such as "Continue to find companies"). Focusable with `tabIndex={-1}` through `innerRef` when a page moves focus to it.
 */
export function Notice({
  tone = "info",
  title,
  children,
  action,
  className,
  innerRef,
}: {
  tone?: NoticeTone;
  title?: React.ReactNode;
  children?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
  innerRef?: React.Ref<HTMLDivElement>;
}) {
  const { box, icon: Icon } = NOTICE[tone];
  return (
    <div ref={innerRef} tabIndex={innerRef ? -1 : undefined} role={tone === "danger" ? "alert" : "status"} className={cx("flex items-start gap-2.5 rounded-[16px] px-4 py-3 text-sm leading-normal outline-none", box, className)}>
      <Icon aria-hidden className="mt-0.5 size-[18px] shrink-0" />
      <div className="min-w-0 flex-1 space-y-0.5">
        {title ? <b className="block font-semibold">{title}</b> : null}
        {children}
        {action ? <div className="pt-2">{action}</div> : null}
      </div>
    </div>
  );
}

const PRIMARY =
  "inline-flex min-h-11 items-center justify-center gap-[7px] rounded-[14px] bg-brand px-[18px] text-sm font-semibold whitespace-nowrap text-on-brand no-underline transition-colors hover:bg-brand-strong disabled:cursor-not-allowed disabled:opacity-45";

type PrimaryOwn = { icon?: LucideIcon; trailingIcon?: LucideIcon; loading?: boolean; className?: string; children: React.ReactNode };

/** The dark teal button of the boards (`.btn.pri`): 44 px tall, 14 px corners. A link with `href`, a button otherwise. */
export function PrimaryButton(props: PrimaryOwn & ({ href: string } & Omit<React.ComponentProps<typeof Link>, "href" | "className" | "children"> | ({ href?: undefined } & Omit<React.ComponentProps<"button">, "className" | "children">))) {
  const { icon: Icon, trailingIcon: Trailing, loading = false, className, children, ...rest } = props;
  const content = (
    <>
      {loading ? <LoaderCircle aria-hidden className="size-4 shrink-0 animate-spin" /> : Icon ? <Icon aria-hidden className="size-4 shrink-0" /> : null}
      {children}
      {Trailing ? <Trailing aria-hidden className="size-4 shrink-0" /> : null}
    </>
  );
  if (rest.href !== undefined) {
    const { href, ...link } = rest as { href: string } & Omit<React.ComponentProps<typeof Link>, "href">;
    return (
      <Link href={href} className={cx(PRIMARY, className)} {...link}>
        {content}
      </Link>
    );
  }
  const { type = "button", disabled, ...button } = rest as Omit<React.ComponentProps<"button">, "children" | "className">;
  return (
    <button type={type} disabled={disabled || loading} aria-busy={loading || undefined} className={cx(PRIMARY, className)} {...button}>
      {content}
    </button>
  );
}

export type ChipTone = "ok" | "info" | "warn" | "neutral" | "onBrand";

const CHIP: Record<ChipTone, string> = {
  ok: "bg-success-soft text-success",
  info: "bg-info-soft text-info",
  warn: "bg-warning-soft text-warning",
  neutral: "bg-surface-sunken text-ink-muted",
  onBrand: "bg-on-brand/15 text-on-brand",
};

/**
 * A 24 px chip with an icon and words, and a tooltip with its explanation (always in the DOM for screen readers; shown on hover and on
 * keyboard focus; Escape hides it). The tap area is 44 px tall (board "Badges"), so a phone can open the tooltip.
 */
export function TipChip({ tone, icon: Icon, label, description, className }: { tone: ChipTone; icon: LucideIcon; label: string; description: string; className?: string }) {
  const tip = useTooltip();
  return (
    <span className={cx("relative inline-flex", className)} {...tip.wrapperProps}>
      <span
        tabIndex={0}
        {...tip.triggerProps}
        className={cx(
          "relative inline-flex h-6 items-center gap-[5px] rounded-full pr-[9px] pl-[7px] text-xs font-semibold whitespace-nowrap",
          "after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:-translate-y-1/2 after:content-['']",
          CHIP[tone],
        )}
      >
        <Icon aria-hidden className="size-3.5 shrink-0" />
        {label}
      </span>
      <span
        {...tip.tooltipProps}
        className={
          tip.open
            ? cx(
                "absolute top-full z-20 mt-1 w-64 max-w-[80vw] rounded-control bg-surface p-3 text-xs leading-relaxed font-normal whitespace-normal text-ink shadow-pop",
                tip.alignEnd ? "right-0" : "left-0",
              )
            : "sr-only"
        }
      >
        {description}
      </span>
    </span>
  );
}

/**
 * One drawn bar of a chart that has a spoken summary on its parent (`role="img"`): a label line (words left, figure right) and a 14 px
 * round track. `swatchClass` is a fill from `lib/ui/chart-palette.ts` (`hatch`, `hatch-soft`, `pat-dots [--sw:…]`). A value above 0 always shows a sliver.
 */
export function SwatchBar({ label, valueText, pct, swatchClass, className }: { label: React.ReactNode; valueText: React.ReactNode; pct: number; swatchClass: string; className?: string }) {
  const clamped = Math.max(0, Math.min(100, pct));
  return (
    <div className={cx("flex min-w-0 flex-col gap-[7px]", className)}>
      <div className="flex justify-between gap-3 text-[13.5px]">
        <span className="min-w-0 text-ink-muted">{label}</span>
        <b className="shrink-0 font-semibold text-ink tabular-nums">{valueText}</b>
      </div>
      <div aria-hidden className="h-3.5 overflow-hidden rounded-full bg-surface p-0.5 shadow-[inset_0_0_0_1px_var(--p-line)]">
        <div className={cx("h-full rounded-full", swatchClass)} style={{ width: clamped > 0 ? `max(${clamped}%, 6px)` : "0%" }} />
      </div>
    </div>
  );
}

/** A spinner and one bold line: "Reading your website. This takes up to a minute." The spinner stops under reduced motion (globals.css). */
export function WorkingLine({ children, strong = false }: { children: React.ReactNode; /** Semibold: the ICP boards draw this line bold, the Offers board in the regular weight of the card. */ strong?: boolean }) {
  return (
    <p className={cx("m-0 flex items-center gap-3 text-base text-ink", strong ? "font-semibold" : "font-medium")}>
      <span aria-hidden className="size-[22px] shrink-0 animate-spin rounded-full border-[2.5px] border-line border-t-brand" />
      {children}
    </p>
  );
}

/** The development-only AI queue text in a small grey box (Offers choice W1): shown only while the AI step waits in development. */
export function DevQueueBox({ taskId, lastError }: { taskId: string; lastError?: string }) {
  return (
    <div className="space-y-2 rounded-[14px] bg-surface-sunken px-3.5 py-3 text-[13.5px] leading-normal text-ink-muted">
      <p className="m-0">
        Development mode: the AI step is handled by Claude Code in your IDE. Tell Claude Code: <code className="rounded bg-surface px-1.5 py-0.5 text-[12.5px] text-ink">process the pending AI tasks</code>. This page updates by itself when the answer is saved.
      </p>
      <p className="m-0">
        Task <code className="rounded bg-surface px-1.5 py-0.5 text-[12.5px] text-ink">{taskId}</code>
      </p>
      {lastError ? (
        <Notice tone="warn" title="The last answer was rejected" className="mt-1">
          {lastError}
        </Notice>
      ) : null}
    </div>
  );
}

/** A grey placeholder block (decoration: the page announces "Loading" once on its status line). Pulses gently; the pulse stops under reduced motion. */
export function SkeletonBlock({ className }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={cx(
        "animate-pulse rounded-[10px] bg-[linear-gradient(90deg,var(--p-surface-sunken),color-mix(in_srgb,var(--p-surface-sunken)_50%,var(--p-surface)),var(--p-surface-sunken))]",
        className,
      )}
    />
  );
}

/** A white placeholder card with a title bar and the given blocks inside. */
export function SkeletonCard({ className, children }: { className?: string; children?: React.ReactNode }) {
  return (
    <div aria-hidden className={cx("flex min-w-0 flex-col gap-3.5 rounded-card bg-surface p-5 shadow-card sm:p-6", className)}>
      <SkeletonBlock className="h-[18px] w-[45%]" />
      {children}
    </div>
  );
}

/**
 * The empty and "blocked" panel of the boards (Offers "No offers yet", "Choose your niche first"; ICP "No ICP yet"): a white card around a dashed box with
 * an icon, a bold title, one muted line and an optional action.
 */
export function EmptyPanel({ icon: Icon, title, children, action }: { icon: LucideIcon; title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="rounded-card bg-surface p-5 text-ink shadow-card sm:p-6">
      <div className="flex flex-col items-center gap-2 rounded-[16px] border border-dashed border-brand/40 px-4 py-6 text-center">
        <Icon aria-hidden className="size-6 text-brand" strokeWidth={1.8} />
        <h2 className="m-0 text-base font-bold">{title}</h2>
        {children ? <p className="m-0 max-w-2xl text-[13px] text-pretty text-ink-muted">{children}</p> : null}
        {action ? <div className="pt-2">{action}</div> : null}
      </div>
    </section>
  );
}
