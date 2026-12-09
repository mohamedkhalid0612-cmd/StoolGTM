"use client";

import { useEffect, useId, useRef } from "react";
import { X } from "lucide-react";
import { cx } from "@/lib/ui/cx";

/**
 * A modal sheet built on the native `<dialog>` (like the Menu sheet of the shell): focus stays inside, the page behind
 * cannot be reached, Escape closes it, and the keyboard goes back to the button that opened it.
 *
 *   <Sheet open={open} onClose={() => setOpen(false)} title="Edit offer" side="right" size="lg" returnFocusRef={button}>…</Sheet>
 *
 * - `side="right"`: a panel from the right with a dimmed page from 768 px; the whole screen on phones (Offers choice E2).
 * - `side="bottom"`: a sheet from the bottom with a grab bar and 24 px top corners (Home board, "sheet from the bottom").
 * - Header: the `title` (a real heading that names the dialog), an optional `description`, and a "Close" pill.
 *   `footer` sits under the scrolling body (for Cancel / Apply).
 * - A click on the dimmed page closes it. `size` sets the right panel's width from 768 px: sm 22 rem, md 32 rem, lg 40 rem.
 */
const SIZES = { sm: "md:w-[22rem]", md: "md:w-[32rem]", lg: "md:w-[40rem]" } as const;

export function Sheet({
  open,
  onClose,
  title,
  description,
  side = "right",
  size = "md",
  closeLabel = "Close",
  returnFocusRef,
  footer,
  className,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  side?: "right" | "bottom";
  size?: keyof typeof SIZES;
  closeLabel?: string;
  returnFocusRef?: React.RefObject<HTMLElement | null>;
  footer?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) {
      dialog.close();
      returnFocusRef?.current?.focus();
    }
  }, [open, returnFocusRef]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className={cx(
        "max-w-none overflow-hidden bg-surface p-0 text-ink backdrop:bg-ink/40",
        side === "right"
          ? cx("m-0 h-dvh max-h-none w-full md:ml-auto md:rounded-l-[24px] md:shadow-pop", SIZES[size])
          : "m-0 mt-auto max-h-[85dvh] w-full rounded-t-[24px] shadow-[0_-20px_40px_-20px_color-mix(in_srgb,var(--p-ink)_40%,transparent)]",
        className,
      )}
    >
      <div className={cx("flex flex-col", side === "right" ? "h-dvh" : "max-h-[85dvh]")}>
        {side === "bottom" ? <span aria-hidden className="mx-auto mt-2.5 mb-1 block h-1 w-10 shrink-0 rounded-full bg-line-strong" /> : null}
        <div className={cx("flex shrink-0 items-start justify-between gap-3 px-4 md:px-5", side === "right" ? "border-b border-line py-3" : "pt-2 pb-3")}>
          <div className="min-w-0 pt-2">
            <h2 id={titleId} className="m-0 text-card-title font-medium text-ink">
              {title}
            </h2>
            {description ? (
              <p id={descId} className="mt-1 text-[13px] text-ink-muted">
                {description}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-[12px] bg-surface-sunken px-3.5 text-[13.5px] font-medium text-ink hover:bg-[color-mix(in_srgb,var(--p-surface-sunken)_70%,var(--p-line-strong))]"
          >
            <X aria-hidden className="size-4" />
            {closeLabel}
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 md:px-5">{children}</div>
        {footer ? <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-line px-4 py-3 md:px-5">{footer}</div> : null}
      </div>
    </dialog>
  );
}
