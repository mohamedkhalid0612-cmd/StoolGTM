"use client";

import { useEffect, useId, useState } from "react";
import { Ban, BookOpenCheck, Bot, Pencil, Plus, Search, Send, Trash2 } from "lucide-react";
import { ContactInput, LINKEDIN_CONNECTION_BUSY_MESSAGE, LINKEDIN_CONTACT_LIMIT_MESSAGE, LINKEDIN_PROFILE_URL_MESSAGE, type ContactView, type TaskView } from "@/lib/contracts/linkedin";
import { ApiClientError } from "@/lib/ui/api";
import { canErase } from "@/lib/ui/governance";
import { linkedinApi } from "@/lib/ui/api-linkedin";
import {
  activeTaskOf,
  CHECK_REPLIES_LABEL,
  CHECK_REPLIES_QUEUED,
  checkRepliesReason,
  CONTACT_COUNT_NOTE,
  contactBadges,
  DO_NOT_CONTACT_LABEL,
  DO_NOT_CONTACT_WORDS,
  FIND_PEOPLE_LABEL,
  FIND_PEOPLE_NOTE,
  FIND_PEOPLE_QUEUED,
  findPeopleReason,
  isActiveTask,
  CONTACTS_FOR_REVIEWERS_NOTE,
  companyBlockReason,
  connectGate,
  correctionChoices,
  LINKEDIN_CONTACTS_ANCHOR,
  queueBlockReason,
  taskLine,
} from "@/lib/ui/linkedin";
import { can } from "@/lib/ui/permissions";
import { Banner } from "@/components/companies/Banner";
import { Btn } from "@/components/companies/Btn";
import { EraseContactButton } from "@/components/cancel/EraseContact";
import { useSession } from "@/components/shell/SessionProvider";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { BentoSkeleton } from "@/components/ui/BentoSkeleton";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { PillSelect } from "@/components/ui/Pill";
import { Chip } from "@/components/ui/Chip";
import { ConnectionChip, FIELD_LABEL, INPUT, NOTE, ProfileLink } from "./parts";
import { useCompanyLinkedin } from "./useCompanyLinkedin";

const QUEUE_REASON_ID = "linkedin-contacts-why";

type ContactErrors = { name?: string; profile_url?: string; form?: string };

/** Checks a name and a pasted link with the contract's own schema (the server checks them again and normalises the link). */
export function checkContact(name: string, link: string): { ok: true; input: ContactInput } | { ok: false; errors: ContactErrors } {
  const parsed = ContactInput.safeParse({ name, profile_url: link.trim() });
  if (parsed.success) return { ok: true, input: parsed.data };
  const errors: ContactErrors = {};
  for (const issue of parsed.error.issues) {
    const key = issue.path[0] === "name" ? "name" : issue.path[0] === "profile_url" ? "profile_url" : "form";
    errors[key] ??= issue.message;
  }
  return { ok: false, errors };
}

/** The server's refusal as plain sentences on the right boxes (`fields` of a 400) or on the form (a 409 such as "already saved"). */
export function serverContactErrors(err: unknown): ContactErrors {
  if (err instanceof ApiClientError) {
    const out: ContactErrors = {};
    if (err.fields.name) out.name = err.fields.name;
    if (err.fields.profile_url) out.profile_url = err.fields.profile_url;
    if (!out.name && !out.profile_url) out.form = err.message;
    return out;
  }
  return { form: err instanceof Error && err.message ? err.message : "That could not be saved. Nothing was changed." };
}

/** The two boxes of the add and edit forms: the name, and the pasted link. The link is checked and normalised, never fetched. */
export function ContactFields({ idBase, name, link, errors, disabled, onName, onLink }: { idBase: string; name: string; link: string; errors: ContactErrors; disabled: boolean; onName: (v: string) => void; onLink: (v: string) => void }) {
  return (
    <div className="grid grid-cols-1 gap-x-4 gap-y-4 sm:grid-cols-2">
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${idBase}-name`} className={FIELD_LABEL}>
          Name
        </label>
        <input
          id={`${idBase}-name`}
          type="text"
          value={name}
          maxLength={120}
          autoComplete="off"
          disabled={disabled}
          aria-invalid={errors.name ? true : undefined}
          aria-describedby={errors.name ? `${idBase}-name-error` : undefined}
          onChange={(e) => onName(e.target.value)}
          className={INPUT}
        />
        {errors.name ? (
          <p id={`${idBase}-name-error`} role="alert" className="m-0 text-[13px] leading-snug font-semibold text-danger">
            {errors.name}
          </p>
        ) : null}
      </div>
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${idBase}-link`} className={FIELD_LABEL}>
          Profile link
        </label>
        <input
          id={`${idBase}-link`}
          type="text"
          inputMode="url"
          value={link}
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          aria-invalid={errors.profile_url ? true : undefined}
          aria-describedby={`${idBase}-link-hint${errors.profile_url ? ` ${idBase}-link-error` : ""}`}
          onChange={(e) => onLink(e.target.value)}
          className={INPUT}
        />
        <p id={`${idBase}-link-hint`} className={NOTE}>
          {LINKEDIN_PROFILE_URL_MESSAGE}
        </p>
        {errors.profile_url ? (
          <p id={`${idBase}-link-error`} role="alert" className="m-0 text-[13px] leading-snug font-semibold text-danger">
            {errors.profile_url}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** Adds one contact: a name and a pasted link. Off, with the contract's sentence, when the company already has ten. */
function AddContactForm({ companyId, full, onAdded }: { companyId: string; full: boolean; onAdded: () => Promise<void> }) {
  const idBase = useId();
  const [name, setName] = useState("");
  const [link, setLink] = useState("");
  const [errors, setErrors] = useState<ContactErrors>({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || full) return;
    setDone(null);
    const check = checkContact(name, link);
    if (!check.ok) {
      setErrors(check.errors);
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      const added = await linkedinApi.addContact(companyId, check.input);
      setName("");
      setLink("");
      setDone(`${added.name} was saved.`);
      await onAdded();
    } catch (err) {
      setErrors(serverContactErrors(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate aria-label="Add a LinkedIn contact" className="flex flex-col gap-3 rounded-2xl bg-surface-sunken p-4">
      <h3 className="m-0 text-[15px] font-semibold text-ink">Add a contact</h3>
      <ContactFields idBase={idBase} name={name} link={link} errors={errors} disabled={busy || full} onName={setName} onLink={setLink} />
      {errors.form ? (
        <p role="alert" className="m-0 text-[13px] leading-snug font-semibold text-danger">
          {errors.form}
        </p>
      ) : null}
      {full ? <p className={NOTE}>{LINKEDIN_CONTACT_LIMIT_MESSAGE}</p> : null}
      {done ? (
        <p role="status" className="m-0 text-[13px] leading-snug font-semibold text-success">
          {done}
        </p>
      ) : null}
      <div>
        <Btn variant="pri" type="submit" loading={busy} aria-disabled={full || undefined}>
          <Plus aria-hidden className="size-4" />
          Save contact
        </Btn>
      </div>
    </form>
  );
}

/**
 * One saved contact: the name, the profile link (a plain link that opens in a new tab; the product never opens or fetches it), the connection state in words, the waiting or queued
 * task in one line, and the actions: Send connection request, Edit, Remove, and a box to correct the state when the person knows better. An action that is off keeps its button, and the
 * plain reason is next to it. The server checks every rule again.
 */
export function ContactRow({
  contact,
  task,
  queueReason,
  queueReasonId,
  now,
  onChanged,
  eraseCompany,
}: {
  contact: ContactView;
  task: TaskView | null;
  /** Why nothing can be queued for this company right now (feature off, kill switch, pause, company blocked), or null. */
  queueReason: string | null;
  /** The id of an element on the page that already shows `queueReason` (the card's banner); without one the row shows the reason itself. */
  queueReasonId?: string;
  now: Date;
  onChanged: () => Promise<void>;
  /** M6: set only for an Admin: the company the Erase dialog names (never the person). Without it no Erase button is drawn; the server checks the role again. */
  eraseCompany?: string | null;
}) {
  const idBase = useId();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(contact.name);
  const [link, setLink] = useState(contact.profile_url);
  const [errors, setErrors] = useState<ContactErrors>({});
  const [busy, setBusy] = useState<"save" | "connect" | "remove" | "state" | "check" | null>(null);
  const [removing, setRemoving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [queued, setQueued] = useState<string | null>(null);

  // CR-018: a contact who asked not to be contacted gets nothing queued and nothing read; the words say so beside the buttons.
  const dnc = contact.do_not_contact === true;
  const dncId = `${idBase}-dnc`;
  const gate = connectGate(contact, now);
  const connectReason = dnc ? DO_NOT_CONTACT_WORDS : gate.kind === "ready" ? queueReason : gate.kind === "blocked" ? gate.reason : null;
  const connectOff = connectReason !== null;
  const reasonOwn = !dnc && connectOff && !(gate.kind === "ready" && queueReasonId);
  const stateBusy = contact.connection_state === "REQUEST_QUEUED";
  const checkReason = checkRepliesReason(contact, queueReason);
  const checkShowsOwn = !dnc && checkReason !== null && !queueReasonId && !(reasonOwn && connectReason === checkReason);
  const checkReasonId = `${idBase}-check-why`;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const check = checkContact(name, link);
    if (!check.ok) {
      setErrors(check.errors);
      return;
    }
    setErrors({});
    setBusy("save");
    try {
      const patch: { name?: string; profile_url?: string } = {};
      if (check.input.name !== contact.name) patch.name = check.input.name;
      if (check.input.profile_url !== contact.profile_url) patch.profile_url = check.input.profile_url;
      if (Object.keys(patch).length > 0) await linkedinApi.updateContact(contact.id, patch);
      setEditing(false);
      await onChanged();
    } catch (err) {
      setErrors(serverContactErrors(err));
    } finally {
      setBusy(null);
    }
  }

  async function connect() {
    if (busy || connectOff) return;
    setProblem(null);
    setBusy("connect");
    try {
      await linkedinApi.queueConnect(contact.id);
    } catch (err) {
      setProblem(err instanceof Error && err.message ? err.message : "The request could not be queued.");
    } finally {
      setBusy(null);
      await onChanged();
    }
  }

  async function checkReplies() {
    if (busy || checkReason !== null) return;
    setProblem(null);
    setQueued(null);
    setBusy("check");
    try {
      await linkedinApi.queueCheckReply(contact.id);
      setQueued(CHECK_REPLIES_QUEUED);
    } catch (err) {
      setProblem(err instanceof Error && err.message ? err.message : "The reading of replies could not be queued.");
    } finally {
      setBusy(null);
      await onChanged();
    }
  }

  async function correct(value: string) {
    if (!value || busy || stateBusy) return;
    setProblem(null);
    setBusy("state");
    try {
      await linkedinApi.setConnection(contact.id, value as "CONNECTED" | "NOT_CONNECTED");
    } catch (err) {
      setProblem(err instanceof Error && err.message ? err.message : "The state could not be changed.");
    } finally {
      setBusy(null);
      await onChanged();
    }
  }

  async function remove() {
    if (busy) return;
    setBusy("remove");
    try {
      await linkedinApi.removeContact(contact.id);
      setRemoving(false);
      await onChanged();
    } catch (err) {
      setRemoving(false);
      setProblem(err instanceof Error && err.message ? err.message : "The contact could not be removed.");
    } finally {
      setBusy(null);
    }
  }

  if (editing) {
    return (
      <li className="list-none">
        <form onSubmit={save} noValidate aria-label={`Edit ${contact.name}`} className="flex flex-col gap-3 rounded-2xl px-3.5 py-3 shadow-[inset_0_0_0_1px_var(--p-line-strong)]">
          <ContactFields idBase={idBase} name={name} link={link} errors={errors} disabled={busy === "save"} onName={setName} onLink={setLink} />
          <p className={NOTE}>Changing the link means it is another person, so the connection state starts again at Not connected and anything waiting for the old link is cancelled.</p>
          {errors.form ? (
            <p role="alert" className="m-0 text-[13px] leading-snug font-semibold text-danger">
              {errors.form}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Btn variant="pri" size="sm" type="submit" loading={busy === "save"}>
              Save changes
            </Btn>
            <Btn
              variant="ghost"
              size="sm"
              onClick={() => {
                setEditing(false);
                setName(contact.name);
                setLink(contact.profile_url);
                setErrors({});
              }}
            >
              Cancel
            </Btn>
          </div>
        </form>
      </li>
    );
  }

  const reasonId = `${idBase}-why`;
  return (
    <li className="flex min-w-0 list-none flex-col gap-2 rounded-2xl px-3.5 py-3 shadow-[inset_0_0_0_1px_var(--p-line)]">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <b className="text-[15px] font-semibold text-ink [overflow-wrap:anywhere]">{contact.name}</b>
        <ConnectionChip state={contact.connection_state} />
        {contactBadges(contact).map((b) => (
          <Chip key={b.key} tone="info" icon={b.key === "found" ? Search : Bot} label={b.label} description={b.description} />
        ))}
        {dnc ? <Chip tone="danger" icon={Ban} label={DO_NOT_CONTACT_LABEL} description={DO_NOT_CONTACT_WORDS} /> : null}
      </div>
      {dnc ? (
        <p id={dncId} className="m-0 text-[13px] leading-snug text-ink">
          {DO_NOT_CONTACT_WORDS}
        </p>
      ) : null}
      <ProfileLink url={contact.profile_url} />
      {task ? (
        <p className="m-0 text-[13px] leading-snug text-ink">
          <b className="font-semibold">{taskLine(task)}</b>
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {gate.kind !== "none" ? (
          <Btn
            variant="sec"
            size="sm"
            onClick={() => void connect()}
            loading={busy === "connect"}
            aria-disabled={connectOff || undefined}
            aria-describedby={connectOff ? (dnc ? dncId : reasonOwn ? reasonId : queueReasonId) : undefined}
            aria-label={`Send connection request to ${contact.name}`}
          >
            <Send aria-hidden className="size-4" />
            Send connection request
          </Btn>
        ) : null}
        {/* CR-018 F3: read this conversation once. One click, one task. */}
        <Btn
          variant="sec"
          size="sm"
          onClick={() => void checkReplies()}
          loading={busy === "check"}
          aria-disabled={checkReason !== null || undefined}
          aria-describedby={checkReason === null ? undefined : dnc ? dncId : queueReasonId ? queueReasonId : checkShowsOwn ? checkReasonId : reasonId}
          aria-label={`Check for replies from ${contact.name}`}
        >
          <BookOpenCheck aria-hidden className="size-4" />
          {CHECK_REPLIES_LABEL}
        </Btn>
        <Btn variant="ghost" size="sm" onClick={() => setEditing(true)} aria-label={`Edit ${contact.name}`}>
          <Pencil aria-hidden className="size-4" />
          Edit
        </Btn>
        <Btn variant="ghost" size="sm" onClick={() => setRemoving(true)} aria-label={`Remove ${contact.name}`}>
          <Trash2 aria-hidden className="size-4" />
          Remove
        </Btn>
        {eraseCompany ? <EraseContactButton contactId={contact.id} companyName={eraseCompany} onErased={onChanged} /> : null}
        <PillSelect
          label={`Correct the connection state of ${contact.name}`}
          value=""
          disabled={stateBusy || busy === "state"}
          onChange={(v) => void correct(v)}
          options={correctionChoices(contact.connection_state)}
        />
      </div>
      {reasonOwn ? (
        <p id={reasonId} className={NOTE}>
          {connectReason}
        </p>
      ) : null}
      {checkShowsOwn ? (
        <p id={checkReasonId} className={NOTE}>
          {checkReason}
        </p>
      ) : null}
      {queued ? (
        <p role="status" className="m-0 text-[13px] leading-snug font-semibold text-success">
          {queued}
        </p>
      ) : null}
      {stateBusy ? <p className={NOTE}>{LINKEDIN_CONNECTION_BUSY_MESSAGE}</p> : null}
      {problem ? (
        <p role="alert" className="m-0 text-[13px] leading-snug font-semibold text-danger">
          {problem}
        </p>
      ) : null}
      <ConfirmDialog open={removing} title="Remove this contact?" confirmLabel="Remove contact" busy={busy === "remove"} onConfirm={() => void remove()} onCancel={() => setRemoving(false)}>
        <p className="m-0">
          {contact.name} and the saved link are deleted. Anything queued or waiting for this person is cancelled. This cannot be undone, but you can add the contact again.
        </p>
      </ConfirmDialog>
    </li>
  );
}

/** The contacts list, or the plain line that there are none. */
export function ContactList({
  contacts,
  tasks,
  queueReason,
  queueReasonId,
  now,
  onChanged,
  eraseCompany,
}: {
  contacts: readonly ContactView[];
  tasks: readonly TaskView[];
  queueReason: string | null;
  queueReasonId?: string;
  now: Date;
  onChanged: () => Promise<void>;
  eraseCompany?: string | null;
}) {
  if (contacts.length === 0) return <p className="m-0 text-sm leading-[1.55] text-ink">No contact is saved for this company yet. Add the person you want to reach on LinkedIn below.</p>;
  return (
    <ul aria-label="Saved LinkedIn contacts" className="m-0 flex list-none flex-col gap-3 p-0">
      {contacts.map((c) => (
        <ContactRow key={c.id} contact={c} task={activeTaskOf(c.id, tasks)} queueReason={queueReason} queueReasonId={queueReasonId} now={now} onChanged={onChanged} eraseCompany={eraseCompany} />
      ))}
    </ul>
  );
}

/** What a Researcher sees in place of the card: one plain note. No request is made and no name is ever loaded. */
export function ContactsForReviewersCard() {
  return (
    <BentoCard id={LINKEDIN_CONTACTS_ANCHOR} className="scroll-mt-24" title="LinkedIn contacts" description="The people you can reach on LinkedIn.">
      <p className="m-0 text-sm leading-[1.55] text-ink-muted">{CONTACTS_FOR_REVIEWERS_NOTE}</p>
    </BentoCard>
  );
}

/**
 * "Find people" (CR-018 phase F2): asks the companion to search LinkedIn for people at this company. One click queues one search task (`FIND_CONTACTS`); the contacts it finds appear in the
 * list below once the companion has run it. It is off, with the reason in words, when the companion is off, stopped or paused, or the company is on hold or suppressed. The result is the
 * plain sentence "Queued", or the server's own refusal; nothing is shown as found before the companion has reported. The server checks everything again.
 */
export function FindPeopleControl({ companyId, reason, reasonId, task, onQueued }: { companyId: string; reason: string | null; reasonId?: string; task: TaskView | null; onQueued: () => Promise<void> }) {
  const noteId = useId();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const off = findPeopleReason(reason) !== null;

  async function find() {
    if (busy || off) return;
    setResult(null);
    setBusy(true);
    try {
      await linkedinApi.queueFindContacts(companyId);
      setResult({ ok: true, text: FIND_PEOPLE_QUEUED });
    } catch (err) {
      setResult({ ok: false, text: err instanceof Error && err.message ? err.message : "The search could not be queued. Nothing was done." });
    } finally {
      setBusy(false);
      await onQueued();
    }
  }

  return (
    <div className="flex flex-col gap-2 rounded-2xl bg-surface-sunken p-4">
      <div className="flex flex-wrap items-center gap-3">
        <Btn variant="sec" size="sm" onClick={() => void find()} loading={busy} aria-disabled={off || undefined} aria-describedby={off ? (reasonId ?? noteId) : noteId}>
          <Search aria-hidden className="size-4" />
          {FIND_PEOPLE_LABEL}
        </Btn>
        {task ? <b className="text-[13px] font-semibold text-ink">{taskLine(task)}</b> : null}
      </div>
      <p id={noteId} className={NOTE}>
        {FIND_PEOPLE_NOTE}
      </p>
      {off && !reasonId ? <p className={NOTE}>{reason}</p> : null}
      {result ? (
        <p role={result.ok ? "status" : "alert"} className={`m-0 text-[13px] leading-snug font-semibold ${result.ok ? "text-success" : "text-danger"}`}>
          {result.text}
        </p>
      ) : null}
    </div>
  );
}

function ContactsLoaded({ companyId, companyStatus, companyName }: { companyId: string; companyStatus: string | null; companyName: string | null }) {
  const { me } = useSession();
  const eraseCompany = canErase(me?.roles) ? companyName : null;
  const model = useCompanyLinkedin(companyId, true);
  const [now] = useState(() => new Date());

  // The bell and the approval view link here with #linkedin-contacts: scroll to the card once its contacts are on screen.
  useEffect(() => {
    if (model.loaded && typeof window !== "undefined" && window.location.hash === `#${LINKEDIN_CONTACTS_ANCHOR}`) {
      document.getElementById(LINKEDIN_CONTACTS_ANCHOR)?.scrollIntoView({ block: "start" });
    }
  }, [model.loaded]);

  const queueReason = companyBlockReason(companyStatus) ?? queueBlockReason(model.settings);
  return (
    <BentoCard id={LINKEDIN_CONTACTS_ANCHOR} className="scroll-mt-24" title="LinkedIn contacts" description="The people you can reach on LinkedIn, one at a time." busy={!model.loaded && !model.error} bodyClassName="gap-4">
      {model.error && !model.loaded ? (
        <Banner tone="danger" action={<Btn size="sm" onClick={() => void model.reload()}>Try again</Btn>}>
          {model.error}
        </Banner>
      ) : !model.loaded ? (
        <BentoSkeleton variant="card" label="Loading the contacts…" chartHeight={60} />
      ) : (
        <>
          <p className={NOTE}>
            {CONTACT_COUNT_NOTE(model.contacts?.length ?? 0)}. Links open in a new tab on LinkedIn: this product never opens or reads them. If you know the real state of a connection, correct it with the box on the contact.
          </p>
          {queueReason ? (
            <Banner tone="info" id={QUEUE_REASON_ID}>
              {queueReason}
            </Banner>
          ) : null}
          <FindPeopleControl
            companyId={companyId}
            reason={queueReason}
            reasonId={queueReason ? QUEUE_REASON_ID : undefined}
            task={model.tasks.find((t) => t.kind === "FIND_CONTACTS" && isActiveTask(t)) ?? null}
            onQueued={model.reload}
          />
          <ContactList contacts={model.contacts ?? []} tasks={model.tasks} queueReason={queueReason} queueReasonId={queueReason ? QUEUE_REASON_ID : undefined} now={now} onChanged={model.reload} eraseCompany={eraseCompany} />
          <AddContactForm companyId={companyId} full={(model.contacts?.length ?? 0) >= model.max} onAdded={model.reload} />
        </>
      )}
    </BentoCard>
  );
}

/**
 * The LinkedIn contacts of a company page (CR-016 phase E2): the saved people with their connection state, Send connection request, Edit, Remove and the person's own correction of
 * the state, a form to add a contact (a name and a pasted link), and (CR-018) "Find people" for the company and "Check for replies" on each contact, with a badge for a contact the companion found
 * and a "Do not contact" tag. Reviewer and Admin only: a Researcher sees one plain note and nothing is requested for them.
 */
export function LinkedinContactsCard({ companyId, companyStatus, companyName = null }: { companyId: string; companyStatus: string | null; companyName?: string | null }) {
  const { me } = useSession();
  if (!can(me?.roles, "review")) return <ContactsForReviewersCard />;
  return <ContactsLoaded companyId={companyId} companyStatus={companyStatus} companyName={companyName} />;
}
