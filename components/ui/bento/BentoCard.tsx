"use client";

import { useId } from "react";
import { cx } from "@/lib/ui/cx";
import { CardMenu, type CardMenuAction } from "./CardMenu";

/**
 * The bento card (elements board E "Card anatomy" and "Card tones"; design-direction §2.2 Cards).
 *
 *   <BentoCard title="Research finished" description="vs 5 Oct – 3 Nov (358)" menu={[{ label: "Open Companies", href: "/companies" }]}>
 *     …figure, chart…
 *   </BentoCard>
 *
 * - 24 px corners and padding (20 px padding below 640 px), white, a 1 px light top edge and a soft wide shadow.
 * - The title is 20 px / 500 (`titleAs` h2 by default; use h3 under a section heading). The card is a `<section>` named by
 *   its title (`aria-labelledby`), so screen readers list it as a region with that name.
 * - Header: title and an optional `description` (13 px, muted) on the left; `actions` (any controls) and the "…" menu on
 *   the right. The menu is drawn only when `menu` has actions.
 * - Tones: `surface` (default), `sunken` (grey, flat: read-only help such as "How the checks work") and `brand` (dark teal
 *   with white text: the one number that matters most; focus rings turn white there).
 * - Inside a BentoCell the card grows to the cell's height. `bodyClassName` styles the body column (gap 14 px).
 * - `busy` marks the card `aria-busy` while its numbers load (put a BentoSkeleton or a status line inside).
 */
type Tone = "surface" | "sunken" | "brand";

const TONES: Record<Tone, string> = {
  surface: "bg-surface text-ink shadow-card",
  sunken: "bg-surface-sunken text-ink",
  brand: "on-dark bg-brand text-on-brand shadow-[0_16px_40px_-20px_color-mix(in_srgb,var(--p-brand)_60%,transparent)]",
};

export interface BentoCardProps extends Omit<React.HTMLAttributes<HTMLElement>, "title" | "className" | "children"> {
  title: React.ReactNode;
  titleAs?: "h2" | "h3";
  description?: React.ReactNode;
  actions?: React.ReactNode;
  menu?: readonly CardMenuAction[];
  /** Accessible name of the "…" button. Default "Card actions". */
  menuLabel?: string;
  tone?: Tone;
  as?: "section" | "article" | "div" | "li";
  busy?: boolean;
  className?: string;
  bodyClassName?: string;
  children?: React.ReactNode;
}

export function BentoCard({
  title,
  titleAs: Title = "h2",
  description,
  actions,
  menu,
  menuLabel,
  tone = "surface",
  as: Tag = "section",
  busy,
  className,
  bodyClassName,
  children,
  ...rest
}: BentoCardProps) {
  const titleId = useId();
  const hasMenu = !!menu && menu.length > 0;
  return (
    <Tag
      aria-labelledby={titleId}
      aria-busy={busy || undefined}
      className={cx("relative flex min-w-0 flex-1 flex-col gap-3.5 rounded-card p-5 sm:p-6", TONES[tone], className)}
      {...rest}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <Title id={titleId} className={cx("m-0 text-card-title font-medium", tone === "brand" ? "text-on-brand" : "text-ink")}>
            {title}
          </Title>
          {description ? (
            <div className={cx("mt-1.5 text-[13px] leading-snug", tone === "brand" ? "text-on-brand/85" : "text-ink-muted")}>{description}</div>
          ) : null}
        </div>
        {actions || hasMenu ? (
          <div className="flex shrink-0 items-center gap-2">
            {actions}
            {hasMenu ? <CardMenu actions={menu} label={menuLabel} /> : null}
          </div>
        ) : null}
      </div>
      {children !== undefined && children !== null ? <div className={cx("flex min-w-0 flex-1 flex-col gap-3.5", bodyClassName)}>{children}</div> : null}
    </Tag>
  );
}
