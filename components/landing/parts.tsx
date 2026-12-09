import { Check, CircleCheck, CircleHelp, Info, type LucideIcon } from "lucide-react";
import { cx } from "@/lib/ui/cx";
import { CARD, CARD_SUNKEN } from "./styles";

/**
 * Small server-rendered pieces shared by the landing sections. Nothing here needs JavaScript in the browser.
 */

/** A white bento card. `as` picks the element; named cards pass `aria-label`. */
export function SectionCard({
  as: Tag = "section",
  tone = "surface",
  className,
  children,
  ...rest
}: { as?: "section" | "div" | "li" | "article"; tone?: "surface" | "sunken"; className?: string; children: React.ReactNode } & Omit<React.HTMLAttributes<HTMLElement>, "className" | "children">) {
  return (
    <Tag className={cx(tone === "sunken" ? CARD_SUNKEN : CARD, "flex-1", className)} {...rest}>
      {children}
    </Tag>
  );
}

/** The "Sample data" label (an outlined pill with an info icon). It is drawn on every product sample, never read out on its own. */
export function SampleTag({ className }: { className?: string }) {
  return (
    <span
      className={cx(
        "inline-flex min-h-[26px] items-center gap-1.5 rounded-full bg-surface px-2.5 text-xs font-semibold whitespace-nowrap text-ink-muted shadow-[inset_0_0_0_1px_var(--p-line-strong)]",
        className,
      )}
    >
      <Info aria-hidden className="size-3.5 shrink-0" strokeWidth={1.8} />
      Sample data
    </span>
  );
}

type ChipTone = "success" | "neutral" | "info";

const CHIP_TONES: Record<ChipTone, string> = {
  success: "bg-success-soft text-success",
  neutral: "bg-surface-sunken text-ink-muted",
  info: "bg-info-soft text-info",
};

/** A 24 px status chip (Met, Unknown, Researched, Coming soon). The words carry the meaning; the icon is decoration. */
export function Chip({ tone = "success", icon: Icon, className, children }: { tone?: ChipTone; icon?: LucideIcon; className?: string; children: React.ReactNode }) {
  return (
    <span className={cx("inline-flex h-6 shrink-0 items-center gap-[5px] rounded-full px-[9px] text-xs font-semibold whitespace-nowrap", CHIP_TONES[tone], Icon && "pr-[9px] pl-[7px]", className)}>
      {Icon ? <Icon aria-hidden className="size-[13px] shrink-0" /> : null}
      {children}
    </span>
  );
}

/** "Met" and "Unknown" per criterion (Landing choice F1): the product's own result, never a 0-100 number. */
export function ResultChip({ result, className }: { result: "met" | "unknown"; className?: string }) {
  return result === "met" ? (
    <Chip tone="success" icon={CircleCheck} className={className}>
      Met
    </Chip>
  ) : (
    <Chip tone="neutral" icon={CircleHelp} className={className}>
      Unknown
    </Chip>
  );
}

/** A ticked line (rules, the two ticks under the hero buttons, the checks of a draft). */
export function TickList({ items, className, itemClassName }: { items: readonly string[]; className?: string; itemClassName?: string }) {
  return (
    <ul className={cx("m-0 flex list-none p-0", className)}>
      {items.map((t) => (
        <li key={t} className={cx("flex items-start gap-2", itemClassName)}>
          <Check aria-hidden className="mt-[3px] size-4 shrink-0 text-success" strokeWidth={2.6} />
          <span>{t}</span>
        </li>
      ))}
    </ul>
  );
}
