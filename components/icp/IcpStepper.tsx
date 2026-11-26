"use client";

import { cx } from "@/lib/ui/cx";

export type IcpStep = "info" | "icp" | "review";

const STEPS: { id: IcpStep; title: string }[] = [
  { id: "info", title: "Business information" },
  { id: "icp", title: "ICP" },
  { id: "review", title: "Review" },
];
const LATER = ["Offers", "Find companies"];

/** Three working steps, then two that come in a later release (shown, disabled, announced as coming next). */
export function IcpStepper({ step, onStep, reviewEnabled }: { step: IcpStep; onStep: (s: IcpStep) => void; reviewEnabled: boolean }) {
  return (
    <nav aria-label="ICP steps" className="mb-6">
      <ol className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {STEPS.map((s, n) => {
          const disabled = s.id !== "info" && !reviewEnabled;
          const current = s.id === step;
          return (
            <li key={s.id}>
              <button
                type="button"
                disabled={disabled}
                aria-current={current ? "step" : undefined}
                onClick={() => onStep(s.id)}
                className={cx(
                  "flex min-h-11 w-full items-center gap-2 rounded-control border px-3 text-left text-sm font-medium transition-colors",
                  current ? "border-primary bg-primary/10 text-primary" : "border-line bg-card text-ink hover:border-primary",
                  "disabled:cursor-not-allowed disabled:opacity-60",
                )}
              >
                <span aria-hidden className={cx("flex size-6 shrink-0 items-center justify-center rounded-full text-xs", current ? "bg-primary text-white" : "bg-line text-ink")}>
                  {n + 1}
                </span>
                {s.title}
              </button>
            </li>
          );
        })}
        {LATER.map((t, n) => (
          <li key={t}>
            <button type="button" disabled className="flex min-h-11 w-full items-center gap-2 rounded-control border border-dashed border-muted bg-card px-3 text-left text-sm text-muted-aa disabled:cursor-not-allowed">
              <span aria-hidden className="flex size-6 shrink-0 items-center justify-center rounded-full bg-line text-xs">
                {n + 4}
              </span>
              <span>
                {t}
                <span className="block text-xs">Coming next</span>
              </span>
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}
