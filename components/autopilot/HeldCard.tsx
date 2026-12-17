"use client";

import { useRef } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import type { AutopilotHeldItem } from "@/lib/contracts/autopilot";
import {
  AUTOPILOT_HELD_ANCHOR,
  AUTOPILOT_HELD_FOR_REVIEWERS_NOTE,
  AUTOPILOT_HELD_STAYS_NOTE,
  autopilotCompanyHref,
  autopilotDraftHref,
  HELD_KIND_LABEL,
  heldReasonWords,
  heldScoreWords,
  heldSummary,
} from "@/lib/ui/autopilot";
import { timeAgo } from "@/lib/ui/shell-notifications";
import { Banner } from "@/components/companies/Banner";
import { Btn } from "@/components/companies/Btn";
import { LINK, NOTE } from "@/components/linkedin/parts";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { BentoSkeleton } from "@/components/ui/BentoSkeleton";
import { ErrorBox } from "@/components/ui/ErrorBox";
import { useHeldList } from "./useAutopilot";

const COMPANY_LINK = "font-semibold text-link underline underline-offset-[3px] [overflow-wrap:anywhere]";

/**
 * One held draft: the company (a link to its page), whether it is a first message or a follow-up, when it was held, every reason in the contract's words, the reader score when there is
 * one, and a link to the draft where a person can still approve it by hand. Nothing here is a message text, a contact's name or a profile link: the answer does not carry them. There is no
 * checkbox on a row and no button that acts on several rows: a person opens one draft and decides about that one.
 */
export function HeldRow({ item, now }: { item: AutopilotHeldItem; now: Date }) {
  const kind = HELD_KIND_LABEL[item.draft_kind];
  return (
    <li>
      <article aria-label={`${item.company.name}: ${kind.toLowerCase()} held by the automatic check`} className="flex flex-col gap-3 rounded-2xl p-4 shadow-[inset_0_0_0_1px_var(--p-line)] md:grid md:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_auto] md:items-start md:gap-x-6">
        <div className="flex min-w-0 flex-col gap-1">
          <Link href={autopilotCompanyHref(item.company.id)} className={`${COMPANY_LINK} inline-flex min-h-11 items-center text-[15px]`}>
            {item.company.name}
          </Link>
          <span className="text-[13px] text-ink-muted">
            {kind} · held{" "}
            <time dateTime={item.held_at} title={new Date(item.held_at).toUTCString()}>
              {timeAgo(item.held_at, now).toLowerCase()}
            </time>
          </span>
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          <ul aria-label="Why it was held" className="m-0 flex list-disc flex-col gap-1 pl-5 text-[13.5px] leading-snug text-ink">
            {heldReasonWords(item.reasons).map((words, i) => (
              <li key={`${i}-${words}`}>{words}</li>
            ))}
          </ul>
          <span className="text-[13px] text-ink-muted">{heldScoreWords(item)}</span>
        </div>
        <Link href={autopilotDraftHref(item.draft_id)} className={`${LINK} inline-flex min-h-11 items-center gap-1.5 text-sm`}>
          Open the draft
          <span className="sr-only"> for {item.company.name}</span>
          <ArrowRight aria-hidden className="size-4" />
        </Link>
      </article>
    </li>
  );
}

export function HeldList({ items, now }: { items: readonly AutopilotHeldItem[]; now: Date }) {
  return (
    <ul aria-label="Held messages, newest first" className="m-0 flex list-none flex-col gap-3 p-0">
      {items.map((item) => (
        <HeldRow key={item.draft_id} item={item} now={now} />
      ))}
    </ul>
  );
}

export function HeldEmpty() {
  return (
    <div className="flex flex-col items-center gap-2 rounded-[18px] border-[1.5px] border-dashed border-line-strong px-4 py-7 text-center">
      <h3 className="m-0 text-base leading-snug font-bold text-ink">Nothing is held</h3>
      <p className="m-0 max-w-xl text-sm text-pretty text-ink-muted">Every message that was checked has passed, or none has been written yet. A message that does not pass shows here with the reasons.</p>
    </div>
  );
}

/**
 * What a Reviewer or Admin sees in the held card, with no request in it: the page owns the loading. `items` is null until the first page. A later page that failed keeps what is on screen and
 * shows the sentence above the button.
 */
export function HeldBody({
  items,
  total,
  hasMore,
  loadingMore,
  error,
  now,
  onMore,
  onRetry,
  summaryRef,
}: {
  items: readonly AutopilotHeldItem[] | null;
  total: number;
  hasMore: boolean;
  loadingMore: boolean;
  error: string | null;
  now: Date;
  onMore: () => void;
  onRetry: () => void;
  summaryRef?: React.RefObject<HTMLParagraphElement | null>;
}) {
  if (error && !items) return <ErrorBox className="mx-auto" title="Could not load the held messages" message={error} onRetry={onRetry} />;
  if (!items) return <BentoSkeleton variant="card" label="Loading the held messages…" chartHeight={120} />;
  if (items.length === 0) return <HeldEmpty />;
  return (
    <>
      <p ref={summaryRef} tabIndex={-1} role="status" className="m-0 text-[13.5px] text-ink-muted outline-none">
        {heldSummary(items.length, total)}
      </p>
      <HeldList items={items} now={now} />
      {error ? (
        <Banner tone="danger" action={<Btn size="sm" onClick={onMore}>Try again</Btn>}>
          {error}
        </Banner>
      ) : null}
      {hasMore && !error ? (
        <div>
          <Btn variant="ghost" onClick={onMore} loading={loadingMore}>
            Show more held messages
          </Btn>
        </div>
      ) : null}
    </>
  );
}

/** What a Researcher sees in place of the list: one plain note. No request is made and no company name is ever loaded (the server answers 403 to the list). */
export function HeldForResearchers() {
  return (
    <Banner tone="info" title="Reviewers and Admins only">
      {AUTOPILOT_HELD_FOR_REVIEWERS_NOTE}
    </Banner>
  );
}

function HeldLoader({ now }: { now: Date }) {
  const model = useHeldList(true);
  const summary = useRef<HTMLParagraphElement>(null);
  return (
    <HeldBody
      items={model.items}
      total={model.total}
      hasMore={model.hasMore}
      loadingMore={model.loadingMore}
      error={model.error}
      now={now}
      onMore={() => {
        void model.loadMore().then(() => summary.current?.focus());
      }}
      onRetry={() => void (model.items ? model.loadMore() : model.reload())}
      summaryRef={summary}
    />
  );
}

/**
 * The drafts the automatic check held (Reviewer and Admin): a paged list, newest first, each with its reasons and a link to the draft, where a person can still approve it by hand. A
 * Researcher gets one plain note and no request. The card is where the Home card's link lands.
 */
export function HeldCard({ canSeeHeld, now }: { canSeeHeld: boolean; now: Date }) {
  return (
    <BentoCard
      id={AUTOPILOT_HELD_ANCHOR}
      className="scroll-mt-24"
      title="Held by the automatic check"
      description="Messages that did not pass the automatic check. Nothing is sent for them."
      bodyClassName="gap-4"
    >
      <p className={NOTE}>{AUTOPILOT_HELD_STAYS_NOTE}</p>
      {canSeeHeld ? <HeldLoader now={now} /> : <HeldForResearchers />}
    </BentoCard>
  );
}
