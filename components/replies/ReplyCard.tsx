"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, CircleCheck, Clock, Flag, HandHelping, MessageSquareQuote, MessageSquareText, ThumbsDown, ThumbsUp, type LucideIcon } from "lucide-react";
import type { ReplyClass, ReplyState, ReplyView } from "@/lib/contracts/replies";
import {
  canMarkHandled,
  handOverWords,
  HANDLED_BUSY,
  HANDLED_DONE,
  HANDLED_LABEL,
  NO_LINKEDIN_WRITE_NOTE,
  REPLY_CLASS_TONE,
  REPLY_STATE_INFO,
  REPLY_TEXT_REMOVED,
  replyAnswerHref,
  replyClassLabel,
  replyCompanyHref,
  replyTextLabel,
} from "@/lib/ui/replies";
import { timeAgo } from "@/lib/ui/shell-notifications";
import { Banner } from "@/components/companies/Banner";
import { Btn } from "@/components/companies/Btn";
import { LINK, NOTE } from "@/components/linkedin/parts";
import { Chip } from "@/components/ui/Chip";
import { markReplyHandled } from "./handled";

const COMPANY_LINK = "font-semibold text-link underline underline-offset-[3px] [overflow-wrap:anywhere]";

const CLASS_ICON: Record<ReplyClass, LucideIcon> = {
  INTERESTED: ThumbsUp,
  QUESTION: MessageSquareQuote,
  NOT_NOW: Clock,
  NOT_INTERESTED: ThumbsDown,
  UNSUBSCRIBE: Flag,
  COMPLAINT: Flag,
  MEETING_CONFIRMED: CircleCheck,
  OTHER: MessageSquareText,
};
const STATE_ICON: Record<ReplyState, LucideIcon> = { NEW: Clock, CLASSIFIED: MessageSquareText, ANSWERED: CircleCheck, HANDED_OVER: HandHelping, CLOSED: CircleCheck };

/** The kind of reply, as a chip with its words (never colour alone). A reply Autopilot has not read yet says so. */
export function ReplyClassChip({ value }: { value: ReplyClass | null }) {
  const label = replyClassLabel(value);
  return <Chip tone={value === null ? "neutral" : REPLY_CLASS_TONE[value]} icon={value === null ? Clock : CLASS_ICON[value]} label={label} description={value === null ? "Autopilot has not read this reply yet." : `Autopilot read this reply as: ${label.toLowerCase()}.`} />;
}

/** Where the reply stands, as a chip with a short sentence. */
export function ReplyStateChip({ state }: { state: ReplyState }) {
  const info = REPLY_STATE_INFO[state];
  return <Chip tone={info.tone} icon={STATE_ICON[state]} label={info.label} description={info.text} />;
}

/** What the action area shows. The card never changes a reply by itself: `done` appears only after the server answered. */
export type HandledPhase = { kind: "idle" } | { kind: "busy" } | { kind: "done" } | { kind: "error"; message: string };
export const IDLE: HandledPhase = { kind: "idle" };

/**
 * One reply (Reviewer or Admin): the company (a link), the contact's name, when it arrived, the kind and the state as chips, the text as plain text, why it was handed over, a link to the
 * answer Autopilot wrote (the draft in Approvals) and, for a reply that waits for a person, the one action. The reply's text and the contact's name are personal data: they are drawn only as
 * text nodes (the browser shows `<b>` as the characters, never as markup) and only here. The card is drawn from props, so every state is tested without a browser; `ReplyItem` holds the request.
 */
export function ReplyCard({ reply, now, phase = IDLE, onHandled }: { reply: ReplyView; now: Date; phase?: HandledPhase; onHandled?: () => void }) {
  const reasons = handOverWords(reply.hand_over);
  const state = REPLY_STATE_INFO[reply.state];
  const busy = phase.kind === "busy";
  return (
    <article aria-label={`Reply from ${reply.company.name}`} className="flex min-w-0 flex-col gap-3 rounded-2xl p-4 shadow-[inset_0_0_0_1px_var(--p-line)]">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <div className="flex min-w-0 flex-col gap-0.5">
          <Link href={replyCompanyHref(reply.company.id)} className={`${COMPANY_LINK} inline-flex min-h-11 items-center text-[15px]`}>
            {reply.company.name}
          </Link>
          <span className="text-[13px] text-ink-muted [overflow-wrap:anywhere]">
            From <span data-personal="contact">{reply.contact_name}</span> ·{" "}
            <time dateTime={reply.received_at} title={new Date(reply.received_at).toUTCString()}>
              {timeAgo(reply.received_at, now).toLowerCase()}
            </time>
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-2">
          <ReplyClassChip value={reply.class} />
          <ReplyStateChip state={reply.state} />
        </div>
      </div>

      <figure className="m-0 flex min-w-0 flex-col gap-1">
        <figcaption className="text-[12.5px] font-semibold text-ink-muted">{replyTextLabel}</figcaption>
        {reply.text === null ? (
          <p className="m-0 text-sm leading-[1.55] text-ink-muted">{REPLY_TEXT_REMOVED}</p>
        ) : (
          // The text is data: a text node, never markup. `pre-wrap` keeps the person's line breaks; long words wrap.
          <blockquote data-personal="reply-text" className="m-0 rounded-xl bg-surface-sunken px-3.5 py-3 text-sm leading-[1.55] [overflow-wrap:anywhere] whitespace-pre-wrap text-ink">
            {reply.text}
          </blockquote>
        )}
      </figure>

      <p className="m-0 text-[13.5px] leading-snug text-ink">
        <span className="font-semibold">{state.label}.</span> {state.text}
      </p>

      {reasons.length > 0 ? (
        <div className="flex flex-col gap-1">
          <span className="text-[12.5px] font-semibold text-ink-muted">Why it needs you</span>
          <ul aria-label="Why it needs you" className="m-0 flex list-disc flex-col gap-1 pl-5 text-[13.5px] leading-snug text-ink">
            {reasons.map((words, i) => (
              <li key={`${i}-${words}`}>{words}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {reply.answer_draft_id ? (
        <Link href={replyAnswerHref(reply.answer_draft_id)} className={`${LINK} inline-flex min-h-11 items-center gap-1.5 self-start text-sm`}>
          Open the answer
          <span className="sr-only"> Autopilot wrote to {reply.company.name}</span>
          <ArrowRight aria-hidden className="size-4" />
        </Link>
      ) : null}

      {canMarkHandled(reply) ? (
        <div className="flex flex-col gap-2 border-t border-line pt-3">
          {phase.kind === "error" ? (
            <Banner tone="danger" title="Not saved">
              {phase.message}
            </Banner>
          ) : null}
          <div>
            <Btn variant="pri" onClick={onHandled} loading={busy}>
              {busy ? HANDLED_BUSY : HANDLED_LABEL}
            </Btn>
          </div>
          <p className={NOTE}>{NO_LINKEDIN_WRITE_NOTE}</p>
        </div>
      ) : phase.kind === "done" ? (
        <p role="status" className="m-0 text-sm font-semibold text-success">
          {HANDLED_DONE}
        </p>
      ) : null}
    </article>
  );
}

/**
 * A reply with its own request: pressing "I dealt with this on LinkedIn" sends one PUT and waits. The card shows the busy state while it waits and changes only when the server's answer
 * arrives (no optimistic update); a refusal shows the server's own sentence and the reply stays as it was.
 */
export function ReplyItem({ reply, now, onChanged }: { reply: ReplyView; now: Date; onChanged: (next: ReplyView) => void }) {
  const [phase, setPhase] = useState<HandledPhase>(IDLE);
  async function handle() {
    if (phase.kind === "busy") return;
    setPhase({ kind: "busy" });
    const result = await markReplyHandled(reply.id);
    if (result.ok) {
      setPhase({ kind: "done" });
      onChanged(result.reply);
    } else {
      setPhase({ kind: "error", message: result.message });
    }
  }
  return (
    <li>
      <ReplyCard reply={reply} now={now} phase={phase} onHandled={() => void handle()} />
    </li>
  );
}
