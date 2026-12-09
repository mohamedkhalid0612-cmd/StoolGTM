"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { ArrowRight, Check, ChevronDown, FileUp, Search, Shield, Tag, type LucideIcon } from "lucide-react";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { cx } from "@/lib/ui/cx";
import { PHONE_CARD } from "./parts";
import { NEXT_STEPS, setupProgressWords, type SetupStep } from "@/lib/ui/home";

/**
 * The setup checklist and the Next steps links (CR-012 Home board "Setup checklist", "Next steps"; page choices Home 22 to 26, S1, N1, T1).
 *
 * - Setup unfinished: one full-width card at the top of Home. Left the steps, right "Next steps" (the same three links and the note).
 * - Setup finished: the Next steps card sits under the Insights card, and the checklist folds into one line ("Setup checklist: All 3 steps done")
 *   with "Show steps", a disclosure that opens the same steps.
 * - Every role sees the three Next steps links. Admins have three steps, researchers and reviewers two (they do not invite people).
 */
const ICONS: Record<(typeof NEXT_STEPS)[number]["icon"], LucideIcon> = { import: FileUp, offer: Tag, discover: Search };

function StepLinks() {
  return (
    <ul className="m-0 flex list-none flex-col p-0">
      {NEXT_STEPS.map((s) => {
        const Icon = ICONS[s.icon];
        return (
          <li key={s.href}>
            <Link href={s.href} className="group -mx-2 flex min-h-16 items-center gap-3 rounded-[16px] px-2 py-1 text-ink no-underline transition-colors hover:bg-surface-sunken hover:text-ink">
              <span aria-hidden className="inline-flex size-10 shrink-0 items-center justify-center rounded-[12px] bg-accent-soft text-brand">
                <Icon className="size-5" strokeWidth={1.8} />
              </span>
              <span className="flex min-w-0 flex-1 flex-col text-[13.5px] leading-snug">
                <b className="text-sm font-semibold text-ink">{s.title}</b>
                <span className="text-ink-muted">{s.text}</span>
              </span>
              <ArrowRight aria-hidden className="size-4 shrink-0 text-ink-muted transition-transform group-hover:translate-x-0.5" />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function Note({ className }: { className?: string }) {
  return (
    <p className={cx("m-0 flex items-center gap-2.5 rounded-[14px] bg-surface-sunken px-3.5 py-2.5 text-[13px] leading-snug text-ink", className)}>
      <Shield aria-hidden className="size-4 shrink-0 text-brand" strokeWidth={1.8} />
      Nothing is ever sent automatically.
    </p>
  );
}

function Mark({ done }: { done: boolean }) {
  return (
    <span aria-hidden className={cx("mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-full", done ? "bg-success-soft text-success" : "border-2 border-line-strong")}>
      {done ? <Check className="size-3.5" strokeWidth={2.6} /> : null}
    </span>
  );
}

function StepItems({ steps }: { steps: readonly SetupStep[] }) {
  return (
    <ol className="m-0 flex list-none flex-col gap-3 p-0">
      {steps.map((s) => (
        <li key={s.key} className="flex gap-3">
          <Mark done={s.done} />
          <div className="min-w-0 flex-1 text-[13.5px] leading-snug">
            <b className="text-sm font-semibold text-ink">
              {s.title}
              <span className="sr-only">{s.done ? " (done)" : " (to do)"}</span>
            </b>
            <p className="m-0 mt-0.5 text-ink-muted">{s.text}</p>
            {s.cta ? (
              <Link href={s.cta.href} className="mt-1 inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-link">
                {s.cta.label}
                <ArrowRight aria-hidden className="size-4" />
              </Link>
            ) : null}
          </div>
        </li>
      ))}
    </ol>
  );
}

/** Setup unfinished: full width, above the KPI cards. */
export function SetupChecklistCard({ steps }: { steps: readonly SetupStep[] }) {
  const words = setupProgressWords(steps);
  return (
    <BentoCard className={PHONE_CARD} title="Setup checklist" description={words.open}>
      <div className="grid gap-6 md:grid-cols-2 md:gap-8">
        <StepItems steps={steps} />
        <div className="flex flex-col gap-3 border-t border-line pt-5 md:border-t-0 md:border-l md:pt-0 md:pl-8">
          <h3 className="m-0 text-base font-medium text-ink">Next steps</h3>
          <StepLinks />
          <Note className="mt-auto" />
        </div>
      </div>
    </BentoCard>
  );
}

/** Setup finished (or not yet known while loading): the links, the folded checklist line, and the note. */
export function NextStepsCard({ steps }: { steps: readonly SetupStep[] | null }) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  const words = steps ? setupProgressWords(steps) : null;
  return (
    <BentoCard className={PHONE_CARD} title="Next steps">
      <StepLinks />
      {steps && words ? (
        <div className="flex flex-col gap-3 rounded-[16px] px-3 py-1.5 shadow-[inset_0_0_0_1px_var(--p-line)]">
          <div className="flex items-center gap-3">
            <span aria-hidden className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-success-soft text-success">
              <Check className="size-3.5" strokeWidth={2.6} />
            </span>
            <span className="flex min-w-0 flex-1 flex-col text-[13.5px] leading-snug">
              <b className="text-sm font-semibold text-ink">Setup checklist</b>
              <span className="text-ink-muted">{words.folded}</span>
            </span>
            <button
              type="button"
              aria-expanded={open}
              aria-controls={panel}
              onClick={() => setOpen((v) => !v)}
              className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-[12px] px-2 text-sm font-semibold text-link"
            >
              {open ? "Hide steps" : "Show steps"}
              <ChevronDown aria-hidden className={cx("size-4 transition-transform", open && "rotate-180")} />
            </button>
          </div>
          <div id={panel} hidden={!open}>
            <StepItems steps={steps} />
          </div>
        </div>
      ) : null}
      <Note className="mt-auto" />
    </BentoCard>
  );
}
