"use client";

import { useEffect, useId, useRef } from "react";
import { ChevronDown, CircleAlert, CircleCheck, Info, LoaderCircle, TriangleAlert, type LucideIcon } from "lucide-react";
import { cx } from "@/lib/ui/cx";

/**
 * Small board pieces shared by the Import, Lists and Members pages (CR-012 boards "Import, add by hand, import detail",
 * "Holds and Lists" and "Members"). The component library has no form controls, notices or confirm window yet, so they live
 * here, in this feature's folder, and use the tokens only (no raw colours).
 *
 *   <Banner tone="danger" title="Not added">The upload did not finish.</Banner>
 *   <Btn variant="primary" loading={busy}>Add to list</Btn>
 *   <TextInput label="Email" value={v} onChange={…} error={err} />
 *   <ConfirmWindow open title="Remove x?" confirmLabel="Remove entry" tone="danger" onConfirm={…} onCancel={…}>…</ConfirmWindow>
 */

/** The "Back to imports" link above a page title (13 px, underlined, 44 px tall). */
export const BACK_LINK = "mb-3 inline-flex min-h-11 items-center gap-1.5 text-[13px] font-semibold text-link underline underline-offset-[3px]";

// ---- Notices ----------------------------------------------------------------------------------------------------------

type BannerTone = "info" | "ok" | "warn" | "danger";

const BANNER_TONES: Record<BannerTone, { box: string; icon: LucideIcon }> = {
  info: { box: "bg-info-soft text-info", icon: Info },
  ok: { box: "bg-success-soft text-success", icon: CircleCheck },
  warn: { box: "bg-warning-soft text-warning", icon: TriangleAlert },
  danger: { box: "bg-danger-soft text-danger", icon: CircleAlert },
};

/** A notice box (the boards' `.banner`): a 16 px round soft box with an icon, a bold title and the text. Errors are announced at once. */
export function Banner({
  tone = "info",
  title,
  children,
  className,
  role,
  ...rest
}: { tone?: BannerTone; title?: React.ReactNode; children?: React.ReactNode } & Omit<React.ComponentProps<"div">, "title">) {
  const { box, icon: Icon } = BANNER_TONES[tone];
  return (
    <div role={role ?? (tone === "danger" ? "alert" : "status")} className={cx("flex items-start gap-2.5 rounded-2xl px-4 py-3 text-sm leading-normal", box, className)} {...rest}>
      <Icon aria-hidden className="mt-0.5 size-[18px] shrink-0" />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 [&_p]:m-0 [&_ul]:m-0 [&_ul]:list-disc [&_ul]:pl-[18px]">
        {title ? <b className="block font-semibold [overflow-wrap:anywhere]">{title}</b> : null}
        {children}
      </div>
    </div>
  );
}

/** A dashed empty box (the boards' `.empt2`): icon, a bold title and one sentence. */
export function EmptyBox({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-[18px] border-[1.5px] border-dashed border-line-strong px-4 py-7 text-center">
      <Icon aria-hidden className="size-8 text-brand" />
      <h2 className="m-0 text-base leading-snug font-bold">{title}</h2>
      {children ? <p className="m-0 text-[13px] text-ink-muted [text-wrap:pretty]">{children}</p> : null}
    </div>
  );
}

/** Grey placeholder while a card loads. Decorative: put it inside a `role="status"` region with a label. */
export function SkeletonBlock({ className }: { className?: string }) {
  return <div aria-hidden className={cx("animate-pulse rounded-2xl bg-surface-sunken", className)} />;
}

// ---- Buttons ----------------------------------------------------------------------------------------------------------

type BtnVariant = "primary" | "secondary" | "soft" | "danger";

const BTN_VARIANTS: Record<BtnVariant, string> = {
  primary: "bg-brand text-on-brand hover:bg-brand-strong",
  secondary: "bg-surface-sunken text-ink hover:bg-[color-mix(in_srgb,var(--p-surface-sunken)_70%,var(--p-line-strong))]",
  soft: "bg-danger-soft text-danger hover:bg-[color-mix(in_srgb,var(--p-danger-soft)_85%,var(--p-danger))]",
  danger: "bg-danger text-on-brand hover:opacity-90",
};

export const btnClass = (variant: BtnVariant = "primary", size: "md" | "sm" = "md") =>
  cx(
    "inline-flex min-h-11 items-center justify-center gap-[7px] rounded-[14px] font-semibold whitespace-nowrap no-underline transition-colors disabled:cursor-not-allowed disabled:opacity-45",
    size === "md" ? "px-[18px] text-sm" : "px-3.5 text-[13.5px]",
    BTN_VARIANTS[variant],
  );

/** The boards' button: 14 px corners, at least 44 px tall. While `loading` it is disabled, shows a spinner and says it is busy. */
export function Btn({
  variant = "primary",
  size = "md",
  loading = false,
  icon: Icon,
  className,
  children,
  disabled,
  type = "button",
  ...rest
}: { variant?: BtnVariant; size?: "md" | "sm"; loading?: boolean; icon?: LucideIcon } & React.ComponentProps<"button">) {
  return (
    <button type={type} disabled={disabled || loading} aria-busy={loading || undefined} className={cx(btnClass(variant, size), className)} {...rest}>
      {loading ? <LoaderCircle aria-hidden className="size-4 animate-spin motion-reduce:animate-none" /> : Icon ? <Icon aria-hidden className="size-4" /> : null}
      {children}
    </button>
  );
}

// ---- Form controls ----------------------------------------------------------------------------------------------------

export const INPUT_BOX =
  "block min-h-11 w-full rounded-xl px-3 text-sm text-ink shadow-[inset_0_0_0_1px_var(--p-line-strong)] placeholder:text-ink-muted " +
  "aria-[invalid=true]:shadow-[inset_0_0_0_2px_var(--p-danger)] disabled:cursor-not-allowed disabled:text-ink-muted disabled:shadow-none";

function wiring(id: string, hint?: string, error?: string) {
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  return { hintId, errorId, describedBy: [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(" ") || undefined };
}

/** A hint line under a control (12 px, muted). */
export function Hint({ id, children }: { id?: string; children: React.ReactNode }) {
  return (
    <p id={id} className="m-0 text-xs leading-snug text-ink-muted">
      {children}
    </p>
  );
}

/** A field error. The element stays in the page (hidden while empty) so a new message is announced. */
export function FieldMessage({ id, message }: { id: string; message?: string }) {
  return (
    <p id={id} role="alert" className={cx("m-0 flex items-center gap-1.5 text-[13px] font-medium text-danger", !message && "hidden")}>
      {message ? <CircleAlert aria-hidden className="size-3.5 shrink-0" /> : null}
      {message}
    </p>
  );
}

interface FieldProps {
  label: string;
  hint?: string;
  error?: string;
  /** Wrapper classes, for example a maximum width. */
  wrapClassName?: string;
}

export function FieldLabel({ htmlFor, children }: { htmlFor?: string; children: React.ReactNode }) {
  return (
    <label htmlFor={htmlFor} className="block text-[13px] font-semibold text-ink">
      {children}
    </label>
  );
}

export function TextInput({ label, hint, error, wrapClassName, id, className, ...rest }: FieldProps & Omit<React.ComponentProps<"input">, "id"> & { id?: string }) {
  const auto = useId();
  const inputId = id ?? auto;
  const w = wiring(inputId, hint, error);
  return (
    <div className={cx("flex min-w-0 flex-col gap-1.5", wrapClassName)}>
      <FieldLabel htmlFor={inputId}>{label}</FieldLabel>
      <input id={inputId} className={cx(INPUT_BOX, "bg-surface disabled:bg-surface-sunken", className)} aria-invalid={error ? true : undefined} aria-describedby={w.describedBy} {...rest} />
      {hint ? <Hint id={w.hintId}>{hint}</Hint> : null}
      <FieldMessage id={w.errorId} message={error} />
    </div>
  );
}

export function TextAreaInput({ label, hint, error, wrapClassName, id, className, ...rest }: FieldProps & Omit<React.ComponentProps<"textarea">, "id"> & { id?: string }) {
  const auto = useId();
  const inputId = id ?? auto;
  const w = wiring(inputId, hint, error);
  return (
    <div className={cx("flex min-w-0 flex-col gap-1.5", wrapClassName)}>
      <FieldLabel htmlFor={inputId}>{label}</FieldLabel>
      <textarea id={inputId} className={cx(INPUT_BOX, "min-h-24 bg-surface py-3", className)} aria-invalid={error ? true : undefined} aria-describedby={w.describedBy} {...rest} />
      {hint ? <Hint id={w.hintId}>{hint}</Hint> : null}
      <FieldMessage id={w.errorId} message={error} />
    </div>
  );
}

/** A native select drawn as the boards' grey field with a chevron. */
export function SelectInput({
  label,
  hint,
  error,
  wrapClassName,
  id,
  className,
  children,
  ...rest
}: FieldProps & Omit<React.ComponentProps<"select">, "id"> & { id?: string }) {
  const auto = useId();
  const inputId = id ?? auto;
  const w = wiring(inputId, hint, error);
  return (
    <div className={cx("flex min-w-0 flex-col gap-1.5", wrapClassName)}>
      <FieldLabel htmlFor={inputId}>{label}</FieldLabel>
      <div className="relative">
        <select id={inputId} className={cx(INPUT_BOX, "appearance-none bg-surface-sunken pr-9", className)} aria-invalid={error ? true : undefined} aria-describedby={w.describedBy} {...rest}>
          {children}
        </select>
        <ChevronDown aria-hidden className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-ink" />
      </div>
      {hint ? <Hint id={w.hintId}>{hint}</Hint> : null}
      <FieldMessage id={w.errorId} message={error} />
    </div>
  );
}

/** A checkbox drawn as the boards' 20 px rounded box with a check, in a row at least 44 px tall. The native input stays (keyboard, forms). */
export function CheckBox({
  id,
  checked,
  onChange,
  disabled,
  children,
  className,
  describedBy,
  invalid,
}: {
  id: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  children: React.ReactNode;
  className?: string;
  describedBy?: string;
  invalid?: boolean;
}) {
  return (
    <label htmlFor={id} className={cx("flex min-h-11 cursor-pointer items-start gap-2.5 py-1.5 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60", className)}>
      <span className="relative mt-px inline-flex size-5 shrink-0">
        <input
          id={id}
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          className="peer size-5 cursor-[inherit] appearance-none rounded-md bg-surface shadow-[inset_0_0_0_1.5px_var(--p-line-strong)] checked:bg-brand checked:shadow-none aria-[invalid=true]:shadow-[inset_0_0_0_2px_var(--p-danger)]"
        />
        <svg aria-hidden viewBox="0 0 20 20" className="pointer-events-none absolute inset-0 hidden size-5 fill-none stroke-on-brand stroke-[2.2] peer-checked:block" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5.5 10.5l3 3 6-7" />
        </svg>
      </span>
      <span className="min-w-0 text-sm">{children}</span>
    </label>
  );
}

// ---- Confirm window ---------------------------------------------------------------------------------------------------

/**
 * Confirm window on the native <dialog> (the boards' `.dlg`): focus is trapped, Escape cancels, focus returns to the
 * control that opened it, and the safe choice (Cancel) takes focus first. `tone="danger"` is a red confirm button, only when
 * the action takes something away (Holds and Lists choice 8); otherwise the dark teal main button.
 */
export function ConfirmWindow({
  open,
  title,
  children,
  confirmLabel,
  busy,
  tone = "primary",
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: React.ReactNode;
  children: React.ReactNode;
  confirmLabel: string;
  busy?: boolean;
  tone?: "primary" | "danger";
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      className="m-auto w-[calc(100%-2rem)] max-w-md flex-col gap-3.5 rounded-card bg-surface p-6 text-ink shadow-lift backdrop:bg-ink/40 open:flex"
    >
      <h2 id={titleId} className="m-0 text-xl leading-snug font-semibold [overflow-wrap:anywhere] [text-wrap:balance]">
        {title}
      </h2>
      <div className="flex flex-col gap-2.5 text-sm leading-[1.55] text-ink-muted">{children}</div>
      <div className="flex flex-wrap justify-end gap-2">
        <Btn variant="secondary" onClick={onCancel} autoFocus>
          Cancel
        </Btn>
        <Btn variant={tone === "danger" ? "danger" : "primary"} onClick={onConfirm} loading={busy}>
          {confirmLabel}
        </Btn>
      </div>
    </dialog>
  );
}
