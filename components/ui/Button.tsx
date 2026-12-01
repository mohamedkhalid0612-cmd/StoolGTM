import { LoaderCircle } from "lucide-react";
import { cx } from "@/lib/ui/cx";

type Variant = "primary" | "accent" | "secondary" | "ghost" | "danger";

const VARIANTS: Record<Variant, string> = {
  primary: "bg-primary text-white border-primary hover:bg-secondary hover:border-secondary",
  accent: "bg-accent text-primary border-accent hover:bg-accent-hover hover:border-accent-hover",
  secondary: "bg-card text-primary border-line hover:border-primary",
  ghost: "bg-transparent text-primary border-transparent hover:bg-primary/5",
  danger: "bg-danger text-white border-danger hover:opacity-90",
};

export interface ButtonProps extends React.ComponentProps<"button"> {
  variant?: Variant;
  loading?: boolean;
}

/** 44px minimum target. While `loading` the button is disabled and announces the busy state. */
export function Button({ variant = "primary", loading = false, className, children, disabled, type = "button", ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cx(
        "inline-flex min-h-11 items-center justify-center gap-2 rounded-full border px-5 text-sm font-semibold transition-colors",
        "disabled:cursor-not-allowed disabled:opacity-60",
        VARIANTS[variant],
        className,
      )}
      {...rest}
    >
      {loading ? <LoaderCircle aria-hidden className="size-4 animate-spin" /> : null}
      {children}
    </button>
  );
}
