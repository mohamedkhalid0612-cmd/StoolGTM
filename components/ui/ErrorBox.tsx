import { RefreshCw, TriangleAlert } from "lucide-react";
import { cx } from "@/lib/ui/cx";

/**
 * The error box of the app frame (shell board row 13, page-choices App frame row 10, choice A): a centred white card with
 * a 1 px line edge, a dark teal warning triangle, "Something went wrong", one muted line and a "Try again" button.
 * Technical details are never shown.
 *
 *   <ErrorBox onRetry={retry} />                                       inside the app (error.tsx)
 *   <ErrorBox message="StoolGTM could not be shown. Try again." onRetry={retry} />   whole-app page (global-error.tsx)
 *
 * - `role="alert"`, so the words are read out when the box appears. `titleAs` sets the heading level (h2 by default,
 *   h1 on a page of its own).
 * - Leave `onRetry` out for no button. The box is at most 560 px wide; place and centre it with the parent.
 * - The existing `ErrorState` (components/ui/States.tsx) stays as it is for the pages' own load errors.
 */
export function ErrorBox({
  title = "Something went wrong",
  message = "This page could not be shown. Try again, or open another page.",
  onRetry,
  retryLabel = "Try again",
  titleAs: Title = "h2",
  className,
}: {
  title?: string;
  message?: string;
  onRetry?: () => void;
  retryLabel?: string;
  titleAs?: "h1" | "h2";
  className?: string;
}) {
  return (
    <section
      role="alert"
      className={cx(
        "flex w-full max-w-[560px] min-w-0 flex-col items-center gap-2 rounded-card bg-surface p-5 text-center text-ink shadow-[inset_0_0_0_1px_var(--p-line)] sm:p-6",
        className,
      )}
    >
      <TriangleAlert aria-hidden className="size-6 text-brand" strokeWidth={1.8} />
      <Title className="m-0 text-base font-bold">{title}</Title>
      <p className="m-0 text-[13px] text-pretty text-ink-muted">{message}</p>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="mt-1 inline-flex min-h-11 cursor-pointer items-center justify-center gap-[7px] rounded-control bg-surface-sunken px-3.5 text-[13.5px] font-semibold whitespace-nowrap text-ink transition-colors hover:bg-[color-mix(in_srgb,var(--p-surface-sunken)_70%,var(--p-line-strong))]"
        >
          <RefreshCw aria-hidden className="size-[15px]" strokeWidth={1.8} />
          {retryLabel}
        </button>
      ) : null}
    </section>
  );
}
