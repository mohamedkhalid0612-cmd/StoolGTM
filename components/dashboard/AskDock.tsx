"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, ArrowUp, ChevronDown, CircleAlert, Sparkles, TriangleAlert } from "lucide-react";
import { ApiClientError } from "@/lib/ui/api";
import { apiCr012 } from "@/lib/ui/api-cr012";
import { cx } from "@/lib/ui/cx";
import type { AskInsightInput, InsightAnswer } from "@/lib/contracts/insights";
import {
  ACTION_LINKS,
  ASK_ERROR,
  ASK_GIVE_UP_MS,
  ASK_PRESETS,
  INSIGHT_ASKS_PER_DAY,
  INSIGHT_QUESTION_MAX,
  askPollDelayMs,
  checkQuestion,
  factValueText,
  limitMessage,
  pageNameFor,
  usageLine,
} from "@/lib/ui/insights-ask";
import { useIsPhone } from "./hooks";

/**
 * The AI box on the Home research card (CR-012 Home board "AI box", all states; page choices Home 11 and 12; kickoff decisions 8 and 9).
 *
 *   <AskDock />
 *
 * - A frosted panel under the research chart: "Ask about your numbers", a labelled question field (up to 300 characters, live counter),
 *   three ready-made questions (What next? / What changed? / Where is work stuck?) and "4 of 20 questions used in the last 24 hours".
 * - A question is counted when it is sent (the server counts before it asks the AI), so Working already shows the next number.
 *   Sending sets `aria-busy` on the answer area. The answer area is always on the page and `aria-live="polite"`, so every reply is read out.
 * - An answer is plain text (at most 600 characters) with "Numbers used" (each a link to the filtered page) and up to three real next
 *   steps. Every reply says it was written by AI from the person's own StoolGTM numbers only; a rules answer says it was not written by AI.
 * - In development the server may answer 202 and the answer waits in a queue: the box asks again (1.5 s, 3 s, then 6 s) and gives up after 3 minutes.
 * - Over 20 questions in 24 hours the field is replaced by the limit message. After an error "Try again" brings the question back.
 * - The question text is never stored or logged by this page: it lives in this component only and is cleared when sent.
 */
type View =
  | { kind: "idle" }
  | { kind: "working"; chip: string }
  | { kind: "answer"; chip: string; answer: InsightAnswer }
  | { kind: "limit"; message: string }
  | { kind: "error"; message: string; restore: string };

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function AskDock({ className }: { className?: string }) {
  const phone = useIsPhone();
  const ids = { body: useId(), field: useId(), hint: useId(), over: useId() };
  const [open, setOpen] = useState(true);
  const [text, setText] = useState("");
  const [view, setView] = useState<View>({ kind: "idle" });
  const [used, setUsed] = useState<number | null>(null);
  const alive = useRef(true);
  const run = useRef(0);
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    alive.current = true;
    void apiCr012
      .getInsightsUsage()
      .then((u) => alive.current && setUsed((cur) => cur ?? u.asks_used))
      .catch(() => undefined); // the count is a courtesy: without it the line leaves the number out
    return () => {
      alive.current = false;
    };
  }, []);

  const check = checkQuestion(text);
  const working = view.kind === "working";
  const atLimit = view.kind === "limit" || (view.kind === "idle" && used !== null && used >= INSIGHT_ASKS_PER_DAY);

  /** Waits for the development queue: asks again after 1.5 s, 3 s, then every 6 s, until an answer, a failure or 3 minutes. */
  async function waitFor(taskId: string, mine: number): Promise<InsightAnswer> {
    const started = Date.now();
    for (let attempt = 0; Date.now() - started < ASK_GIVE_UP_MS; attempt++) {
      await sleep(askPollDelayMs(attempt));
      if (!alive.current || run.current !== mine) throw new Error("stopped");
      const task = await apiCr012.getInsightsTask(taskId);
      if (task.status === "failed") throw new Error(task.error.message);
      if (task.status === "done") {
        const { status: _status, ...answer } = task;
        void _status;
        return answer;
      }
      setUsed(task.asks_used);
    }
    throw new Error("It took too long.");
  }

  async function ask(input: AskInsightInput, chip: string, restore: string) {
    if (working) return;
    const mine = ++run.current;
    setView({ kind: "working", chip });
    setUsed((u) => (u === null ? u : Math.min(INSIGHT_ASKS_PER_DAY, u + 1))); // counted when sent
    try {
      const first = await apiCr012.askInsights(input);
      let answer: InsightAnswer;
      if ("status" in first) {
        setUsed(first.asks_used);
        answer = await waitFor(first.task_id, mine);
      } else answer = first;
      if (!alive.current || run.current !== mine) return;
      setUsed(answer.asks_used);
      setView({ kind: "answer", chip, answer });
    } catch (e) {
      if (!alive.current || run.current !== mine) return;
      if (e instanceof ApiClientError && e.code === "RATE_LIMITED") {
        setUsed(INSIGHT_ASKS_PER_DAY);
        setView({ kind: "limit", message: e.message || limitMessage() });
      } else {
        setView({ kind: "error", message: ASK_ERROR, restore });
      }
    }
  }

  function send() {
    if (check.empty || check.over || working) return;
    const question = text.trim();
    setText("");
    void ask({ question }, question, question);
  }

  const placeholder = phone ? "Ask about your numbers…" : "Ask about your companies, research and searches…";
  const chip = view.kind === "working" || view.kind === "answer" ? view.chip : null;

  return (
    <section
      aria-label="Ask about your numbers"
      className={cx(
        "mt-auto rounded-[18px] p-3 shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--p-surface)_70%,transparent)]",
        "bg-[linear-gradient(135deg,color-mix(in_srgb,var(--p-accent-soft)_85%,transparent),color-mix(in_srgb,var(--p-surface-sunken)_90%,transparent))]",
        className,
      )}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={ids.body}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-11 w-full items-center gap-2.5 rounded-[12px] px-1 text-left text-sm font-semibold text-ink"
      >
        <span aria-hidden className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-surface/80 text-brand">
          <Sparkles className="size-4" strokeWidth={1.9} />
        </span>
        Ask about your numbers
        <ChevronDown aria-hidden className={cx("ml-auto size-4 shrink-0 transition-transform", open && "rotate-180")} />
      </button>

      <div id={ids.body} hidden={!open} className="mt-1 flex flex-col gap-2.5">
        {atLimit ? null : (
          <>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                send();
              }}
              className="flex flex-col gap-1.5"
            >
              <div
                className={cx(
                  "flex min-h-[52px] items-center gap-2 rounded-[16px] bg-surface py-1 pr-1 pl-3",
                  check.over ? "shadow-[inset_0_0_0_2px_var(--p-danger)]" : "shadow-[inset_0_0_0_1px_var(--p-line-strong)]",
                )}
              >
                {chip ? <span className="max-w-[55%] shrink-0 truncate rounded-full bg-accent-soft px-3 py-1 text-[13px] font-medium text-brand">{chip}</span> : null}
                <label htmlFor={ids.field} className="sr-only">
                  Ask a question about your StoolGTM numbers
                </label>
                <input
                  ref={field}
                  id={ids.field}
                  type="text"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder={chip ? "" : placeholder}
                  autoComplete="off"
                  aria-invalid={check.over || undefined}
                  aria-describedby={check.over ? `${ids.hint} ${ids.over}` : ids.hint}
                  className="min-h-11 min-w-0 flex-1 bg-transparent text-sm text-ink placeholder:text-ink-muted focus-visible:outline-none"
                />
                <button
                  type="submit"
                  disabled={check.empty || check.over || working}
                  aria-label="Send question"
                  className="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-brand text-on-brand transition-colors hover:bg-brand-strong disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <ArrowUp aria-hidden className="size-[18px]" strokeWidth={2.2} />
                </button>
              </div>
              <div className={cx("flex items-start justify-between gap-3 px-1 text-xs", check.over ? "font-medium text-danger" : "text-ink-muted")}>
                {check.over ? (
                  <span id={ids.over} className="inline-flex items-center gap-1.5">
                    <CircleAlert aria-hidden className="size-3.5 shrink-0" />
                    Shorten your question to {INSIGHT_QUESTION_MAX} characters.
                  </span>
                ) : (
                  <span id={ids.hint}>Up to {INSIGHT_QUESTION_MAX} characters</span>
                )}
                <span aria-hidden className="shrink-0 tabular-nums">
                  {check.length} / {INSIGHT_QUESTION_MAX}
                </span>
              </div>
              {check.over ? (
                <span id={ids.hint} className="sr-only">
                  Up to {INSIGHT_QUESTION_MAX} characters
                </span>
              ) : null}
            </form>

            {view.kind === "idle" ? (
              <div className="flex flex-wrap gap-2">
                {ASK_PRESETS.map((p) => (
                  <button
                    key={p.preset}
                    type="button"
                    onClick={() => void ask({ preset: p.preset }, p.label, "")}
                    className="inline-flex min-h-11 items-center justify-center rounded-[12px] bg-surface px-3.5 text-[13.5px] font-medium whitespace-nowrap text-ink transition-colors hover:bg-surface-sunken"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            ) : null}
          </>
        )}

        <div aria-live="polite" aria-busy={working || undefined} className="flex flex-col gap-2.5 empty:-mt-2.5">
          {working ? <Working /> : null}
          {view.kind === "answer" ? <Answer answer={view.answer} /> : null}
          {atLimit ? (
            <div className="flex items-start gap-2.5 rounded-[14px] bg-warning-soft p-3 text-sm text-ink">
              <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
              <p className="m-0">{view.kind === "limit" ? view.message : limitMessage()}</p>
            </div>
          ) : null}
          {view.kind === "error" ? (
            <div role="alert" className="flex items-start gap-2.5 rounded-[14px] bg-danger-soft p-3 text-sm text-ink">
              <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-danger" />
              <p className="m-0">
                {view.message}{" "}
                <button
                  type="button"
                  onClick={() => {
                    setText(view.restore);
                    setView({ kind: "idle" });
                    requestAnimationFrame(() => field.current?.focus());
                  }}
                  className="inline-flex min-h-11 items-center font-semibold text-link underline underline-offset-[3px]"
                >
                  Try again
                </button>
              </p>
            </div>
          ) : null}
        </div>

        <p className="m-0 px-1 text-xs text-ink-muted">
          {view.kind === "answer"
            ? usageLine(view.answer.source === "rules" ? "rules" : "answer", used)
            : view.kind === "error" || atLimit
              ? usageLine("plain", used)
              : usageLine("idle", used)}
        </p>
      </div>
    </section>
  );
}

function Working() {
  return (
    <div className="flex flex-col gap-2 rounded-[14px] bg-surface/70 p-3">
      <div aria-hidden className="h-3 w-[92%] animate-pulse rounded-full bg-line" />
      <div aria-hidden className="h-3 w-[64%] animate-pulse rounded-full bg-line" />
      <span className="text-xs text-ink-muted">Reading your numbers…</span>
    </div>
  );
}

const PRIMARY = "bg-brand text-on-brand hover:bg-brand-strong";
const SECONDARY = "bg-surface text-ink shadow-[inset_0_0_0_1px_var(--p-line-strong)] hover:bg-surface-sunken";

function Answer({ answer }: { answer: InsightAnswer }) {
  return (
    <div className="flex flex-col gap-3 rounded-[14px] bg-surface p-3.5 text-sm text-ink">
      <p className="m-0 leading-relaxed">{answer.answer}</p>
      {answer.numbers_used.length > 0 ? (
        <div>
          <p className="m-0 mb-1.5 text-xs font-semibold tracking-wide text-ink-muted uppercase">Numbers used</p>
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {answer.numbers_used.map((f) => {
              const inner = (
                <>
                  <span className="min-w-0 flex-1 text-ink-muted">{f.label}</span>
                  <b className="shrink-0 font-semibold text-ink tabular-nums">{factValueText(f)}</b>
                  {f.href ? (
                    <span className="inline-flex shrink-0 items-center gap-1 text-[13px] text-link">
                      <span className="sr-only">Open </span>
                      <span className="hidden sm:inline">{pageNameFor(f.href)}</span>
                      <span className="sm:hidden sr-only">{pageNameFor(f.href)}</span>
                      <ArrowRight aria-hidden className="size-3.5" />
                    </span>
                  ) : null}
                </>
              );
              return (
                <li key={f.id}>
                  {f.href ? (
                    <Link href={f.href} className="flex min-h-11 items-center gap-3 rounded-[10px] bg-surface-sunken px-3 text-[13.5px] no-underline hover:bg-line">
                      {inner}
                    </Link>
                  ) : (
                    <div className="flex min-h-11 items-center gap-3 rounded-[10px] bg-surface-sunken px-3 text-[13.5px]">{inner}</div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
      {answer.next_steps.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {answer.next_steps.map((a, i) => (
            <Link
              key={a}
              href={ACTION_LINKS[a].href}
              className={cx("inline-flex min-h-11 items-center justify-center rounded-[12px] px-3.5 text-[13.5px] font-medium whitespace-nowrap no-underline transition-colors", i === 0 ? PRIMARY : SECONDARY)}
            >
              {ACTION_LINKS[a].label}
            </Link>
          ))}
        </div>
      ) : null}
    </div>
  );
}
