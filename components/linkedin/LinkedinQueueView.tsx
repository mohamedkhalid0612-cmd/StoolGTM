"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowRight, Play } from "lucide-react";
import type { TaskView } from "@/lib/contracts/linkedin";
import { linkedinApi } from "@/lib/ui/api-linkedin";
import {
  canCancelTask,
  companionStatus,
  linkedinCompanyHref,
  linkedinDraftHref,
  linkedinQueueHref,
  CONNECTIONS_HREF,
  LINKEDIN_SETTINGS_HREF,
  parseQueueFilter,
  QUEUE_FILTERS,
  QUEUE_FOR_REVIEWERS_NOTE,
  queuedByWords,
  RESUME_EXPLANATION,
  taskReason,
  TASK_KIND_LABEL,
  type LinkedinQueueFilter,
} from "@/lib/ui/linkedin";
import { can } from "@/lib/ui/permissions";
import { timeAgo } from "@/lib/ui/shell-notifications";
import { Banner } from "@/components/companies/Banner";
import { Btn } from "@/components/companies/Btn";
import { useSession } from "@/components/shell/SessionProvider";
import { BentoSkeleton } from "@/components/ui/BentoSkeleton";
import { FadeIn, PageHeader } from "@/components/ui/Card";
import { ErrorBox } from "@/components/ui/ErrorBox";
import { PillButton } from "@/components/ui/Pill";
import { CompanionStatusChip, LINK, NOTE, TaskStateChip } from "./parts";
import { UsageCard } from "./SettingsCards";
import { useLinkedinSettings } from "./useLinkedinSettings";

const COMPANY_LINK = "font-semibold text-link underline underline-offset-[3px] [overflow-wrap:anywhere]";

/**
 * One sentence that says what a task is: "Message for Maya Okafor", "Connection request to Sam Whitfield". Only a Reviewer or Admin ever sees this (the queue names people).
 * CR-018: a people search belongs to a company, not a person, so its contact is null and it reads "Look for people at <company>"; a task that reads replies names the contact when it
 * has one. A missing name never reads "null".
 */
export function taskSubject(t: Pick<TaskView, "kind" | "contact_name"> & { company_name?: string }): string {
  const who = t.contact_name ?? null;
  switch (t.kind) {
    case "FIND_CONTACTS":
      return t.company_name ? `Look for people at ${t.company_name}` : "Look for people at this company";
    case "CHECK_REPLY":
      return who ? `Reading replies for ${who}` : "Reading replies";
    case "MESSAGE":
      return who ? `Message for ${who}` : "Message";
    case "CONNECT":
      return who ? `Connection request to ${who}` : "Connection request";
    default:
      return who ? `Connection check for ${who}` : "Connection check";
  }
}

/** The name a screen reader reads for a task's buttons and card: the subject, and the company unless the subject already says it. */
export const taskLabel = (t: Pick<TaskView, "kind" | "contact_name" | "company_name">): string => (t.kind === "FIND_CONTACTS" ? taskSubject(t) : `${taskSubject(t)} at ${t.company_name}`);

/** The reason line of a task, a link to the draft when a message needs a person to look, and nothing when there is nothing to add. */
function Reason({ task }: { task: TaskView }) {
  const reason = taskReason(task);
  const draftLink = task.kind === "MESSAGE" && task.draft_id && (task.state === "NEEDS_PERSON" || task.state === "CANCELLED" || task.state === "FAILED");
  if (!reason && !draftLink) return <span className="text-ink-muted">-</span>;
  return (
    <span className="flex flex-col gap-1">
      {reason ? <span className="text-[13px] leading-snug text-ink">{reason.text}</span> : null}
      {draftLink ? (
        <Link href={linkedinDraftHref(task.draft_id as string)} className={`${LINK} inline-flex min-h-11 items-center text-[13px]`}>
          Open the draft
        </Link>
      ) : null}
    </span>
  );
}

function CancelButton({ task, busy, onCancel }: { task: TaskView; busy: boolean; onCancel: (t: TaskView) => void }) {
  if (!canCancelTask(task)) return null;
  return (
    <Btn variant="ghost" size="sm" loading={busy} onClick={() => onCancel(task)} aria-label={`Cancel: ${taskLabel(task)}`}>
      Cancel
    </Btn>
  );
}

/** The tasks as a table from 768 px up. Every cell is words; the state is a chip with an icon. */
export function QueueTable({ tasks, now, meId, canCancel, cancelling, onCancel }: { tasks: readonly TaskView[]; now: Date; meId: string | null; canCancel: boolean; cancelling: string | null; onCancel: (t: TaskView) => void }) {
  return (
    <div role="region" aria-label="LinkedIn tasks" tabIndex={0} className="relative overflow-x-auto rounded-2xl shadow-[inset_0_0_0_1px_var(--p-line)] max-md:hidden">
      <table className="w-full min-w-[54rem] border-collapse text-[13.5px]">
        <caption className="sr-only">LinkedIn tasks, newest first, with their company, their state, when they were queued and by whom</caption>
        <thead>
          <tr className="bg-surface-sunken text-xs font-semibold text-ink-muted">
            <th scope="col" className="px-3.5 py-3 text-left font-semibold">Task</th>
            <th scope="col" className="px-2 py-3 text-left font-semibold">Company</th>
            <th scope="col" className="px-2 py-3 text-left font-semibold">State</th>
            <th scope="col" className="px-2 py-3 text-left font-semibold whitespace-nowrap">Queued</th>
            <th scope="col" className="px-2 py-3 text-left font-semibold">What happened</th>
            {canCancel ? (
              <th scope="col" className="px-2 py-3 text-right font-semibold">
                <span className="sr-only">Actions</span>
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {tasks.map((t) => (
            <tr key={t.id} className="border-t border-line align-top leading-6">
              <th scope="row" className="min-w-[180px] px-3.5 py-3 text-left font-normal text-ink">
                <span className="block font-semibold [overflow-wrap:anywhere]">{taskSubject(t)}</span>
                <span className="block text-xs leading-snug text-ink-muted">{TASK_KIND_LABEL[t.kind]}</span>
              </th>
              <td className="px-2 py-3">
                <Link href={linkedinCompanyHref(t.company_id)} className={COMPANY_LINK}>
                  {t.company_name}
                </Link>
              </td>
              <td className="px-2 py-3">
                <TaskStateChip state={t.state} />
              </td>
              <td className="px-2 py-3 whitespace-nowrap text-ink-muted">
                {timeAgo(t.queued_at, now)}
                <span className="block text-xs">by {queuedByWords(t.queued_by, meId, t.kind)}</span>
              </td>
              <td className="max-w-[22rem] min-w-[14rem] px-2 py-3">
                <Reason task={t} />
              </td>
              {canCancel ? (
                <td className="px-2 py-3 text-right">
                  <CancelButton task={t} busy={cancelling === t.id} onCancel={onCancel} />
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The same tasks as cards on a phone. */
export function QueueCards({ tasks, now, meId, canCancel, cancelling, onCancel }: { tasks: readonly TaskView[]; now: Date; meId: string | null; canCancel: boolean; cancelling: string | null; onCancel: (t: TaskView) => void }) {
  return (
    <ul aria-label="LinkedIn tasks" className="m-0 flex list-none flex-col gap-3 p-0 md:hidden">
      {tasks.map((t) => (
        <li key={t.id}>
          <article aria-label={taskLabel(t)} className="flex flex-col gap-2 rounded-card bg-surface p-5 shadow-card">
            <span className="text-[15.5px] font-semibold text-ink [overflow-wrap:anywhere]">{taskSubject(t)}</span>
            <Link href={linkedinCompanyHref(t.company_id)} className={`${COMPANY_LINK} inline-flex min-h-11 items-center self-start text-sm`}>
              {t.company_name}
            </Link>
            <span>
              <TaskStateChip state={t.state} />
            </span>
            <span className="text-[13px] text-ink-muted">
              {TASK_KIND_LABEL[t.kind]} · queued {timeAgo(t.queued_at, now).toLowerCase()} by {queuedByWords(t.queued_by, meId, t.kind)}
            </span>
            <Reason task={t} />
            {canCancel && canCancelTask(t) ? (
              <div>
                <CancelButton task={t} busy={cancelling === t.id} onCancel={onCancel} />
              </div>
            ) : null}
          </article>
        </li>
      ))}
    </ul>
  );
}

export function QueueEmpty({ filter }: { filter: LinkedinQueueFilter }) {
  const words =
    filter === "active"
      ? { title: "Nothing is waiting", body: "No task is queued, waiting for an acceptance or being worked on." }
      : filter === "finished"
        ? { title: "Nothing has finished yet", body: "Tasks that are done, failed, cancelled or stopped for a person appear here." }
        : { title: "The queue is empty", body: "Queue a connection request from the contacts of a company, or an approved message from its approval page. Nothing is queued on its own." };
  return (
    <div className="flex flex-col items-center gap-2 rounded-[18px] border-[1.5px] border-dashed border-line-strong px-4 py-7 text-center">
      <h2 className="m-0 text-base leading-snug font-bold text-ink">{words.title}</h2>
      <p className="m-0 max-w-xl text-sm text-pretty text-ink-muted">{words.body}</p>
    </div>
  );
}

export function QueueFilterBar({ value, onChange }: { value: LinkedinQueueFilter; onChange: (f: LinkedinQueueFilter) => void }) {
  return (
    <div role="group" aria-label="Filter the LinkedIn tasks" className="flex flex-wrap gap-2">
      {QUEUE_FILTERS.map((f) => (
        <PillButton key={f.value} variant="filter" pressed={value === f.value} onClick={() => onChange(f.value)}>
          {f.label}
        </PillButton>
      ))}
    </div>
  );
}

/**
 * What a Reviewer or Admin sees under the status: the filters and the tasks, or the plain reason there are none. Pure: the page owns the loading. `shownFilter` is the filter the list
 * in `tasks` was read for, so a list for another filter is not shown as if it were this one.
 */
export function QueueBody({
  tasks,
  total,
  shownFilter,
  filter,
  error,
  now,
  meId,
  canCancel,
  cancelling,
  onFilter,
  onCancel,
  onRetry,
}: {
  tasks: readonly TaskView[] | null;
  total: number;
  shownFilter: LinkedinQueueFilter | null;
  filter: LinkedinQueueFilter;
  error: string | null;
  now: Date;
  meId: string | null;
  canCancel: boolean;
  cancelling: string | null;
  onFilter: (f: LinkedinQueueFilter) => void;
  onCancel: (t: TaskView) => void;
  onRetry: () => void;
}) {
  if (error && !tasks) return <ErrorBox className="mx-auto" title="Could not load the queue" message={error} onRetry={onRetry} />;
  if (!tasks) return <BentoSkeleton variant="card" label="Loading the LinkedIn queue…" chartHeight={120} />;
  const current = shownFilter === filter;
  return (
    <>
      <QueueFilterBar value={filter} onChange={onFilter} />
      {error ? (
        <Banner tone="danger" action={<Btn size="sm" onClick={onRetry}>Try again</Btn>}>
          {error}
        </Banner>
      ) : null}
      {!current ? (
        <BentoSkeleton variant="card" label="Loading the LinkedIn queue…" chartHeight={120} />
      ) : tasks.length === 0 ? (
        <QueueEmpty filter={filter} />
      ) : (
        <>
          <p role="status" className="m-0 text-[13.5px] text-ink-muted">
            {total === tasks.length ? `${tasks.length} ${tasks.length === 1 ? "task" : "tasks"}` : `The newest ${tasks.length} of ${total} tasks`}, newest first
          </p>
          <QueueTable tasks={tasks} now={now} meId={meId} canCancel={canCancel} cancelling={cancelling} onCancel={onCancel} />
          <QueueCards tasks={tasks} now={now} meId={meId} canCancel={canCancel} cancelling={cancelling} onCancel={onCancel} />
        </>
      )}
    </>
  );
}

/** The status strip: the companion's state in words, and for an Admin the Resume button with its explanation when the companion stopped for a person. */
export function QueueStatus({
  status,
  needsPerson,
  isAdmin,
  resuming,
  problem,
  onResume,
}: {
  status: ReturnType<typeof companionStatus>;
  needsPerson: boolean;
  isAdmin: boolean;
  resuming: boolean;
  problem: string | null;
  onResume: () => void;
}) {
  return (
    <div className="flex flex-col gap-3 rounded-card bg-surface p-5 shadow-card sm:p-6">
      <div className="flex flex-wrap items-center gap-3">
        <CompanionStatusChip status={status} />
        <p className="m-0 min-w-0 flex-1 basis-60 text-sm leading-[1.55] text-ink">{status.text}</p>
        <Link href={CONNECTIONS_HREF} className="inline-flex min-h-11 items-center text-sm font-semibold text-link underline underline-offset-[3px]">
          Connections
        </Link>
        <Link href={LINKEDIN_SETTINGS_HREF} className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-link underline underline-offset-[3px]">
          Settings
          <ArrowRight aria-hidden className="size-4" />
        </Link>
      </div>
      {status.key === "PAUSED" ? (
        <div className="flex flex-col gap-2">
          {needsPerson ? <p className={NOTE}>{RESUME_EXPLANATION}</p> : null}
          {isAdmin ? (
            <div>
              <Btn variant="pri" onClick={onResume} loading={resuming}>
                <Play aria-hidden className="size-4" />
                Resume the companion
              </Btn>
            </div>
          ) : (
            <p className={NOTE}>An Admin can resume the companion once a person has looked at LinkedIn.</p>
          )}
        </div>
      ) : null}
      {problem ? <Banner tone="danger">{problem}</Banner> : null}
    </div>
  );
}

/** What a Researcher sees in place of the queue: one plain note and today's numbers. No request for tasks is made and no name is ever loaded (the server answers 403 to the list). */
export function QueueForResearchers({ timezone, refreshKey }: { timezone: string; refreshKey: string | null }) {
  return (
    <>
      <Banner tone="info" title="Reviewers and Admins only">
        {QUEUE_FOR_REVIEWERS_NOTE}
      </Banner>
      <UsageCard timezone={timezone} refreshKey={refreshKey} />
    </>
  );
}

function QueueLoader() {
  const router = useRouter();
  const search = useSearchParams();
  const filter = parseQueueFilter(search.get("state"));
  const { me } = useSession();
  const isAdmin = can(me?.roles, "admin");
  const isReviewer = can(me?.roles, "review");
  const model = useLinkedinSettings();
  const [tasks, setTasks] = useState<TaskView[] | null>(null);
  const [total, setTotal] = useState(0);
  const [shownFilter, setShownFilter] = useState<LinkedinQueueFilter | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [resuming, setResuming] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  const latest = useRef(0);

  const load = useCallback(async () => {
    const ticket = ++latest.current;
    try {
      const list = await linkedinApi.listTasks(filter);
      if (ticket === latest.current) {
        setTasks(list.items);
        setTotal(list.total);
        setShownFilter(filter);
        setNow(new Date());
        setError(null);
      }
    } catch (e) {
      if (ticket === latest.current) setError(e instanceof Error ? e.message : "Something went wrong.");
    }
  }, [filter]);

  useEffect(() => {
    // A Researcher gets no list (403: the queue names people). Fetch when the filter changes; state is set after the await.
    if (!isReviewer) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [isReviewer, load]);

  async function cancel(t: TaskView) {
    if (cancelling) return;
    setProblem(null);
    setCancelling(t.id);
    try {
      await linkedinApi.cancelTask(t.id);
    } catch (e) {
      setProblem(e instanceof Error && e.message ? e.message : "The task could not be cancelled.");
    } finally {
      setCancelling(null);
      await load(); // what is on screen is what is stored
    }
  }

  async function resume() {
    if (resuming) return;
    setProblem(null);
    setResuming(true);
    try {
      model.replace(await linkedinApi.control("RESUME"));
    } catch (e) {
      setProblem(e instanceof Error && e.message ? e.message : "The companion could not be resumed.");
    } finally {
      setResuming(false);
    }
  }

  const settings = model.settings;
  return (
    <div className="flex flex-col gap-4">
      {settings ? (
        <QueueStatus status={companionStatus(settings)} needsPerson={settings.pause_reason === "NEEDS_PERSON"} isAdmin={isAdmin} resuming={resuming} problem={problem} onResume={() => void resume()} />
      ) : model.error ? (
        <Banner tone="danger" action={<Btn size="sm" onClick={() => void model.reload()}>Try again</Btn>}>
          {model.error}
        </Banner>
      ) : null}
      {isReviewer ? (
        <div className="flex min-w-0 flex-1 flex-col gap-4 md:rounded-card md:bg-surface md:p-6 md:shadow-card" aria-busy={!tasks && !error ? true : undefined}>
          {problem && !settings ? <Banner tone="danger">{problem}</Banner> : null}
          <QueueBody
            tasks={tasks}
            total={total}
            shownFilter={shownFilter}
            filter={filter}
            error={error}
            now={now}
            meId={me?.user.id ?? null}
            canCancel
            cancelling={cancelling}
            onFilter={(f) => router.replace(linkedinQueueHref(f), { scroll: false })}
            onCancel={(t) => void cancel(t)}
            onRetry={() => void load()}
          />
        </div>
      ) : (
        <QueueForResearchers timezone={settings?.timezone ?? "UTC"} refreshKey={settings?.updated_at ?? null} />
      )}
    </div>
  );
}

/**
 * The LinkedIn queue page (CR-016 phase E2): every connection request, connection check and approved message the companion works through, with its state in words, when it was
 * queued and by whom, and the plain reason for a task that needs a person, was cancelled or failed. A Reviewer or Admin cancels a task while it is queued or waiting; an Admin resumes the
 * companion after a person has looked at LinkedIn. A Researcher sees a note and the numbers, never a name: the server answers 403 to the list.
 */
export function LinkedinQueueView() {
  return (
    <FadeIn>
      <PageHeader title="LinkedIn queue" description="The connection requests and approved messages the LinkedIn companion on your computer works through, one at a time. Nothing here is queued on its own: a person queued each task." />
      <Suspense fallback={<BentoSkeleton variant="card" label="Loading the LinkedIn queue…" chartHeight={120} />}>
        <QueueLoader />
      </Suspense>
    </FadeIn>
  );
}
