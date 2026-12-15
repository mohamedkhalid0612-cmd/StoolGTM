"use client";

import { useId, type ReactNode } from "react";
import { CircleCheck, CircleMinus, RotateCw, TriangleAlert, type LucideIcon } from "lucide-react";
import { PERSONA_CRITERION_TEXT, PERSONA_LOW_WARNING, PERSONA_SCORE_LABEL, type PersonaResultItem, type PersonaScoreView } from "@/lib/contracts/persona-score";
import type { DraftState, PersonaBand } from "@/lib/contracts/status";
import { shortDate } from "@/lib/ui/approvals";
import { cx } from "@/lib/ui/cx";
import { Banner } from "@/components/companies/Banner";
import { Btn } from "@/components/companies/Btn";
import { DevQueueBox, SkeletonBlock, WorkingLine } from "@/components/icp/parts";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import {
  bandWords,
  CRITERION_NAME,
  FAILED_NO_REASON,
  FAILED_TITLE,
  LOAD_FAILED_TEXT,
  LOAD_FAILED_TITLE,
  NOT_SCORED_TITLE,
  NOTICE_TITLE,
  outOf100,
  PENDING_HELP,
  PENDING_TITLE,
  PERSONA_PANEL_INTRO,
  PERSONA_PANEL_TITLE,
  phaseOf,
  ratingsInOrder,
  ratingWords,
  rewriteFeedbackOf,
  rewriteGate,
  ROLE_FROM_WORDS,
  scoreGate,
  scoringsLeftWords,
  type PersonaPhase,
  type PersonaState,
} from "./persona-model";
import { PersonaRewrite } from "./PersonaRewrite";
import { usePersonaScores } from "./usePersonaScores";

const BAND_VIEW: Record<PersonaBand, { box: string; icon: LucideIcon }> = {
  HIGH: { box: "bg-success-soft text-success", icon: CircleCheck },
  MEDIUM: { box: "bg-info-soft text-info", icon: CircleMinus },
  LOW: { box: "bg-warning-soft text-warning", icon: TriangleAlert },
};

/** Five dots for a rating from 1 to 5. Decoration only: the rating is always written as "4 of 5" beside it. */
function Dots({ rating }: { rating: number }) {
  return (
    <span aria-hidden className="inline-flex items-center gap-1">
      {[1, 2, 3, 4, 5].map((n) => (
        <span key={n} className={cx("size-2.5 rounded-full", n <= rating ? "bg-brand" : "shadow-[inset_0_0_0_1.5px_var(--p-line-strong)]")} />
      ))}
    </span>
  );
}

/** One likely reader. Everything the AI wrote (the role, the comment, the guesses) is a plain text node: never HTML, never a link, never an attribute. */
function ReaderCard({ reader }: { reader: PersonaResultItem }) {
  return (
    <li className="flex min-w-0 flex-col gap-3 rounded-2xl bg-surface-sunken p-4">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
        <div className="flex min-w-0 flex-col gap-1.5">
          <h3 className="m-0 text-base leading-snug font-semibold text-ink [overflow-wrap:anywhere]">{reader.role}</h3>
          <span className="inline-flex w-fit items-center rounded-2xl bg-surface px-2.5 py-[3px] text-xs font-semibold text-ink-muted shadow-[inset_0_0_0_1px_var(--p-line)]">{ROLE_FROM_WORDS[reader.role_from]}</span>
        </div>
        <p className="m-0 text-sm font-semibold whitespace-nowrap text-ink tabular-nums">
          <span className="font-normal text-ink-muted">Reader score: </span>
          {outOf100(reader.score)}
        </p>
      </div>

      <ul aria-label="Ratings from this reader" className="m-0 flex list-none flex-col gap-2.5 p-0">
        {ratingsInOrder(reader.ratings).map((r) => (
          <li key={r.criterion} className="flex flex-col gap-0.5">
            <div className="flex items-center justify-between gap-3">
              <span className="text-[13.5px] font-semibold text-ink">{CRITERION_NAME[r.criterion]}</span>
              <span className="inline-flex items-center gap-2">
                <Dots rating={r.rating} />
                <span className="text-[13.5px] font-semibold text-ink tabular-nums">
                  <span className="sr-only">Rating: </span>
                  {ratingWords(r.rating)}
                </span>
              </span>
            </div>
            <p className="m-0 text-[13px] leading-snug text-ink-muted">{PERSONA_CRITERION_TEXT[r.criterion]}</p>
          </li>
        ))}
      </ul>

      <p className="m-0 text-sm leading-[1.55] text-ink [overflow-wrap:anywhere]">
        <span className="sr-only">Comment: </span>
        {reader.comment}
      </p>

      <details className="group">
        <summary className="inline-flex min-h-11 cursor-pointer items-center text-[13.5px] font-semibold text-link underline underline-offset-[3px]">More about this reader (AI guesses)</summary>
        <dl className="m-0 mt-1 flex flex-col gap-2.5">
          <div className="flex flex-col gap-0.5">
            <dt className="text-[13px] font-semibold text-ink-muted">What this reader probably cares about</dt>
            <dd className="m-0 text-sm leading-snug text-ink [overflow-wrap:anywhere]">{reader.priority}</dd>
          </div>
          <div className="flex flex-col gap-0.5">
            <dt className="text-[13px] font-semibold text-ink-muted">What would probably put them off</dt>
            <dd className="m-0 text-sm leading-snug text-ink [overflow-wrap:anywhere]">{reader.concern}</dd>
          </div>
        </dl>
      </details>
    </li>
  );
}

/** The one-line result: the band in words, the overall score and the lowest reader. */
function Summary({ view }: { view: PersonaScoreView & { result: NonNullable<PersonaScoreView["result"]> } }) {
  const { band, overall, lowest } = view.result;
  const { box, icon: Icon } = BAND_VIEW[band];
  const scored = shortDate(view.scored_at);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <span className={cx("inline-flex items-center gap-1.5 rounded-2xl py-1 pr-3 pl-2.5 text-sm font-semibold", box)}>
          <Icon aria-hidden className="size-4 shrink-0" strokeWidth={2} />
          {bandWords(band)}
        </span>
        <span className="text-sm font-semibold text-ink tabular-nums">Overall score: {outOf100(overall)}</span>
        <span className="text-sm text-ink tabular-nums">Lowest reader: {outOf100(lowest)}</span>
      </div>
      <p className="m-0 text-[13px] leading-snug text-ink-muted">
        {PERSONA_SCORE_LABEL}
        {scored ? ` Scored on ${scored}.` : ""}
      </p>
    </div>
  );
}

/** What the scoring of the latest attempt is doing (or how it ended). Lives inside the polite live region, so a change is read out. */
function Status({ phase, state }: { phase: PersonaPhase; state: PersonaState }) {
  if (phase === "loading") {
    return (
      <div className="flex flex-col gap-2">
        <p className="m-0 text-sm text-ink-muted">Reading the reader scores…</p>
        <SkeletonBlock className="h-14 w-full" />
      </div>
    );
  }
  if (phase === "pending") {
    return (
      <div className="flex flex-col gap-2.5 rounded-2xl bg-surface-sunken p-4">
        <WorkingLine strong>{PENDING_TITLE}</WorkingLine>
        <p className="m-0 text-[13.5px] leading-snug text-ink-muted">{PENDING_HELP}</p>
        {state.pending?.message ? <p className="m-0 text-[13.5px] leading-snug text-ink">{state.pending.message}</p> : null}
        {state.pending?.taskId ? <DevQueueBox taskId={state.pending.taskId} lastError={state.pending.lastError ?? undefined} /> : null}
      </div>
    );
  }
  if (phase === "failed") {
    return (
      <div className="flex items-start gap-2.5 rounded-2xl bg-warning-soft px-4 py-3 text-sm leading-normal text-warning">
        <TriangleAlert aria-hidden className="mt-0.5 size-[18px] shrink-0" strokeWidth={1.9} />
        <div className="min-w-0">
          <b className="block font-[650]">{FAILED_TITLE}</b>
          <span className="[overflow-wrap:anywhere]">{state.view?.failure ?? FAILED_NO_REASON}</span>
        </div>
      </div>
    );
  }
  if (phase === "not_scored") {
    return (
      <div className="flex flex-col gap-1">
        <p className="m-0 text-base font-semibold text-ink">{NOT_SCORED_TITLE}</p>
        <p className="m-0 text-[13.5px] leading-snug text-ink-muted">Five likely readers at this company have not rated this message yet. Your decision does not wait for it.</p>
      </div>
    );
  }
  return null;
}

/**
 * The persona score beside the message (CR-014, owner-approved design P1 to P10): five likely readers at the prospect company, each with four ratings and a
 * comment, then one overall score and a confidence band the Reviewer reads before deciding. ADVISORY: this panel has no say in the decision buttons, which are
 * drawn by DecisionPanel from the draft alone. Every number comes from the server; every word the AI wrote is shown as text.
 *
 * States: reading, could not read, not scored yet, scoring in progress (polite live region), failed (the message is not affected), ready. A result that exists
 * stays on screen while a newer scoring is in progress or has failed. Presentational: `usePersonaScores` owns the requests and the polling.
 *
 * `rewrite` (owner decision P-44, 2026-12-14) is the "Write again" box PersonaSection passes when the readers rated this version below High. It writes a
 * new version; it is not a decision button and nothing here gates one.
 */
export function PersonaPanel({
  company,
  draftState,
  state,
  onScore,
  onReload,
  rewrite = null,
}: {
  company: string;
  draftState: DraftState;
  state: PersonaState;
  onScore: () => void;
  onReload: () => void;
  rewrite?: ReactNode;
}) {
  const uid = useId();
  const phase = phaseOf(state);
  const view = state.view;
  const result = view && view.result ? { ...view, result: view.result } : null;
  const gate = scoreGate(state, draftState);
  const reasonId = `${uid}-why`;

  // The button keeps its place while a scoring runs (so keyboard focus is not lost), and says why it is off. Where it cannot be used for a reason that will not
  // pass by itself (a failed or unscored draft that may not be scored), only the reason is written.
  const showButton = !!view && (gate.allowed || phase === "ready" || phase === "pending");
  const label = !view ? "" : view.state === "FAILED" ? "Try again" : view.state === "READY" || result ? "Score again" : "Score this message";
  const buttonName = label === "Score this message" ? `Score this message for ${company}` : label === "Try again" ? `Try again: score the message for ${company}` : `Score again: the message for ${company}`;

  return (
    <BentoCard title={PERSONA_PANEL_TITLE} description={PERSONA_PANEL_INTRO} busy={phase === "loading"} bodyClassName="gap-4">
      {phase === "load_error" ? (
        <Banner
          tone="warn"
          title={LOAD_FAILED_TITLE}
          action={
            <Btn size="sm" variant="ghost" onClick={onReload}>
              Try again
            </Btn>
          }
        >
          {LOAD_FAILED_TEXT} {state.loadError}
        </Banner>
      ) : (
        <div role="status" aria-live="polite" className="flex flex-col gap-3">
          <Status phase={phase} state={state} />
          {result ? (
            <>
              {phase === "pending" || phase === "failed" ? <p className="m-0 text-[13px] font-semibold text-ink-muted">The last finished scoring of this version:</p> : null}
              <Summary view={result} />
            </>
          ) : null}
        </div>
      )}

      {view?.warning ? (
        <Banner tone="warn">{PERSONA_LOW_WARNING}</Banner>
      ) : null}

      {state.notice ? (
        <Banner tone="warn" title={NOTICE_TITLE}>
          {state.notice}
        </Banner>
      ) : null}

      {view && (showButton || gate.reason) ? (
        <div className="flex flex-col gap-1.5">
          {showButton ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <Btn
                variant={label === "Score again" ? "sec" : "pri"}
                size="sm"
                aria-label={buttonName}
                aria-disabled={!gate.allowed || undefined}
                aria-describedby={!gate.allowed && gate.reason ? reasonId : undefined}
                onClick={gate.allowed ? onScore : undefined}
              >
                <RotateCw aria-hidden className="size-4" />
                {label}
              </Btn>
              <span className="text-[13.5px] text-ink-muted tabular-nums">{scoringsLeftWords(view)}</span>
            </div>
          ) : null}
          {gate.reason ? (
            <p id={reasonId} className="m-0 text-[13.5px] leading-snug text-ink-muted">
              {gate.reason}
            </p>
          ) : null}
        </div>
      ) : null}

      {rewrite}

      {result ? (
        <ul aria-label="The five likely readers" className="m-0 grid list-none gap-3 p-0 md:grid-cols-2">
          {result.result.personas.map((p, i) => (
            <ReaderCard key={`${i}-${p.role}`} reader={p} />
          ))}
        </ul>
      ) : null}
    </BentoCard>
  );
}

/**
 * The panel with its data: reads the scoring when it appears and stops polling when it goes away. Shown for a draft that can be scored or already has a score.
 * Adds the "Write again" box (P-44) when the last finished scoring is below High and no new scoring is running.
 */
export function PersonaSection({
  draftId,
  company,
  draftState,
  companyId,
  version,
  isNewest,
  roles,
  followUpOutreachId,
}: {
  draftId: string;
  company: string;
  draftState: DraftState;
  companyId: string;
  version: number;
  isNewest: boolean;
  roles: readonly string[];
  /** CR-015 phase D: set on a follow-up (the sent first message it follows), so "Write again" writes a new follow-up version. */
  followUpOutreachId?: string;
}) {
  const { state, score, reload } = usePersonaScores(draftId);
  const feedback = rewriteFeedbackOf(state, version);
  const rewrite = feedback ? (
    <PersonaRewrite companyId={companyId} company={company} version={version} draftState={draftState} feedback={feedback} gate={rewriteGate({ roles, draftState, isNewest })} followUpOutreachId={followUpOutreachId} />
  ) : null;
  return <PersonaPanel company={company} draftState={draftState} state={state} onScore={() => void score()} onReload={reload} rewrite={rewrite} />;
}
