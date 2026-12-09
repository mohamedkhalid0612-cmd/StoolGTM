"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Check } from "lucide-react";
import { api } from "@/lib/ui/api";
import { offersBlockedReason } from "@/lib/ui/niche";
import { cx } from "@/lib/ui/cx";

export type IcpStep = "info" | "icp" | "review";
export type StepperStep = IcpStep | "offers" | "discover";

const STEPS: { id: IcpStep; title: string }[] = [
  { id: "info", title: "Business information" },
  { id: "icp", title: "ICP" },
  { id: "review", title: "Review" },
];

const ORDER: StepperStep[] = ["info", "icp", "review", "offers", "discover"];

/**
 * The step bar of the G3 boards (ICP choice P2 + Style): the pills sit in a grey track and wrap onto as many lines as they need (no sideways scroll),
 * so every step and its note stay visible. The current step is the dark pill of the top navigation; a finished step has a green tick; a step that cannot
 * be used yet is a muted pill with its reason underneath ("Choose an offer first").
 */
const STEP = "relative inline-flex min-h-11 items-center gap-2 rounded-[12px] py-0 pr-3.5 pl-2 text-left text-sm font-medium no-underline transition-colors";
const LOOK = {
  current: "bg-nav-active text-on-nav-active",
  done: "text-ink hover:bg-surface",
  todo: "text-ink-muted hover:bg-surface hover:text-ink",
  off: "cursor-not-allowed text-ink-muted",
} as const;
type Look = keyof typeof LOOK;

function Num({ n, look, ticked }: { n: number; look: Look; ticked: boolean }) {
  return (
    <span
      aria-hidden
      className={cx(
        "flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-bold",
        look === "current" ? "bg-on-nav-active text-nav-active" : ticked ? "bg-success text-on-brand" : "bg-surface text-ink-muted shadow-[inset_0_0_0_1px_var(--p-line-strong)]",
        look === "off" && "opacity-60",
      )}
    >
      {ticked ? <Check className="size-3.5" strokeWidth={3} /> : n}
    </span>
  );
}

/** Label with an optional second line (the reason or "Offer selected"). `sr` is read out only: "(done)". */
function Label({ title, note, sr, look }: { title: string; note?: string | null; sr?: string; look: Look }) {
  if (!note && !sr) return <span>{title}</span>;
  return (
    <span className="flex flex-col leading-tight">
      <span>
        {title}
        {sr ? <span className="sr-only"> ({sr})</span> : null}
      </span>
      {note ? <span className={cx("text-[11.5px] font-medium", look === "current" ? "opacity-90" : "text-ink-muted")}>{note}</span> : null}
    </span>
  );
}

/** Offers step shows done once an offer is selected for the current ICP version. A failed lookup just shows the step as not done. */
function useOffersDone(given: boolean | undefined): boolean {
  const [fetched, setFetched] = useState(false);
  useEffect(() => {
    if (given !== undefined) return;
    let live = true;
    api
      .getOffers()
      .then((s) => live && setFetched(s.selected_offer_id !== null && !s.stale))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [given]);
  return given ?? fetched;
}

/** What the current ICP still lacks before offers (the niche, the company size), or null. While unknown, or when the lookup fails, nothing is missing: the server still refuses. */
function useMissing(given: string | null | undefined): string | null {
  const [fetched, setFetched] = useState<string | null>(null);
  useEffect(() => {
    if (given !== undefined) return;
    let live = true;
    api
      .getIcp()
      .then((s) => live && setFetched(s.current ? offersBlockedReason(s.current.criteria) : null))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [given]);
  return given === undefined ? fetched : given;
}

/**
 * Five steps: Business information, ICP, Review, Offers, Find companies. The first three are buttons on the ICP page (`onStep`) or links back to
 * it (on the Offers page); Offers is a link to /offers; Find companies is a link to /discover once an offer is selected, and says what is missing until then.
 */
export function IcpStepper({
  step,
  onStep,
  reviewEnabled,
  offersDone,
  missing,
}: {
  step: StepperStep;
  onStep?: (s: IcpStep) => void;
  reviewEnabled: boolean;
  /** Leave out to let the stepper look it up. */
  offersDone?: boolean;
  /** What the ICP still lacks before offers (null = nothing). Offers and Find companies are not reachable until it is null. Leave out to let the stepper look it up. */
  missing?: string | null;
}) {
  const done = useOffersDone(offersDone);
  const blocked = useMissing(missing);
  const offersCurrent = step === "offers";
  const discoverCurrent = step === "discover";
  const offersLook: Look = offersCurrent ? "current" : done ? "done" : "todo";
  return (
    <nav aria-label="ICP steps" className="relative w-fit max-w-full">
      <ol className="m-0 flex list-none flex-wrap gap-1.5 rounded-[16px] bg-surface-sunken p-1">
        {STEPS.map((s, n) => {
          const disabled = s.id !== "info" && !reviewEnabled;
          const current = s.id === step;
          const passed = reviewEnabled && ORDER.indexOf(s.id) < ORDER.indexOf(step);
          const look: Look = disabled ? "off" : current ? "current" : passed ? "done" : "todo";
          const inner = (
            <>
              <Num n={n + 1} look={look} ticked={passed} />
              <Label title={s.title} sr={passed ? "done" : undefined} look={look} />
            </>
          );
          return (
            <li key={s.id} className="relative flex">
              {onStep ? (
                <button type="button" disabled={disabled} aria-current={current ? "step" : undefined} onClick={() => onStep(s.id)} className={cx(STEP, LOOK[look])}>
                  {inner}
                </button>
              ) : disabled ? (
                <button type="button" disabled className={cx(STEP, LOOK.off)}>
                  {inner}
                </button>
              ) : (
                <Link href="/icp" className={cx(STEP, LOOK[look])}>
                  {inner}
                </Link>
              )}
            </li>
          );
        })}
        <li className="relative flex">
          {reviewEnabled && blocked ? (
            <button type="button" disabled className={cx(STEP, LOOK.off)}>
              <Num n={4} look="off" ticked={false} />
              <Label title="Offers" note={blocked} look="off" />
            </button>
          ) : reviewEnabled ? (
            <Link href="/offers" aria-current={offersCurrent ? "step" : undefined} className={cx(STEP, LOOK[offersLook])}>
              <Num n={4} look={offersLook} ticked={done} />
              <Label title="Offers" note={done ? "Offer selected" : null} sr={done ? "done" : undefined} look={offersLook} />
            </Link>
          ) : (
            <button type="button" disabled className={cx(STEP, LOOK.off)}>
              <Num n={4} look="off" ticked={false} />
              <Label title="Offers" look="off" />
            </button>
          )}
        </li>
        <li className="relative flex">
          {done && !blocked ? (
            <Link href="/discover" aria-current={discoverCurrent ? "step" : undefined} className={cx(STEP, LOOK[discoverCurrent ? "current" : "todo"])}>
              <Num n={5} look={discoverCurrent ? "current" : "todo"} ticked={false} />
              <Label title="Find companies" look={discoverCurrent ? "current" : "todo"} />
            </Link>
          ) : (
            <button type="button" disabled className={cx(STEP, LOOK.off)}>
              <Num n={5} look="off" ticked={false} />
              <Label title="Find companies" note={blocked ?? "Choose an offer first"} look="off" />
            </button>
          )}
        </li>
      </ol>
    </nav>
  );
}
