import Link from "next/link";
import type { FollowUpOf } from "@/lib/contracts/outreach";
import { FOLLOW_UP_NOTE } from "@/lib/contracts/followup";
import { firstSentLine, followUpCheckLines, REPLY_NOTE, REPLY_NOTE_LINK, replyCheckLines } from "@/lib/ui/followup";
import { outcomeWords } from "@/lib/ui/outreach";
import { REPLIES_HREF } from "@/lib/ui/replies";
import { Banner } from "@/components/companies/Banner";
import { BentoCard } from "@/components/ui/bento/BentoCard";

/**
 * The strip at the top of a follow-up draft (CR-015 phase D, kickoff D9): the fixed sentence from the contract, then what the first message was ("First message
 * sent on 12 Dec 2026 by email"), the outcome when one is recorded, and a link to the first message. Dates and a channel only: the first message's text is not
 * repeated here. `of` is `DraftView.follow_up_to`; an answer without it still shows the fixed sentence.
 */
export function FollowUpNote({ of }: { of: FollowUpOf | null | undefined }) {
  return (
    <Banner tone="info">
      <p className="m-0">{FOLLOW_UP_NOTE}</p>
      {of ? (
        <p className="m-0 mt-1">
          {firstSentLine(of)}
          {of.outcome !== null ? `. Outcome so far: ${outcomeWords(of.outcome)}` : null}
          {". "}
          <Link href={`/approvals/${encodeURIComponent(of.first_draft_id)}`} className="font-semibold underline underline-offset-[3px]">
            Open the first message
          </Link>
        </p>
      ) : null}
    </Banner>
  );
}

/**
 * "What we checked": the rules a follow-up passed before a person saw it, V1 to V7, in the words of the contract. A first message shows no such card (its
 * checks appear only when one fails, under "Why it failed our checks"), so this card is drawn for a follow-up that passed.
 */
export function FollowUpChecks() {
  return (
    <BentoCard title="What we checked" description="Every follow-up passes these checks before a person sees it." tone="sunken" bodyClassName="gap-2">
      <ul aria-label="Checks this follow-up passed" className="m-0 flex list-none flex-col gap-1.5 p-0">
        {followUpCheckLines().map((l) => (
          <li key={l.rule} className="text-sm leading-snug text-ink">
            <b className="font-semibold">{l.rule}: </b>
            {l.text}
          </li>
        ))}
      </ul>
    </BentoCard>
  );
}

/**
 * The strip at the top of an answer to a reply (CR-018 phase F4): one fixed sentence and a link to the Replies page. The reply's own text and the contact's name are personal data and
 * are never repeated on the draft view; a person reads the reply on the Replies page.
 */
export function ReplyNote() {
  return (
    <Banner tone="info">
      <p className="m-0">
        {REPLY_NOTE}{" "}
        <Link href={REPLIES_HREF} className="font-semibold underline underline-offset-[3px]">
          {REPLY_NOTE_LINK}
        </Link>
      </p>
    </Banner>
  );
}

/** "What we checked" for an answer: the rules A1 to A10 it passed before it could be released, in the words of the contract. */
export function ReplyChecks() {
  return (
    <BentoCard title="What we checked" description="Every answer passes these checks before it can go out." tone="sunken" bodyClassName="gap-2">
      <ul aria-label="Checks this answer passed" className="m-0 flex list-none flex-col gap-1.5 p-0">
        {replyCheckLines().map((l) => (
          <li key={l.rule} className="text-sm leading-snug text-ink">
            <b className="font-semibold">{l.rule}: </b>
            {l.text}
          </li>
        ))}
      </ul>
    </BentoCard>
  );
}
