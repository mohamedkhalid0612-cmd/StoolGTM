"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Scale, ShieldAlert, TriangleAlert } from "lucide-react";
import type { DraftFlag, DraftQueue, DraftQueueItem } from "@/lib/contracts/draft";
import { draftsApi } from "@/lib/ui/api-m5";
import { FLAG_INFO, matchesFilter, orderQueue, QUEUE_FILTERS, scoreWords, VIEW_ONLY_TEXT, VIEW_ONLY_TITLE, waitingLabel, type QueueFilter } from "@/lib/ui/approvals";
import { isFollowUp, isReply } from "@/lib/ui/followup";
import { can } from "@/lib/ui/permissions";
import { Banner } from "@/components/companies/Banner";
import { Btn } from "@/components/companies/Btn";
import { FollowUpTag, ReplyTag } from "@/components/outreach/parts";
import { useSession } from "@/components/shell/SessionProvider";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { BentoCell, BentoGrid } from "@/components/ui/bento/BentoGrid";
import { FadeIn, PageHeader } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import { ErrorBox } from "@/components/ui/ErrorBox";
import { PillButton } from "@/components/ui/Pill";
import { PersonaChip } from "./PersonaChip";
import { useNow } from "./useNow";

const NAME_LINK = "relative font-semibold text-link underline underline-offset-[3px] after:absolute after:inset-x-[-4px] after:top-1/2 after:h-11 after:-translate-y-1/2 after:content-['']";

const FLAG_VIEW: Record<DraftFlag, { icon: typeof TriangleAlert; tone: "warning" | "info" }> = {
  WARNINGS: { icon: TriangleAlert, tone: "warning" },
  INJECTION: { icon: ShieldAlert, tone: "warning" },
  DE_CONSENT: { icon: Scale, tone: "info" },
};

/** The flags of a draft as chips (each with its words and an explanation), or a plain dash that is read out as "No flags". */
export function Flags({ flags }: { flags: readonly DraftFlag[] }) {
  if (flags.length === 0) {
    return (
      <span className="text-ink-muted">
        <span aria-hidden>—</span>
        <span className="sr-only">No flags</span>
      </span>
    );
  }
  return (
    <div className="flex flex-wrap gap-x-1.5 gap-y-5">
      {flags.map((f) => (
        <Chip key={f} tone={FLAG_VIEW[f].tone} icon={FLAG_VIEW[f].icon} label={FLAG_INFO[f].label} description={FLAG_INFO[f].description} />
      ))}
    </div>
  );
}

/** "4 met, 0 not met, 0 unknown", broken only between the three parts so a narrow column never splits "0 not / met". */
function Score({ score }: { score: DraftQueueItem["score"] }) {
  if (!score) return <>{scoreWords(score)}</>;
  return (
    <>
      <span className="whitespace-nowrap">{score.met} met,</span> <span className="whitespace-nowrap">{score.not_met} not met,</span> <span className="whitespace-nowrap">{score.unknown} unknown</span>
    </>
  );
}

function Waiting({ since, now }: { since: string; now: number }) {
  const w = waitingLabel(since, now);
  return (
    <time dateTime={since} title={`Waiting for ${w.long}`} className="tabular-nums">
      {w.short}
      <span className="sr-only"> (waiting for {w.long})</span>
    </time>
  );
}

/** The queue as a table from 768 px up. The company name opens the draft; there is no button that acts on more than one draft. */
export function QueueTable({ items, now }: { items: readonly DraftQueueItem[]; now: number }) {
  return (
    <div role="region" aria-label="Drafts waiting for approval" tabIndex={0} className="relative overflow-x-auto rounded-2xl shadow-[inset_0_0_0_1px_var(--p-line)] max-md:hidden">
      <table className="w-full min-w-[38rem] border-collapse text-[13.5px]">
        <caption className="sr-only">Drafts waiting for approval, with the company, its score, any flags and how long each has waited</caption>
        <thead>
          <tr className="bg-surface-sunken text-xs font-semibold whitespace-nowrap text-ink-muted">
            <th scope="col" className="px-3 py-3 text-left font-semibold">Company</th>
            <th scope="col" className="px-3 py-3 text-left font-semibold">Score</th>
            <th scope="col" className="px-3 py-3 text-left font-semibold">Flags</th>
            <th scope="col" className="px-3 py-3 text-left font-semibold">Waiting</th>
            <th scope="col" className="px-3 py-3 text-right font-semibold">
              <span className="sr-only">Open</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((d) => (
            <tr key={d.id} className="border-t border-line align-top leading-6">
              <th scope="row" className="min-w-[190px] px-3 py-3 text-left font-normal text-ink">
                <Link href={`/approvals/${encodeURIComponent(d.id)}`} className={NAME_LINK}>
                  {d.company_name}
                </Link>
                <span className="mt-[3px] block text-xs leading-snug font-normal text-ink-muted [overflow-wrap:anywhere]">
                  {d.domain} · {d.country} · version {d.version}
                </span>
                {isFollowUp(d) ? (
                  <span className="mt-1.5 block">
                    <FollowUpTag />
                  </span>
                ) : null}
                {isReply(d) ? (
                  <span className="mt-1.5 block">
                    <ReplyTag />
                  </span>
                ) : null}
                {d.persona !== undefined ? (
                  <span className="mt-1.5 block">
                    <PersonaChip persona={d.persona} />
                  </span>
                ) : null}
              </th>
              <td className="px-3 py-3">
                <Score score={d.score} />
              </td>
              <td className="px-3 py-3">
                <Flags flags={d.flags} />
              </td>
              <td className="px-3 py-3 whitespace-nowrap">
                <Waiting since={d.waiting_since} now={now} />
              </td>
              <td className="px-3 py-2 text-right">
                <Btn size="sm" variant="sec" href={`/approvals/${encodeURIComponent(d.id)}`} aria-label={`Review the ${isFollowUp(d) ? "follow-up" : isReply(d) ? "answer" : "draft"} for ${d.company_name}`}>
                  Review
                </Btn>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The same rows as cards on a phone. */
export function QueueCards({ items, now }: { items: readonly DraftQueueItem[]; now: number }) {
  return (
    <ul aria-label="Drafts waiting for approval" className="m-0 flex list-none flex-col gap-3 p-0 md:hidden">
      {items.map((d) => (
        <li key={d.id}>
          <article className="flex flex-col gap-1.5 rounded-card bg-surface p-5 shadow-card">
            <Link href={`/approvals/${encodeURIComponent(d.id)}`} className="inline-flex min-h-11 items-center self-start text-[15.5px] font-semibold text-link underline underline-offset-[3px] [overflow-wrap:anywhere]">
              {d.company_name}
            </Link>
            <span className="-mt-1 block text-[13.5px] text-ink-muted [overflow-wrap:anywhere]">
              {d.domain} · {d.country} · version {d.version}
            </span>
            {isFollowUp(d) ? <FollowUpTag className="self-start" /> : null}
            {isReply(d) ? <ReplyTag className="self-start" /> : null}
            {d.persona !== undefined ? <PersonaChip persona={d.persona} className="self-start" /> : null}
            <dl className="m-0 mt-1 grid grid-cols-2 gap-x-4 gap-y-3">
              <div className="col-span-2 flex min-w-0 flex-col gap-0.5">
                <dt className="text-[12.5px] text-ink-muted">Score</dt>
                <dd className="m-0 text-sm font-medium">
                  <Score score={d.score} />
                </dd>
              </div>
              <div className="flex min-w-0 flex-col gap-0.5">
                <dt className="text-[12.5px] text-ink-muted">Flags</dt>
                <dd className="m-0 text-sm font-medium">
                  <Flags flags={d.flags} />
                </dd>
              </div>
              <div className="flex min-w-0 flex-col gap-0.5">
                <dt className="text-[12.5px] text-ink-muted">Waiting</dt>
                <dd className="m-0 text-sm font-medium">
                  <Waiting since={d.waiting_since} now={now} />
                </dd>
              </div>
            </dl>
          </article>
        </li>
      ))}
    </ul>
  );
}

/** The three filters of the queue (PRD §6.5). They only narrow the list: nothing here acts on a draft. The numbers are the server's counts. */
export function FilterBar({ value, counts, onChange }: { value: QueueFilter; counts: DraftQueue["counts"]; onChange: (f: QueueFilter) => void }) {
  return (
    <div role="group" aria-label="Filter the queue" className="flex flex-wrap gap-2">
      {QUEUE_FILTERS.map((f) => (
        <PillButton key={f.value} variant="filter" pressed={value === f.value} onClick={() => onChange(f.value)}>
          {f.label} · {counts[f.value]}
        </PillButton>
      ))}
    </div>
  );
}

function QueueSkeleton() {
  return (
    <div role="status" aria-label="Loading the approval queue" className="flex flex-col gap-3">
      <div aria-hidden className="h-11 w-[300px] max-w-full animate-pulse rounded-full bg-surface-sunken" />
      {[0, 1, 2, 3, 4].map((i) => (
        <div key={i} aria-hidden className="h-11 animate-pulse rounded-[10px] bg-surface-sunken" />
      ))}
    </div>
  );
}

function Empty({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-[18px] border-[1.5px] border-dashed border-line-strong px-4 py-7 text-center">
      <h2 className="m-0 text-base leading-snug font-bold text-ink">{title}</h2>
      <p className="m-0 max-w-xl text-sm text-pretty text-ink-muted">{children}</p>
      {action ? <div className="mt-1">{action}</div> : null}
    </div>
  );
}

/**
 * What the queue card shows, for each state: a failed load (with Try again), the skeleton while loading, "nothing is waiting", "no drafts match this
 * filter", or the drafts as a table (768 px and up) and as cards (phones). Pure: the page owns the loading.
 */
export function QueueBody({ data, error, filter, onFilter, onRetry, now }: { data: DraftQueue | null; error: string | null; filter: QueueFilter; onFilter: (f: QueueFilter) => void; onRetry: () => void; now: number }) {
  if (error) return <ErrorBox className="mx-auto" title="Could not load the queue" message={error} onRetry={onRetry} />;
  if (!data) return <QueueSkeleton />;
  if (data.items.length === 0) {
    return (
      <Empty
        title="Nothing is waiting for approval"
        action={
          <Btn variant="pri" href="/companies">
            Go to companies
          </Btn>
        }
      >
        Drafts appear here after someone writes one from a researched company&apos;s page and it passes our checks.
      </Empty>
    );
  }
  const shown = orderQueue(data.items.filter((i) => matchesFilter(i, filter)));
  return (
    <>
      <FilterBar value={filter} counts={data.counts} onChange={onFilter} />
      <p role="status" className="m-0 text-[13.5px] text-ink-muted">
        {shown.length} {shown.length === 1 ? "draft" : "drafts"} shown, longest waiting first
      </p>
      {shown.length === 0 ? (
        <Empty
          title="No drafts match this filter"
          action={
            <Btn variant="ghost" onClick={() => onFilter("all")}>
              Show all drafts
            </Btn>
          }
        >
          Choose another filter to see the other drafts that are waiting.
        </Empty>
      ) : (
        <>
          <QueueTable items={shown} now={now} />
          <QueueCards items={shown} now={now} />
        </>
      )}
    </>
  );
}

/**
 * The approval queue (PRD §6.5 "Approval queue", screen 9; M5 decision 16): the drafts that passed our checks and wait for a person, longest waiting first,
 * with the company, its score summary, flags (Warnings, instruction-like text, DE consent) and the time each has waited. Filters: All, Warnings, Germany (DE).
 * Every role may read it; a researcher sees a read-only notice. There is no bulk approve and no way to act on several drafts at once: each draft is opened and
 * decided on its own.
 */
export function ApprovalsView() {
  const { me } = useSession();
  const canReview = can(me?.roles, "review");
  const [data, setData] = useState<DraftQueue | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<QueueFilter>("all");
  const latest = useRef(0);
  const now = useNow();

  const load = useCallback(async () => {
    const ticket = ++latest.current;
    setError(null);
    try {
      const queue = await draftsApi.getQueue();
      if (ticket === latest.current) setData(queue);
    } catch (e) {
      if (ticket === latest.current) setError(e instanceof Error ? e.message : "Something went wrong.");
    }
  }, []);

  useEffect(() => {
    // Fetch on mount; state is set after the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  return (
    <FadeIn>
      <PageHeader
        title="Approvals"
        description="Drafts that passed our checks and are waiting for a person. Open one to read each sentence beside its source, then approve, edit or reject it. Nothing is sent by this product."
      />
      <div className="flex flex-col gap-4">
        {!canReview ? (
          <Banner tone="info" title={VIEW_ONLY_TITLE}>
            {VIEW_ONLY_TEXT}
          </Banner>
        ) : null}
        <BentoGrid>
          <BentoCell span={{ xl: 8 }}>
            <div className="flex min-w-0 flex-1 flex-col gap-4 md:rounded-card md:bg-surface md:p-6 md:shadow-card" aria-busy={!data && !error ? true : undefined}>
              <QueueBody data={data} error={error} filter={filter} onFilter={setFilter} onRetry={() => void load()} now={now} />
            </div>
          </BentoCell>
          <BentoCell span={{ xl: 4 }}>
            <BentoCard title="How approval works" tone="sunken" bodyClassName="gap-2.5">
              <ul className="m-0 flex list-disc flex-col gap-2 pl-5 text-sm leading-[1.55] text-ink">
                <li>Every draft is read and decided on its own. There is no bulk approve.</li>
                <li>Each sentence about the company cites a fact. Open a draft to see the page, the date and the quote.</li>
                <li>For a company in Germany, Approve stays off until you confirm prior consent.</li>
                <li>After you approve, you copy the message and send it yourself. Nothing is sent by this product.</li>
              </ul>
            </BentoCard>
          </BentoCell>
        </BentoGrid>
      </div>
    </FadeIn>
  );
}
