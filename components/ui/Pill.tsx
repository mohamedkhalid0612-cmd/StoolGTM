import Link from "next/link";
import { ChevronDown, type LucideIcon } from "lucide-react";
import { cx } from "@/lib/ui/cx";
import type { Swatch } from "@/lib/ui/chart-palette";

/**
 * Pills (CR-012 elements board C, D and H). Header pills and buttons have 14 px corners; chips and filter pills are fully
 * round. Every pill you can press is at least 44 px tall.
 *
 *   <Pill tone="success">Researched</Pill>                               a 24 px chip (not interactive)
 *   <PillButton icon={Plus} variant="accent" href="/import">Add companies</PillButton>
 *   <PillButton variant="filter" pressed={on} swatch={STATUS_SWATCH.ON_HOLD} onClick={…}>On hold · 31</PillButton>
 *   <PillSelect label="Group the research line by" value={g} onChange={setG} options={[{ value: "day", label: "Daily" }, …]} />
 */

type ChipTone = "accent" | "success" | "warning";

const CHIP_TONES: Record<ChipTone, string> = {
  accent: "bg-accent-soft text-brand",
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
};

/** Small round chip: a status word, a role, "New". `icon` is decorative; the words carry the meaning. */
export function Pill({ tone = "accent", icon: Icon, children, className }: { tone?: ChipTone; icon?: LucideIcon; children: React.ReactNode; className?: string }) {
  return (
    <span className={cx("inline-flex h-6 items-center gap-1 rounded-full px-[9px] text-xs font-semibold whitespace-nowrap", CHIP_TONES[tone], className)}>
      {Icon ? <Icon aria-hidden className="size-3.5 shrink-0" /> : null}
      {children}
    </span>
  );
}

type PillVariant = "sunken" | "accent" | "surface" | "filter";
type PillSize = "md" | "sm";

const VARIANTS: Record<PillVariant, string> = {
  // Secondary grey pill; hover mixes in a little of line-strong, as the elements board draws it.
  sunken: "bg-surface-sunken text-ink hover:bg-[color-mix(in_srgb,var(--p-surface-sunken)_70%,var(--p-line-strong))]",
  // Jade: one per page ("Add companies"). Ink on jade is 6.87:1, 5.67:1 on hover.
  accent: "bg-accent font-semibold text-on-accent hover:bg-accent-strong",
  // White pill on a tinted panel (the preset questions of the AI box).
  surface: "bg-surface text-ink hover:bg-surface-sunken",
  // Filter pill: white with a line-strong edge; pressed is the dark brand pill.
  filter:
    "rounded-full bg-surface text-ink shadow-[inset_0_0_0_1px_var(--p-line-strong)] hover:bg-surface-sunken aria-pressed:bg-brand aria-pressed:text-on-brand aria-pressed:shadow-none aria-pressed:hover:bg-brand-strong",
};

const SIZES: Record<PillSize, string> = {
  md: "min-h-11 gap-1.5 rounded-[14px] px-4 text-sm",
  sm: "min-h-11 gap-1.5 rounded-[12px] px-3.5 text-[13.5px]",
};

const BASE =
  "inline-flex items-center justify-center font-medium whitespace-nowrap no-underline transition-colors disabled:cursor-not-allowed disabled:opacity-45";

interface PillContentProps {
  icon?: LucideIcon;
  trailingIcon?: LucideIcon;
  /** A legend square in front of the words (filter pills by status). */
  swatch?: Swatch;
  loading?: boolean;
  children: React.ReactNode;
}

function PillContent({ icon: Icon, trailingIcon: Trailing, swatch, loading, children }: PillContentProps) {
  return (
    <>
      {loading ? (
        <span aria-hidden className="size-4 shrink-0 animate-spin rounded-full border-2 border-current/35 border-t-current" />
      ) : Icon ? (
        <Icon aria-hidden className="size-4 shrink-0" />
      ) : null}
      {swatch ? <span aria-hidden className={cx("size-3.5 shrink-0 rounded-[4px]", swatch.className)} /> : null}
      {children}
      {Trailing ? <Trailing aria-hidden className="size-[15px] shrink-0" /> : null}
    </>
  );
}

type PillButtonOwn = PillContentProps & {
  variant?: PillVariant;
  size?: PillSize;
  /** Filter pills: on or off, read out as "pressed". */
  pressed?: boolean;
  className?: string;
};

export type PillButtonProps =
  | (PillButtonOwn & Omit<React.ComponentProps<"button">, "children" | "className"> & { href?: undefined })
  | (PillButtonOwn & Omit<React.ComponentProps<typeof Link>, "children" | "className"> & { href: React.ComponentProps<typeof Link>["href"] });

/**
 * A pill you can press: a `<button>` (with `onClick`) or a link (with `href`). `loading` shows a spinner, disables the
 * button and sets `aria-busy`; `disabled` dims it. Variants: sunken (grey, default), accent (jade), surface (white), filter.
 */
export function PillButton(props: PillButtonProps) {
  const { variant = "sunken", size = "md", pressed, className, icon, trailingIcon, swatch, loading = false, children, ...rest } = props;
  const cls = cx(BASE, SIZES[size], VARIANTS[variant], className);
  const content = (
    <PillContent icon={icon} trailingIcon={trailingIcon} swatch={swatch} loading={loading}>
      {children}
    </PillContent>
  );
  if (rest.href !== undefined) {
    const linkProps = rest as Omit<React.ComponentProps<typeof Link>, "children" | "className">;
    return (
      <Link {...linkProps} className={cls}>
        {content}
      </Link>
    );
  }
  const { type = "button", disabled, ...buttonProps } = rest as Omit<React.ComponentProps<"button">, "children" | "className">;
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      aria-pressed={variant === "filter" || pressed !== undefined ? !!pressed : undefined}
      className={cls}
      {...buttonProps}
    >
      {content}
    </button>
  );
}

export interface PillSelectOption {
  value: string;
  label: string;
}

/**
 * A grey pill that is a native `<select>` (elements board D, "Daily ▾"): native keyboard and screen-reader behaviour,
 * the phone's own picker. `label` is the accessible name; it is visually hidden unless `showLabel`.
 */
export function PillSelect({
  label,
  value,
  onChange,
  options,
  showLabel = false,
  disabled,
  name,
  id,
  className,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly PillSelectOption[];
  showLabel?: boolean;
  disabled?: boolean;
  name?: string;
  id?: string;
  className?: string;
}) {
  return (
    <label className={cx("inline-flex items-center gap-2 text-sm", className)}>
      <span className={showLabel ? "font-semibold text-ink" : "sr-only"}>{label}</span>
      <span className="relative inline-flex">
        <select
          id={id}
          name={name}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          className={cx(
            "min-h-11 appearance-none rounded-[14px] bg-surface-sunken py-0 pr-9 pl-4 text-sm font-medium text-ink transition-colors",
            "hover:bg-[color-mix(in_srgb,var(--p-surface-sunken)_70%,var(--p-line-strong))] disabled:cursor-not-allowed disabled:opacity-45",
          )}
        >
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <ChevronDown aria-hidden className="pointer-events-none absolute top-1/2 right-3 size-[15px] -translate-y-1/2 text-ink" />
      </span>
    </label>
  );
}
