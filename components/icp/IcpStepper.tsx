"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Check } from "lucide-react";
import { NICHE_FIRST } from "@/lib/contracts/icp";
import { api } from "@/lib/ui/api";
import { cx } from "@/lib/ui/cx";

export type IcpStep = "info" | "icp" | "review";
export type StepperStep = IcpStep | "offers" | "discover";

const STEPS: { id: IcpStep; title: string }[] = [
  { id: "info", title: "Business information" },
  { id: "icp", title: "ICP" },
  { id: "review", title: "Review" },
];

const ORDER: StepperStep[] = ["info", "icp", "review", "offers", "discover"];

// Pill steps joined by short connector lines (approved UI preview 2026-11-30). The row scrolls sideways on narrow screens.
const BASE = "flex min-h-12 no-underline items-center gap-2.5 rounded-full border py-1.5 pr-4 pl-2 text-left text-sm font-medium whitespace-nowrap transition-colors";
const tone = (current: boolean) =>
  current ? "border-primary bg-primary text-white hover:text-white" : "border-line bg-card text-ink hover:border-primary hover:text-ink";
const ITEM = "flex shrink-0 items-center gap-2 before:h-0.5 before:w-5 before:rounded-full before:bg-line first:before:hidden";

function Num({ n, current, done }: { n: number; current: boolean; done?: boolean }) {
  return (
    <span
      aria-hidden
      className={cx(
        "flex size-7.5 shrink-0 items-center justify-center rounded-full text-[13px] font-bold",
        current ? "bg-accent text-primary" : done ? "bg-lime-soft text-primary" : "bg-line text-ink",
      )}
    >
      {done ? <Check className="size-4" strokeWidth={2.6} /> : n}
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

/** Is a niche chosen on the current ICP? While unknown it counts as chosen, so the step does not flash as blocked. A failed lookup is also treated as chosen: the server still refuses. */
function useNicheChosen(given: boolean | undefined): boolean {
  const [fetched, setFetched] = useState(true);
  useEffect(() => {
    if (given !== undefined) return;
    let live = true;
    api
      .getIcp()
      .then((s) => live && setFetched(!s.current || !!s.current.criteria.niche))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [given]);
  return given ?? fetched;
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
  nicheChosen,
}: {
  step: StepperStep;
  onStep?: (s: IcpStep) => void;
  reviewEnabled: boolean;
  /** Leave out to let the stepper look it up. */
  offersDone?: boolean;
  /** Does the current ICP have a niche? Offers are not reachable until it does. Leave out to let the stepper look it up. */
  nicheChosen?: boolean;
}) {
  const done = useOffersDone(offersDone);
  const niche = useNicheChosen(nicheChosen);
  return (
    <nav aria-label="ICP steps" className="-mx-1 mb-6 overflow-x-auto px-1 pb-1">
      <ol className="flex w-max items-center gap-2">
        {STEPS.map((s, n) => {
          const disabled = s.id !== "info" && !reviewEnabled;
          const current = s.id === step;
          const passed = reviewEnabled && ORDER.indexOf(s.id) < ORDER.indexOf(step);
          const inner = (
            <>
              <Num n={n + 1} current={current} done={passed} />
              {s.title}
              {passed ? <span className="sr-only"> (done)</span> : null}
            </>
          );
          return (
            <li key={s.id} className={ITEM}>
              {onStep ? (
                <button
                  type="button"
                  disabled={disabled}
                  aria-current={current ? "step" : undefined}
                  onClick={() => onStep(s.id)}
                  className={cx(BASE, tone(current), "disabled:cursor-not-allowed disabled:opacity-60")}
                >
                  {inner}
                </button>
              ) : disabled ? (
                <button type="button" disabled className={cx(BASE, tone(false), "disabled:cursor-not-allowed disabled:opacity-60")}>
                  {inner}
                </button>
              ) : (
                <Link href="/icp" className={cx(BASE, tone(false))}>
                  {inner}
                </Link>
              )}
            </li>
          );
        })}
        <li className={ITEM}>
          {reviewEnabled && !niche ? (
            <button type="button" disabled className={cx(BASE, tone(false), "disabled:cursor-not-allowed disabled:opacity-60")}>
              <Num n={4} current={false} />
              <span>
                Offers
                <span className="block text-xs font-normal">{NICHE_FIRST}</span>
              </span>
            </button>
          ) : reviewEnabled ? (
            <Link href="/offers" aria-current={step === "offers" ? "step" : undefined} className={cx(BASE, tone(step === "offers"))}>
              <Num n={4} current={step === "offers"} done={done} />
              <span>
                Offers
                {done ? <span className={cx("block text-xs font-normal", step === "offers" ? "text-white/80" : "text-muted-aa")}>Offer selected<span className="sr-only"> (done)</span></span> : null}
              </span>
            </Link>
          ) : (
            <button type="button" disabled className={cx(BASE, tone(false), "disabled:cursor-not-allowed disabled:opacity-60")}>
              <Num n={4} current={false} />
              Offers
            </button>
          )}
        </li>
        <li className={ITEM}>
          {done ? (
            <Link href="/discover" aria-current={step === "discover" ? "step" : undefined} className={cx(BASE, tone(step === "discover"))}>
              <Num n={5} current={step === "discover"} />
              Find companies
            </Link>
          ) : (
            <button type="button" disabled className={cx(BASE, "border-dashed border-muted bg-transparent text-muted-aa disabled:cursor-not-allowed")}>
              <Num n={5} current={false} />
              <span>
                Find companies
                <span className="block text-xs">Choose an offer first</span>
              </span>
            </button>
          )}
        </li>
      </ol>
    </nav>
  );
}
