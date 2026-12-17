"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { Send } from "lucide-react";
import type { ContactView, LinkedinSettingsView, TaskView } from "@/lib/contracts/linkedin";
import type { DraftView } from "@/lib/contracts/draft";
import { linkedinApi, type FollowUpDays } from "@/lib/ui/api-linkedin";
import {
  CONNECTION_INFO,
  linkedinContactsHref,
  messagePlan,
  SEND_CONSEQUENCE,
  SEND_FOLLOW_UP_CHOICES,
  SEND_ONE_AT_A_TIME_NOTE,
  SEND_SERVER_NOTE,
  sendCardModel,
  sendPlanWords,
  sendTaskWords,
  taskOfDraft,
  canCancelTask,
} from "@/lib/ui/linkedin";
import { FOLLOW_UP_REMINDER_NOTE } from "@/lib/ui/outreach";
import { can } from "@/lib/ui/permissions";
import { Banner } from "@/components/companies/Banner";
import { Btn } from "@/components/companies/Btn";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { BentoSkeleton } from "@/components/ui/BentoSkeleton";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { FIELD_LABEL, INPUT, LINK, NOTE, TaskStateChip } from "./parts";
import { useCompanyLinkedin } from "./useCompanyLinkedin";

/** A message task always has a contact, but the contract allows none (a people search has none): the words then say "this contact", never "null". */
const THIS_CONTACT = "this contact";

/**
 * The fields of the queue dialog: the contact of this company (nothing preselected when there are several), the reminder choice, and the words that say what will happen for the
 * chosen contact. Pure markup, so every state is tested without a browser.
 */
export function SendDialogFields({
  idBase,
  contacts,
  contactId,
  follow,
  waitDays,
  problem,
  onContact,
  onFollow,
}: {
  idBase: string;
  contacts: readonly ContactView[];
  contactId: string;
  follow: string;
  waitDays: number;
  problem: string | null;
  onContact: (id: string) => void;
  onFollow: (v: string) => void;
}) {
  const chosen = contacts.find((c) => c.id === contactId) ?? null;
  const plan = chosen ? messagePlan(chosen.connection_state) : null;
  return (
    <div className="flex flex-col gap-4 text-ink">
      <p className="m-0 text-sm leading-[1.55] font-medium text-ink">{SEND_CONSEQUENCE}</p>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${idBase}-contact`} className={FIELD_LABEL}>
          Send it to
        </label>
        <select id={`${idBase}-contact`} value={contactId} onChange={(e) => onContact(e.target.value)} aria-describedby={`${idBase}-plan`} className={INPUT}>
          {contacts.length > 1 ? <option value="">Choose a contact</option> : null}
          {contacts.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} ({CONNECTION_INFO[c.connection_state].label})
            </option>
          ))}
        </select>
        <p id={`${idBase}-plan`} className={plan === "refused" ? "m-0 text-[13px] leading-snug font-semibold text-danger" : NOTE}>
          {chosen ? sendPlanWords(chosen.connection_state, chosen.name, waitDays) : "Choose who receives it. Only people saved for this company are listed."}
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${idBase}-follow`} className={FIELD_LABEL}>
          Follow-up reminder
        </label>
        <select id={`${idBase}-follow`} value={follow} onChange={(e) => onFollow(e.target.value)} aria-describedby={`${idBase}-follow-note`} className={`${INPUT} max-w-xs`}>
          {SEND_FOLLOW_UP_CHOICES.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
        <p id={`${idBase}-follow-note`} className={NOTE}>
          {FOLLOW_UP_REMINDER_NOTE}
        </p>
      </div>
      <p className={NOTE}>{SEND_ONE_AT_A_TIME_NOTE}</p>
      {problem ? (
        <p role="alert" className="m-0 text-[13.5px] leading-snug font-semibold text-danger">
          {problem}
        </p>
      ) : null}
    </div>
  );
}

/** The state of a queued task on the approval view: the chip, the sentence, and Cancel while it can still be cancelled. */
export function SendTaskPanel({ task, waitDays, cancelling, problem, onCancel }: { task: TaskView; waitDays: number; cancelling: boolean; problem: string | null; onCancel: () => void }) {
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center gap-2.5">
        <TaskStateChip state={task.state} />
      </div>
      <p className="m-0 text-sm leading-[1.55] text-ink">{sendTaskWords(task, task.contact_name ?? THIS_CONTACT, waitDays)}</p>
      <div className="flex flex-wrap items-center gap-3">
        {canCancelTask(task) ? (
          <Btn variant="ghost" size="sm" onClick={onCancel} loading={cancelling} aria-label={`Cancel the queued message for ${task.contact_name ?? THIS_CONTACT}`}>
            Cancel
          </Btn>
        ) : null}
        {task.state === "COMPLETED" ? (
          <Link href="/outreach" className={`${LINK} inline-flex min-h-11 items-center text-sm`}>
            Open Outreach
          </Link>
        ) : null}
      </div>
      {problem ? (
        <p role="alert" className="m-0 text-[13px] leading-snug font-semibold text-danger">
          {problem}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The body of the card once the company's data is read. `onQueued` is called after a message was queued, so the card reads again.
 */
export function SendBody({
  draft,
  settings,
  contacts,
  tasks,
  reload,
}: {
  draft: Pick<DraftView, "id" | "company_id" | "state" | "warnings" | "version">;
  settings: LinkedinSettingsView | null;
  contacts: readonly ContactView[];
  tasks: readonly TaskView[];
  reload: () => Promise<void>;
}) {
  const idBase = useId();
  const [open, setOpen] = useState(false);
  const [contactId, setContactId] = useState("");
  const [follow, setFollow] = useState("none");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [taskProblem, setTaskProblem] = useState<string | null>(null);
  const [focusTick, setFocusTick] = useState(0);
  const bodyRef = useRef<HTMLDivElement>(null);

  // After queueing or cancelling, the button that had the keyboard is gone: focus goes to the card's status, which a screen reader then reads.
  useEffect(() => {
    if (focusTick > 0) bodyRef.current?.focus();
  }, [focusTick]);

  const task = taskOfDraft(draft.id, tasks);
  const model = sendCardModel({ draftState: draft.state, warnings: draft.warnings, settings, contactCount: contacts.length, task });
  if (model.kind === "hidden") return null;
  const waitDays = settings?.message_wait_days_after_accept ?? 0;
  const whyId = `${idBase}-why`;

  function openDialog() {
    setProblem(null);
    setFollow("none");
    setContactId(contacts.length === 1 ? contacts[0].id : "");
    setOpen(true);
  }

  async function confirm() {
    if (busy) return;
    const chosen = contacts.find((c) => c.id === contactId);
    if (!chosen) {
      setProblem("Choose who receives the message.");
      return;
    }
    if (messagePlan(chosen.connection_state) === "refused") {
      setProblem(sendPlanWords(chosen.connection_state, chosen.name, waitDays));
      return;
    }
    const days = SEND_FOLLOW_UP_CHOICES.find((c) => c.value === follow)?.days ?? null;
    setBusy(true);
    setProblem(null);
    try {
      await linkedinApi.queueMessage(draft.id, chosen.id, days as FollowUpDays);
      setOpen(false);
      await reload();
      setFocusTick((n) => n + 1);
    } catch (err) {
      setProblem(err instanceof Error && err.message ? err.message : "The message could not be queued. Nothing was changed.");
      await reload(); // what is on screen is what is stored
    } finally {
      setBusy(false);
    }
  }

  async function cancel(t: TaskView) {
    if (cancelling) return;
    setCancelling(true);
    setTaskProblem(null);
    try {
      await linkedinApi.cancelTask(t.id);
    } catch (err) {
      setTaskProblem(err instanceof Error && err.message ? err.message : "The task could not be cancelled.");
    } finally {
      setCancelling(false);
      await reload();
      setFocusTick((n) => n + 1);
    }
  }

  const showAgain = model.kind === "button" && model.again !== null && (model.again.state === "FAILED" || model.again.state === "CANCELLED" || model.again.state === "NEEDS_PERSON");
  const button = model.kind === "button" ? model : null;
  return (
    <>
      <div
        ref={bodyRef}
        tabIndex={-1}
        role="group"
        aria-label="LinkedIn companion status of this message"
        className="flex flex-col gap-3 outline-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-focus"
      >
        {model.kind === "task" ? (
          <SendTaskPanel task={model.task} waitDays={waitDays} cancelling={cancelling} problem={taskProblem} onCancel={() => void cancel(model.task)} />
        ) : null}
        {button ? (
          <>
            {showAgain && button.again ? (
              <div className="flex flex-col gap-2 rounded-2xl bg-surface-sunken p-3.5">
                <TaskStateChip state={button.again.state} />
                <p className="m-0 text-[13.5px] leading-snug text-ink">{sendTaskWords(button.again, button.again.contact_name ?? THIS_CONTACT, waitDays)}</p>
                <p className={NOTE}>You can queue the message again below.</p>
              </div>
            ) : null}
            <p className="m-0 text-sm leading-[1.55] text-ink">{SEND_CONSEQUENCE}</p>
            <div className="flex flex-wrap items-center gap-3">
              <Btn
                variant="pri"
                onClick={() => {
                  if (button.reason === null) openDialog();
                }}
                aria-disabled={button.reason !== null || undefined}
                aria-describedby={button.reason !== null ? whyId : undefined}
              >
                <Send aria-hidden className="size-4" />
                Send with the LinkedIn companion
              </Btn>
              {button.addContact ? (
                <Link href={linkedinContactsHref(draft.company_id)} className={`${LINK} inline-flex min-h-11 items-center text-sm`}>
                  Add a contact
                </Link>
              ) : null}
            </div>
            {button.reason !== null ? (
              <p id={whyId} className={NOTE}>
                {button.reason}
              </p>
            ) : null}
            <p className={NOTE}>{SEND_SERVER_NOTE}</p>
          </>
        ) : null}
      </div>
      <ConfirmDialog open={open} title="Send with the LinkedIn companion?" confirmLabel="Queue this message" confirmVariant="primary" busy={busy} onConfirm={() => void confirm()} onCancel={() => setOpen(false)}>
        <SendDialogFields idBase={idBase} contacts={contacts} contactId={contactId} follow={follow} waitDays={waitDays} problem={problem} onContact={setContactId} onFollow={setFollow} />
      </ConfirmDialog>
    </>
  );
}

/**
 * The "Send with the LinkedIn companion" card of the approval view (CR-016 phase E2), for a Reviewer or Admin, directly under the decision. On an approved draft it offers one button:
 * choose one contact of this company and a follow-up reminder, read what will happen, and queue this one draft. Contact missing, the feature switched off, paused or stopped by the kill
 * switch, and a company on hold keep the button visible and dimmed, with the plain reason next to it. After queueing it shows the state of the task. A Researcher sees nothing here.
 */
export function LinkedinSendCard({ draft, roles }: { draft: Pick<DraftView, "id" | "company_id" | "state" | "warnings" | "version">; roles: readonly string[] }) {
  const reviewer = can(roles, "review");
  const model = useCompanyLinkedin(draft.company_id, reviewer);
  if (!reviewer) return null;
  if (model.error && !model.loaded) {
    return (
      <BentoCard title="LinkedIn companion">
        <Banner tone="danger" action={<Btn size="sm" onClick={() => void model.reload()}>Try again</Btn>}>
          {model.error}
        </Banner>
      </BentoCard>
    );
  }
  if (!model.loaded) {
    // Only an approved draft (or one that has a task) shows this card, but that is known only after the read: the skeleton is shown for an approved draft only.
    return draft.state === "APPROVED" ? (
      <BentoCard title="LinkedIn companion" busy>
        <BentoSkeleton variant="card" label="Loading the LinkedIn companion…" chartHeight={50} />
      </BentoCard>
    ) : null;
  }
  const hasBody = sendCardModel({ draftState: draft.state, warnings: draft.warnings, settings: model.settings, contactCount: model.contacts?.length ?? 0, task: taskOfDraft(draft.id, model.tasks) }).kind !== "hidden";
  if (!hasBody) return null;
  return (
    <BentoCard title="LinkedIn companion" description="Send this approved message with the companion on your computer." bodyClassName="gap-3.5">
      <SendBody draft={draft} settings={model.settings} contacts={model.contacts ?? []} tasks={model.tasks} reload={model.reload} />
    </BentoCard>
  );
}
