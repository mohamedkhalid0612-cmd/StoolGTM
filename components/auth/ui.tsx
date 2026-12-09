"use client";

import { useId, useState } from "react";
import { CircleAlert, CircleCheck, Eye, EyeOff, LoaderCircle, TriangleAlert, type LucideIcon } from "lucide-react";
import { cx } from "@/lib/ui/cx";

/**
 * The form pieces of the sign-in, create-account and setup pages (CR-012 sign-in board). Same wiring as TextField,
 * PasswordField and Alert (label above, hint and error linked with aria-describedby, errors announced), drawn the way the
 * board draws them: inputs sit on the sunken surface with a line-strong edge (3.62:1 against white, 3.09:1 against the
 * page, so the edge is always visible), a 2 px red edge plus a warning shape and words for an error (never colour alone),
 * 16 px typed text (phones do not zoom in), notices with a shape and a title. Tokens only.
 */

const INPUT =
  "block min-h-11 w-full rounded-[12px] border-0 bg-surface-sunken px-3 text-base text-ink shadow-[inset_0_0_0_1px_var(--p-line-strong)] placeholder:text-ink-muted " +
  "aria-[invalid=true]:shadow-[inset_0_0_0_2px_var(--p-danger)] disabled:cursor-not-allowed disabled:opacity-60";

interface FieldChrome {
  label: string;
  hint?: string;
  error?: string;
}

export interface AuthFieldProps extends FieldChrome, Omit<React.ComponentProps<"input">, "id"> {
  id?: string;
}

function Hint({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <p id={id} className="m-0 text-[13.5px] leading-[1.45] text-ink-muted">
      {children}
    </p>
  );
}

/** The error under a field: a live region (so it is announced when it appears) with a warning shape and the words. */
function FieldMessage({ id, message }: { id: string; message?: string }) {
  return (
    <p id={id} role="alert" className={cx("m-0 flex items-start gap-1.5 text-[13px] leading-[1.4] font-medium text-danger", !message && "hidden")}>
      {message ? <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" /> : null}
      <span>{message}</span>
    </p>
  );
}

export function AuthTextField({ label, hint, error, id, className, ...rest }: AuthFieldProps) {
  const auto = useId();
  const inputId = id ?? auto;
  const hintId = `${inputId}-hint`;
  const errorId = `${inputId}-error`;
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(" ") || undefined;
  return (
    <div className={cx("flex flex-col gap-1.5", className)}>
      <label htmlFor={inputId} className="block text-[13px] font-semibold text-ink">
        {label}
      </label>
      <input id={inputId} className={INPUT} aria-invalid={error ? true : undefined} aria-describedby={describedBy} {...rest} />
      {hint ? <Hint id={hintId}>{hint}</Hint> : null}
      <FieldMessage id={errorId} message={error} />
    </div>
  );
}

/** Password input with the show/hide button inside the box (44 px target, keyboard reachable, announces its state). */
export function AuthPasswordField({ label, hint, error, id, className, ...rest }: Omit<AuthFieldProps, "type">) {
  const auto = useId();
  const inputId = id ?? auto;
  const hintId = `${inputId}-hint`;
  const errorId = `${inputId}-error`;
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(" ") || undefined;
  const [visible, setVisible] = useState(false);
  return (
    <div className={cx("flex flex-col gap-1.5", className)}>
      <label htmlFor={inputId} className="block text-[13px] font-semibold text-ink">
        {label}
      </label>
      <div className="relative">
        <input
          id={inputId}
          type={visible ? "text" : "password"}
          className={cx(INPUT, "pr-12")}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          {...rest}
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? "Hide password" : "Show password"}
          aria-pressed={visible}
          className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-[10px] text-ink-muted hover:text-ink"
        >
          {visible ? <EyeOff className="size-5" aria-hidden="true" /> : <Eye className="size-5" aria-hidden="true" />}
        </button>
      </div>
      {hint ? <Hint id={hintId}>{hint}</Hint> : null}
      <FieldMessage id={errorId} message={error} />
    </div>
  );
}

type NoticeTone = "warning" | "danger" | "success";

const NOTICE: Record<NoticeTone, { box: string; icon: LucideIcon }> = {
  warning: { box: "bg-warning-soft text-warning", icon: TriangleAlert },
  danger: { box: "bg-danger-soft text-danger", icon: CircleAlert },
  success: { box: "bg-success-soft text-success", icon: CircleCheck },
};

/** A notice above the fields: an icon shape, a bold title and the words. Errors are announced at once, others politely. */
export function AuthNotice({ tone, title, children }: { tone: NoticeTone; title: string; children?: React.ReactNode }) {
  const { box, icon: Icon } = NOTICE[tone];
  return (
    <div role={tone === "danger" ? "alert" : "status"} className={cx("flex items-start gap-2.5 rounded-2xl px-4 py-3 text-sm leading-normal", box)}>
      <Icon aria-hidden className="mt-0.5 size-[18px] shrink-0" />
      <div className="min-w-0">
        <p className="m-0 font-[650]">{title}</p>
        {children ? <div className="text-pretty">{children}</div> : null}
      </div>
    </div>
  );
}

const BUTTON =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-[14px] px-[18px] text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60";

const BUTTON_VARIANTS = {
  primary: "bg-brand text-on-brand hover:bg-brand-strong",
  secondary: "bg-surface-sunken text-ink hover:bg-[color-mix(in_srgb,var(--p-surface-sunken)_70%,var(--p-line-strong))]",
} as const;

/** The dark brand button (or the grey one). While `loading` it keeps its label, shows a spinner, is disabled and says it is busy. */
export function AuthButton({
  variant = "primary",
  loading = false,
  className,
  children,
  disabled,
  type = "button",
  ...rest
}: { variant?: keyof typeof BUTTON_VARIANTS; loading?: boolean } & React.ComponentProps<"button">) {
  return (
    <button type={type} disabled={disabled || loading} aria-busy={loading || undefined} className={cx(BUTTON, BUTTON_VARIANTS[variant], className)} {...rest}>
      {loading ? <LoaderCircle aria-hidden className="size-4 animate-spin" /> : null}
      {children}
    </button>
  );
}
