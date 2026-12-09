import { Check } from "lucide-react";
import { cx } from "@/lib/ui/cx";

/**
 * The step bar of the ICP, Offers and Find companies pages (Pages choice P, style): the current step is the dark pill of the
 * top navigation, a finished step has a green tick, a step not reached yet is a muted pill. Used by the setup page
 * ("1 Name and website", "2 Your ICP", Sign in board choice I1) and by the landing page's ICP sample. It only draws: the
 * words carry the state ("(done)" for screen readers, `aria-current="step"` on the current step), never the colour alone.
 *
 *   <StepBar label="Setup steps" steps={[{ label: "Name and website", state: "done" }, { label: "Your ICP", state: "current" }]} />
 *
 * Pills wrap onto a new line when they do not fit (screens narrower than about 370 px); neither is ever cut off.
 */
export type StepState = "done" | "current" | "todo";

export function StepBar({ steps, label, className }: { steps: readonly { label: string; state: StepState }[]; label: string; className?: string }) {
  return (
    <ol aria-label={label} className={cx("m-0 flex list-none flex-wrap gap-1.5 self-start rounded-2xl bg-surface-sunken p-1", className)}>
      {steps.map((s, i) => (
        <li
          key={s.label}
          aria-current={s.state === "current" ? "step" : undefined}
          className={cx(
            "inline-flex min-h-11 items-center gap-2 rounded-xl py-0 pr-3.5 pl-2 text-sm font-medium whitespace-nowrap",
            s.state === "current" ? "pill-active" : s.state === "done" ? "text-ink" : "text-ink-muted",
          )}
        >
          <i
            aria-hidden
            className={cx(
              "inline-flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-bold not-italic",
              s.state === "current"
                ? "bg-on-nav-active text-nav-active"
                : s.state === "done"
                  ? "bg-success text-on-brand"
                  : "bg-surface text-ink-muted shadow-[inset_0_0_0_1px_var(--p-line-strong)]",
            )}
          >
            {s.state === "done" ? <Check className="size-[13px]" strokeWidth={2.6} /> : i + 1}
          </i>
          {s.label}
          {s.state === "done" ? <span className="sr-only"> (done)</span> : null}
        </li>
      ))}
    </ol>
  );
}
