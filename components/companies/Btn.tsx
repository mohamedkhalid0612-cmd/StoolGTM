import Link from "next/link";
import { LoaderCircle } from "lucide-react";
import { cx } from "@/lib/ui/cx";

/**
 * The buttons of the Companies, Company and Holds boards (".btn pri / sec / ghost / dang" in the boards' CSS): 44 px tall, 14 px
 * corners, 14 px words at weight 600. A link looks the same when it has an `href`.
 *
 *   <Btn variant="pri" onClick={start}>Research again</Btn>      dark teal: the main action
 *   <Btn variant="sec" size="sm">Release hold</Btn>               grey: everything else
 *   <Btn variant="ghost">Clear filters</Btn>                      outlined
 *   <Btn variant="dang">Stop research</Btn>                       red: only when something is taken away
 *   <Btn variant="pri" href="/import">Import your first list</Btn>
 *
 * `loading` disables the button, shows a spinner and sets `aria-busy`. `full` makes it as wide as its box (phone cards).
 */
type Variant = "pri" | "sec" | "ghost" | "dang";

const VARIANTS: Record<Variant, string> = {
  pri: "bg-brand text-on-brand hover:bg-brand-strong",
  sec: "bg-surface-sunken text-ink hover:bg-[color-mix(in_srgb,var(--p-surface-sunken)_70%,var(--p-line-strong))]",
  ghost: "bg-transparent text-ink shadow-[inset_0_0_0_1px_var(--p-line)] hover:bg-surface-sunken",
  dang: "bg-danger text-on-brand hover:bg-[color-mix(in_srgb,var(--p-danger)_88%,var(--p-ink))]",
};

const BASE =
  "inline-flex min-h-11 cursor-pointer items-center justify-center gap-[7px] rounded-[14px] text-sm font-semibold whitespace-nowrap no-underline transition-colors disabled:cursor-not-allowed disabled:opacity-45 aria-disabled:cursor-not-allowed aria-disabled:opacity-45";

type Own = { variant?: Variant; size?: "md" | "sm"; full?: boolean; loading?: boolean; className?: string; children: React.ReactNode };

export type BtnProps =
  | (Own & Omit<React.ComponentProps<"button">, "children" | "className"> & { href?: undefined })
  | (Own & Omit<React.ComponentProps<typeof Link>, "children" | "className"> & { href: React.ComponentProps<typeof Link>["href"] });

export function Btn(props: BtnProps) {
  const { variant = "sec", size = "md", full, loading = false, className, children, ...rest } = props;
  const cls = cx(BASE, size === "sm" ? "px-3.5 text-[13.5px]" : "px-[18px]", VARIANTS[variant], full && "w-full", className);
  if (rest.href !== undefined) {
    return (
      <Link {...(rest as Omit<React.ComponentProps<typeof Link>, "children" | "className">)} className={cls}>
        {children}
      </Link>
    );
  }
  const { type = "button", disabled, ...buttonProps } = rest as Omit<React.ComponentProps<"button">, "children" | "className">;
  return (
    <button type={type} disabled={disabled || loading} aria-busy={loading || undefined} className={cls} {...buttonProps}>
      {loading ? <LoaderCircle aria-hidden className="size-4 animate-spin" /> : null}
      {children}
    </button>
  );
}
