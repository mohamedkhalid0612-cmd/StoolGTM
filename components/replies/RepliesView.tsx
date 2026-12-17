"use client";

import { useRef, useState } from "react";
import type { ReplyView } from "@/lib/contracts/replies";
import {
  canSeeReplies,
  REPLIES_RESEARCHER_NOTE,
  REPLIES_RESEARCHER_TITLE,
  REPLY_FILTER_LABEL,
  REPLY_FILTER_NAME,
  REPLY_FILTER_ORDER,
  REPLY_TEXT_KEPT_NOTE,
  replyEmptyWords,
  replySummary,
  type ReplyFilter,
} from "@/lib/ui/replies";
import { Banner } from "@/components/companies/Banner";
import { Btn } from "@/components/companies/Btn";
import { NOTE } from "@/components/linkedin/parts";
import { useSession } from "@/components/shell/SessionProvider";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { BentoSkeleton } from "@/components/ui/BentoSkeleton";
import { FadeIn, PageHeader } from "@/components/ui/Card";
import { ErrorBox } from "@/components/ui/ErrorBox";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { ReplyItem } from "./ReplyCard";
import { useReplies } from "./useReplies";

/** The list of replies, newest first. A reply has no checkbox and no button that acts on several: the one action belongs to one reply. */
export function RepliesList({ items, now, onChanged }: { items: readonly ReplyView[]; now: Date; onChanged: (next: ReplyView) => void }) {
  return (
    <ul aria-label="Replies, newest first" className="m-0 flex list-none flex-col gap-3 p-0">
      {items.map((reply) => (
        <ReplyItem key={reply.id} reply={reply} now={now} onChanged={onChanged} />
      ))}
    </ul>
  );
}

export function RepliesEmpty({ filter, onShowAll }: { filter: ReplyFilter; onShowAll?: () => void }) {
  const words = replyEmptyWords(filter);
  return (
    <div className="flex flex-col items-center gap-2 rounded-[18px] border-[1.5px] border-dashed border-line-strong px-4 py-7 text-center">
      <h3 className="m-0 text-base leading-snug font-bold text-ink">{words.title}</h3>
      <p className="m-0 max-w-xl text-sm text-pretty text-ink-muted">{words.body}</p>
      {filter === "needs_you" && onShowAll ? (
        <div className="mt-1">
          <Btn variant="ghost" onClick={onShowAll}>
            Show all replies
          </Btn>
        </div>
      ) : null}
    </div>
  );
}

/**
 * What a Reviewer or Admin sees under the switch, with no request in it: the screen owns the loading. `items` is null until the first page. A later page that failed keeps what is on
 * screen and shows the sentence above the button.
 */
export function RepliesBody({
  filter,
  items,
  total,
  hasMore,
  loadingMore,
  error,
  now,
  onMore,
  onRetry,
  onChanged,
  onShowAll,
  summaryRef,
}: {
  filter: ReplyFilter;
  items: readonly ReplyView[] | null;
  total: number;
  hasMore: boolean;
  loadingMore: boolean;
  error: string | null;
  now: Date;
  onMore: () => void;
  onRetry: () => void;
  onChanged: (next: ReplyView) => void;
  onShowAll?: () => void;
  summaryRef?: React.RefObject<HTMLParagraphElement | null>;
}) {
  if (error && !items) return <ErrorBox className="mx-auto" title="Could not load the replies" message={error} onRetry={onRetry} />;
  if (!items) return <BentoSkeleton variant="card" label="Loading the replies…" chartHeight={140} />;
  if (items.length === 0) return <RepliesEmpty filter={filter} onShowAll={onShowAll} />;
  return (
    <>
      <p ref={summaryRef} tabIndex={-1} role="status" className="m-0 text-[13.5px] text-ink-muted outline-none">
        {replySummary(filter, items.length, total)}
      </p>
      <RepliesList items={items} now={now} onChanged={onChanged} />
      {error ? (
        <Banner tone="danger" action={<Btn size="sm" onClick={onMore}>Try again</Btn>}>
          {error}
        </Banner>
      ) : null}
      {hasMore && !error ? (
        <div>
          <Btn variant="ghost" onClick={onMore} loading={loadingMore}>
            Load more
          </Btn>
        </div>
      ) : null}
    </>
  );
}

/** The loader of one switch. It is mounted with `key={filter}`, so a change of switch starts clean. */
function RepliesLoader({ filter, now, onShowAll }: { filter: ReplyFilter; now: Date; onShowAll: () => void }) {
  const model = useReplies(filter, true);
  const summary = useRef<HTMLParagraphElement>(null);
  return (
    <RepliesBody
      filter={filter}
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
      onChanged={model.replace}
      onShowAll={onShowAll}
      summaryRef={summary}
    />
  );
}

/** The two switches: Needs you (the default) and All. */
export function RepliesFilter({ value, onChange }: { value: ReplyFilter; onChange: (next: ReplyFilter) => void }) {
  return <SegmentedControl legend={REPLY_FILTER_NAME} value={value} onChange={onChange} options={REPLY_FILTER_ORDER.map((f) => ({ value: f, label: REPLY_FILTER_LABEL[f] }))} />;
}

/** What a Researcher sees instead of the list: one plain note. No request is made and no name or text is ever loaded (the server answers 403 to the list). */
export function RepliesForResearchers() {
  return (
    <Banner tone="info" title={REPLIES_RESEARCHER_TITLE}>
      {REPLIES_RESEARCHER_NOTE}
    </Banner>
  );
}

/**
 * The Replies page (CR-018 phases F3 and F4): what people answered on LinkedIn and what Autopilot did with it. A Reviewer or Admin switches between the replies that need them (the default)
 * and all of them, reads each one, opens the answer Autopilot wrote, and for a reply that waits for a person presses "I dealt with this on LinkedIn" after answering on LinkedIn. A Researcher
 * sees one note and no data. The product never writes to LinkedIn for a person.
 */
export function RepliesPage() {
  const { me } = useSession();
  const allowed = canSeeReplies(me?.roles);
  const [filter, setFilter] = useState<ReplyFilter>("needs_you");
  const [now] = useState(() => new Date());
  return (
    <FadeIn>
      <PageHeader title="Replies" description="What people answered on LinkedIn, and what Autopilot did with it. Replies that need a person come first." />
      {!allowed ? (
        <RepliesForResearchers />
      ) : (
        <BentoCard title="Replies" description="Newest first." actions={<RepliesFilter value={filter} onChange={setFilter} />} bodyClassName="gap-4">
          <p className={NOTE}>{REPLY_TEXT_KEPT_NOTE}</p>
          <RepliesLoader key={filter} filter={filter} now={now} onShowAll={() => setFilter("all")} />
        </BentoCard>
      )}
    </FadeIn>
  );
}
