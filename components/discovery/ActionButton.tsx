import Link from "next/link";
import { LoaderCircle, type LucideIcon } from "lucide-react";
import { cx } from "@/lib/ui/cx";

/**
 * The page's buttons as the Find companies board draws them (`.btn pri` and `.btn sec`): 14 px corners, at least 44 px tall.
 * The component library's PillButton has the grey and the jade pill but no dark teal one, so the dark teal "primary" button lives here (Discover only).
 *
 *   <ActionButton icon={Search} onClick={start} loading={starting}>Find companies</ActionButton>
 *   <ActionButton variant="secondary" icon={X} aria-label="Remove Acme">Remove</ActionButton>
 *   <ActionButton href="/offers">Go to Offers</ActionButton>
 *
 * - `loading` shows a spinner, disables the button and sets `aria-busy`.
 * - A long label wraps instead of running off the card (`wrap`): the "Confirm and start research for 18 companies" button.
 */
const BASE =
  "inline-flex min-h-11 items-center justify-center gap-[7px] rounded-control px-[18px] text-sm font-semibold no-underline transition-colors disabled:cursor-not-allowed disabled:opacity-45";

const VARIANTS = {
  primary: "bg-brand text-on-brand hover:bg-brand-strong hover:text-on-brand",
  secondary: "bg-surface-sunken text-ink hover:bg-[color-mix(in_srgb,var(--p-surface-sunken)_70%,var(--p-line-strong))] hover:text-ink",
} as const;

type Own = { variant?: keyof typeof VARIANTS; icon?: LucideIcon; loading?: boolean; wrap?: boolean; className?: string; children: React.ReactNode };

export type ActionButtonProps =
  | (Own & Omit<React.ComponentProps<"button">, "children" | "className"> & { href?: undefined })
  | (Own & Omit<React.ComponentProps<typeof Link>, "children" | "className"> & { href: React.ComponentProps<typeof Link>["href"] });

export function ActionButton(props: ActionButtonProps) {
  const { variant = "primary", icon: Icon, loading = false, wrap = false, className, children, ...rest } = props;
  const cls = cx(BASE, VARIANTS[variant], wrap ? "py-2.5 text-left leading-snug whitespace-normal" : "whitespace-nowrap", className);
  const content = (
    <>
      {loading ? <LoaderCircle aria-hidden className="size-4 shrink-0 animate-spin" /> : Icon ? <Icon aria-hidden className="size-4 shrink-0" /> : null}
      {children}
    </>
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
    <button type={type} disabled={disabled || loading} aria-busy={loading || undefined} className={cls} {...buttonProps}>
      {content}
    </button>
  );
}
