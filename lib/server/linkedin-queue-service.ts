/**
 * CR-016 phase E1: the task queue as a person sees it (contract: POST and GET /api/linkedin/tasks, POST /api/linkedin/tasks/[id]/cancel, GET /api/linkedin/usage). The roles are decided by the
 * routes (Reviewer or Admin to queue, list and cancel; every signed-in role reads the numbers). The organization id comes from the session.
 *
 * Queueing is a person's act (a Reviewer or an Admin, one draft at a time) or, since CR-018, the system's own act while Autopilot is on and not paused: then (and only then) the Autopilot may queue
 * a draft IT approved itself (`approved_via` is "autopilot" and nobody asked for it); a draft a person approved is never queued by the system, and the system refuses at once when Autopilot is off or
 * paused. Either way a draft must be APPROVED at the newest version of its own chain, its LinkedIn text must fit, and the company must not be blocked. The server refuses anything else with a plain
 * sentence and queues nothing. A task never changes its draft: the text and its hash are fixed here, and the companion is given
 * exactly that text. Audit details: ids, kinds, states and counts only; never a name, a link or a text.
 */
import { randomUUID } from "node:crypto";
import {
  FOLLOW_UP_NOT_NEEDED_MESSAGE,
  LINKEDIN_ALREADY_QUEUED_MESSAGE,
  LINKEDIN_COMPANY_BLOCKED_MESSAGE,
  LINKEDIN_CONNECT_NOT_NEEDED_MESSAGE,
  LINKEDIN_CONTACT_LIMIT_MESSAGE,
  LINKEDIN_CONTACTS_PER_COMPANY_MAX,
  LINKEDIN_DISABLED_MESSAGE,
  LINKEDIN_DRAFT_CHANGED_MESSAGE,
  LINKEDIN_KILLED_MESSAGE,
  LINKEDIN_NOT_APPROVED_MESSAGE,
  LINKEDIN_NOT_CONNECTED_MESSAGE,
  LINKEDIN_PAUSED_MESSAGE,
  LINKEDIN_REREQUEST_BLOCK_DAYS,
  LINKEDIN_REREQUEST_BLOCKED_MESSAGE,
  LINKEDIN_TASK_FINAL_MESSAGE,
  LINKEDIN_TASK_LIST_MAX,
  LINKEDIN_TEXT_TOO_LONG_MESSAGE,
  FIND_RETRY_DAYS,
  type LinkedinUsage,
  type QueueTaskInput,
  type TaskList,
  type TaskQuery,
  type TaskView,
} from "@/lib/contracts";
import { isCompanyBlocked, isConsentRequired, type DraftRow } from "@/lib/domain/draft-facts";
import { companionText, queueDraftProblem } from "@/lib/domain/draft-linkedin";
import { NEWER_VERSION_MESSAGE } from "@/lib/domain/draft-states";
import { daysBetween, toTaskView, toUsageView, type ContactRow, type FollowUpDays, type TaskRow } from "@/lib/domain/linkedin";
import {
  LINKEDIN_CHANGED_MESSAGE,
  LINKEDIN_CONTACT_COMPANY_MESSAGE,
  LINKEDIN_DELIVERY_UNKNOWN_MESSAGE,
  LINKEDIN_DO_NOT_CONTACT_MESSAGE,
  LINKEDIN_FIND_COUNTRY_MESSAGE,
  LINKEDIN_FIND_RECENT_MESSAGE,
  LINKEDIN_FIND_SWITCH_OFF_MESSAGE,
  LINKEDIN_NO_TEXT_MESSAGE,
  LINKEDIN_NOTHING_DELIVERED_MESSAGE,
  LINKEDIN_READ_SWITCH_OFF_MESSAGE,
  LINKEDIN_THREAD_CLOSED_MESSAGE,
} from "@/lib/domain/linkedin-codes";
import { clearsFollowUp } from "@/lib/domain/outreach";
import { isAutopilot, uid, type ActingContext } from "./actor";
import { hasHighReaderScore } from "./persona-service";
import { hasQualifiedOutreach, OUTREACH_UNQUALIFIED_MESSAGE } from "./outreach-qualification";
import { getDeps } from "./deps";
import { ApiError, notFound } from "./errors";
import { findContact } from "./linkedin-contacts-service";
import { auditLinkedin, cancelOpenTask, endConnectWithoutRequest, settingsOf } from "./linkedin-core";
import { linkedinNow } from "./linkedin-clock";
import { renamedAfterSearch } from "./find-hold";
import type { Store } from "./store";

/** The system queues nothing while Autopilot is off or paused (a person's queueing is not affected). */
export const AUTOPILOT_QUEUE_REFUSED_MESSAGE = "Autopilot is off or paused, so it queues nothing.";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const conflict = (message: string): ApiError => new ApiError("CONFLICT", message);

/** The three switches, in the contract's order: switched off, kill switch, pause. A person cannot queue while any of them holds. */
async function requireRunning(store: Store, orgId: string): Promise<void> {
  const s = await settingsOf(store, orgId);
  if (!s.enabled) throw conflict(LINKEDIN_DISABLED_MESSAGE);
  if (s.kill_switch) throw conflict(LINKEDIN_KILLED_MESSAGE);
  if (s.paused) throw conflict(LINKEDIN_PAUSED_MESSAGE);
}

/** The company must not be suppressed, an existing client, a duplicate or on hold. Reads the company with the organization id; a company that is not found is a plain 409 (the contact says it exists). */
async function requireOpenCompany(store: Store, orgId: string, companyId: string): Promise<void> {
  const [info] = await store.getCampaignCompanyInfos(orgId, [companyId]);
  if (!info || isCompanyBlocked(info.status)) throw conflict(LINKEDIN_COMPANY_BLOCKED_MESSAGE);
}

async function findDraft(ctx: ActingContext, store: Store, id: string): Promise<DraftRow> {
  if (!UUID.test(id)) throw notFound();
  const row = await store.getDraft(ctx.org.id, id);
  if (row) return row;
  if (await store.existsInOtherOrg("draft", id, ctx.org.id)) {
    await store.audit({ orgId: ctx.org.id, actor: uid(ctx), action: "CROSS_ORG_ACCESS_DENIED", targetType: "draft", targetId: id });
  }
  throw notFound();
}

/** The names a task list shows (Reviewer and Admin only: the route decides). A contact or company that cannot be found shows an empty name, never an error. */
async function viewsOf(store: Store, orgId: string, rows: readonly TaskRow[]): Promise<TaskView[]> {
  const companies = new Map((await store.getCampaignCompanyInfos(orgId, [...new Set(rows.map((r) => r.company_id))])).map((c) => [c.id, c.name]));
  const contactIds = rows.flatMap((r) => (r.contact_id === null ? [] : [r.contact_id])); // a people search has no contact
  const contacts = new Map((await store.getContacts(orgId, contactIds)).map((c) => [c.id, c.name]));
  return rows.map((r) => toTaskView(r, { company_name: companies.get(r.company_id) ?? "", contact_name: r.contact_id === null ? null : (contacts.get(r.contact_id) ?? "") }));
}

async function queueConnect(ctx: ActingContext, store: Store, contact: ContactRow, at: Date): Promise<TaskView> {
  const org = ctx.org.id;
  await requireRunning(store, org);
  await requireOpenCompany(store, org, contact.company_id);
  if (contact.connection_state === "REQUEST_QUEUED" || contact.connection_state === "REQUEST_PENDING" || contact.connection_state === "CONNECTED") throw conflict(LINKEDIN_CONNECT_NOT_NEEDED_MESSAGE);
  if (contact.last_request_at !== null && daysBetween(contact.last_request_at, at) < LINKEDIN_REREQUEST_BLOCK_DAYS) throw conflict(LINKEDIN_REREQUEST_BLOCKED_MESSAGE);

  // The contact is claimed for the request first (a compare-and-set), so two people queueing at the same moment cannot both get a task; the task follows.
  let from = contact.connection_state;
  if (from === "UNKNOWN") {
    // there is no direct edge from UNKNOWN to REQUEST_QUEUED: the person's "start again" (NOT_CONNECTED) comes first
    const reset = await store.moveConnection(org, contact.id, "UNKNOWN", "NOT_CONNECTED", { changed_at: at.toISOString() });
    if (!reset) throw conflict(LINKEDIN_CHANGED_MESSAGE);
    from = "NOT_CONNECTED";
  }
  const moved = await store.moveConnection(org, contact.id, from, "REQUEST_QUEUED", { changed_at: at.toISOString() });
  if (!moved) throw conflict(LINKEDIN_CHANGED_MESSAGE);
  const saved = await store.insertTask(org, {
    id: randomUUID(),
    kind: "CONNECT",
    state: "QUEUED",
    company_id: contact.company_id,
    contact_id: contact.id,
    draft_id: null,
    draft_version: null,
    text_hash: null,
    follow_up_days: null,
    queued_by: uid(ctx),
    queued_at: at.toISOString(),
    run_after: null,
  });
  if (!saved.ok) {
    await endConnectWithoutRequest(store, org, contact.id, at); // the task was not created: the contact is not waiting for one
    throw conflict(saved.reason === "duplicate" ? LINKEDIN_ALREADY_QUEUED_MESSAGE : LINKEDIN_CHANGED_MESSAGE);
  }
  await auditLinkedin(store, org, uid(ctx), "LINKEDIN_TASK_QUEUED", { type: "linkedin_task", id: saved.row.id }, { kind: "CONNECT", state: "QUEUED", company_id: contact.company_id, contact_id: contact.id });
  return (await viewsOf(store, org, [saved.row]))[0];
}

/** CR-018 F4: an answer was chosen for a contact other than the one who wrote the reply it answers. Plain words; never a name. */
const ANSWER_OTHER_CONTACT_MESSAGE = "This answer is for a reply from another contact.";

async function queueMessage(ctx: ActingContext, store: Store, contact: ContactRow, draft: DraftRow, followUpDays: FollowUpDays | null, at: Date): Promise<TaskView> {
  const org = ctx.org.id;
  if (contact.company_id !== draft.company_id) throw new ApiError("VALIDATION_FAILED", "Some fields are missing or invalid.", { contact_id: LINKEDIN_CONTACT_COMPANY_MESSAGE });
  await requireRunning(store, org);
  await requireOpenCompany(store, org, draft.company_id);
  // An answer to a reply (sequence 3, CR-018 F4) is the only version of its own chain: the company's other answers are for other replies, so a higher version there never makes this one "not the newest".
  const chain = draft.sequence === 3 ? [] : await store.listCompanyDrafts(org, draft.company_id, draft.sequence);
  const newest = chain.reduce((max, r) => Math.max(max, r.version), draft.version);
  const problem = queueDraftProblem(draft, newest);
  if (problem === "NOT_APPROVED") throw conflict(LINKEDIN_NOT_APPROVED_MESSAGE);
  if (problem === "NOT_NEWEST") throw conflict(NEWER_VERSION_MESSAGE);
  if (problem === "TEXT_EMPTY") throw conflict(LINKEDIN_NO_TEXT_MESSAGE);
  if (problem === "TEXT_TOO_LONG") throw conflict(LINKEDIN_TEXT_TOO_LONG_MESSAGE);
  if (draft.sequence === 2 && draft.parent_draft_id) {
    const parent = await store.getOutreachByDraft(org, draft.parent_draft_id);
    if (parent && clearsFollowUp(parent.outcome)) throw conflict(FOLLOW_UP_NOT_NEEDED_MESSAGE);
  }
  if (draft.sequence === 3) {
    // an answer goes to the person who wrote the reply it answers, and only while that conversation is open (a closed one is a person's to reopen)
    const reply = draft.reply_to_id ? await store.getReply(org, draft.reply_to_id) : null;
    if (!reply || reply.contact_id !== contact.id) throw conflict(ANSWER_OTHER_CONTACT_MESSAGE);
    if (contact.thread_closed_at !== null) throw conflict(LINKEDIN_THREAD_CLOSED_MESSAGE);
  }
  // a message of this draft that may already be in someone's inbox (the lease ran out, or the companion could not confirm it) is never sent a second time by the companion
  const unconfirmed = (await store.listTasksOfDraft(org, draft.id, ["NEEDS_PERSON"])).some((t) => t.needs_person_code === "DELIVERY_UNKNOWN");
  if (unconfirmed) throw conflict(LINKEDIN_DELIVERY_UNKNOWN_MESSAGE);
  const state = contact.connection_state === "CONNECTED" ? "QUEUED" : contact.connection_state === "REQUEST_QUEUED" || contact.connection_state === "REQUEST_PENDING" ? "WAITING_FOR_CONNECTION" : null;
  if (state === null) throw conflict(LINKEDIN_NOT_CONNECTED_MESSAGE);
  const saved = await store.insertTask(org, {
    id: randomUUID(),
    kind: "MESSAGE",
    state,
    company_id: draft.company_id,
    contact_id: contact.id,
    draft_id: draft.id,
    draft_version: draft.version,
    text_hash: companionText(draft).hash,
    follow_up_days: followUpDays,
    queued_by: uid(ctx),
    queued_at: at.toISOString(),
    run_after: null,
  });
  if (!saved.ok) throw conflict(saved.reason === "duplicate" ? LINKEDIN_ALREADY_QUEUED_MESSAGE : LINKEDIN_DRAFT_CHANGED_MESSAGE);
  await auditLinkedin(
    store,
    org,
    uid(ctx),
    "LINKEDIN_TASK_QUEUED",
    { type: "linkedin_task", id: saved.row.id },
    { kind: "MESSAGE", state, company_id: draft.company_id, contact_id: contact.id, draft_id: draft.id, draft_version: draft.version, follow_up_days: followUpDays },
  );
  return (await viewsOf(store, org, [saved.row]))[0];
}

/**
 * CR-018 F2: a people search for one company (the task has no contact). A person (Reviewer or Admin) may ask for any company that is not blocked; the SYSTEM (Autopilot) also needs a known country that
 * is not Germany, and does not search a company again within FIND_RETRY_DAYS of a finished search. At most one live (queued or claimed) search per company, for everyone. A company that already has the
 * most contacts it may have is refused: the search could save nobody. The task row keeps no card and no name; the result service saves the one chosen card as a contact.
 */
async function queueFind(ctx: ActingContext, store: Store, companyId: string, at: Date): Promise<TaskView> {
  const org = ctx.org.id;
  if (!UUID.test(companyId)) throw notFound();
  const [info] = await store.getCampaignCompanyInfos(org, [companyId]);
  if (!info) {
    if (await store.existsInOtherOrg("company", companyId, org)) await store.audit({ orgId: org, actor: uid(ctx), action: "CROSS_ORG_ACCESS_DENIED", targetType: "company", targetId: companyId });
    throw notFound();
  }
  await requireRunning(store, org);
  if (isCompanyBlocked(info.status)) throw conflict(LINKEDIN_COMPANY_BLOCKED_MESSAGE);
  if (isAutopilot(ctx) && (info.country.trim() === "" || isConsentRequired(info.country.trim()))) throw conflict(LINKEDIN_FIND_COUNTRY_MESSAGE); // a person may ask; the system never searches there
  if ((await store.listContacts(org, companyId)).length >= LINKEDIN_CONTACTS_PER_COMPANY_MAX) throw conflict(LINKEDIN_CONTACT_LIMIT_MESSAGE);
  const earlier = await store.listFindTasksOfCompanies(org, [companyId]);
  if (earlier.some((t) => t.state === "QUEUED" || t.state === "CLAIMED")) throw conflict(LINKEDIN_ALREADY_QUEUED_MESSAGE);
  if (isAutopilot(ctx)) {
    // a search made under a name that research has since corrected does not hold the company (see find-hold.ts)
    const renames = await store.listCompanyRenames(org, new Date(at.getTime() - FIND_RETRY_DAYS * 86_400_000).toISOString());
    if (earlier.some((t) => t.state === "COMPLETED" && t.finished_at !== null && daysBetween(t.finished_at, at) < FIND_RETRY_DAYS && !renamedAfterSearch(renames, companyId, t.finished_at))) throw conflict(LINKEDIN_FIND_RECENT_MESSAGE);
  }
  const saved = await store.insertTask(org, {
    id: randomUUID(),
    kind: "FIND_CONTACTS",
    state: "QUEUED",
    company_id: companyId,
    contact_id: null,
    draft_id: null,
    draft_version: null,
    text_hash: null,
    follow_up_days: null,
    queued_by: uid(ctx),
    queued_at: at.toISOString(),
    run_after: null,
  });
  if (!saved.ok) throw conflict(saved.reason === "duplicate" ? LINKEDIN_ALREADY_QUEUED_MESSAGE : LINKEDIN_CHANGED_MESSAGE);
  await auditLinkedin(store, org, uid(ctx), "LINKEDIN_TASK_QUEUED", { type: "linkedin_task", id: saved.row.id }, { kind: "FIND_CONTACTS", state: "QUEUED", company_id: companyId });
  return (await viewsOf(store, org, [saved.row]))[0];
}

/**
 * CR-018 F3: read the conversation with one contact once. The contact must not have asked to be left alone, its conversation must not be closed, the company must not be blocked, and at most one
 * read per contact is live. The SYSTEM also needs a message the companion or a person delivered on LinkedIn to that company (an outreach record with the LinkedIn channel); a person may ask by hand
 * without one (they may have written outside the tool).
 */
async function queueReplyCheck(ctx: ActingContext, store: Store, contact: ContactRow): Promise<TaskView> {
  const org = ctx.org.id;
  await requireRunning(store, org);
  await requireOpenCompany(store, org, contact.company_id);
  if (contact.do_not_contact) throw conflict(LINKEDIN_DO_NOT_CONTACT_MESSAGE);
  if (contact.thread_closed_at !== null) throw conflict(LINKEDIN_THREAD_CLOSED_MESSAGE);
  if ((await store.listTasksOfContact(org, contact.id, ["QUEUED", "CLAIMED"])).some((t) => t.kind === "CHECK_REPLY")) throw conflict(LINKEDIN_ALREADY_QUEUED_MESSAGE);
  if (isAutopilot(ctx) && !(await store.listCompanyOutreach(org, contact.company_id)).some((o) => o.channel === "linkedin")) throw conflict(LINKEDIN_NOTHING_DELIVERED_MESSAGE);
  const at = linkedinNow();
  const saved = await store.insertTask(org, {
    id: randomUUID(),
    kind: "CHECK_REPLY",
    state: "QUEUED",
    company_id: contact.company_id,
    contact_id: contact.id,
    draft_id: null,
    draft_version: null,
    text_hash: null,
    follow_up_days: null,
    queued_by: uid(ctx),
    queued_at: at.toISOString(),
    run_after: null,
  });
  if (!saved.ok) throw conflict(saved.reason === "duplicate" ? LINKEDIN_ALREADY_QUEUED_MESSAGE : LINKEDIN_CHANGED_MESSAGE);
  await auditLinkedin(store, org, uid(ctx), "LINKEDIN_TASK_QUEUED", { type: "linkedin_task", id: saved.row.id }, { kind: "CHECK_REPLY", state: "QUEUED", company_id: contact.company_id, contact_id: contact.id });
  return (await viewsOf(store, org, [saved.row]))[0];
}

/**
 * POST /api/linkedin/tasks (Reviewer or Admin): queues a connection request, an approved message, a people search or a conversation read. 201 with the task. The system (Autopilot) queues the same
 * kinds while its own switches allow it: a request or a message always (while Autopilot is on and not paused), a people search only when "find contacts" is on, a conversation read only when
 * "read replies" is on.
 */
export async function queueTask(ctx: ActingContext, input: QueueTaskInput): Promise<TaskView> {
  const { store } = await getDeps();
  if (isAutopilot(ctx)) {
    // the system queues only while its own switch is on and not paused, read now (a pause a moment ago stops the next task)
    const settings = await store.getAutopilotSettings(ctx.org.id);
    if (!settings || !settings.enabled || settings.paused) throw conflict(AUTOPILOT_QUEUE_REFUSED_MESSAGE);
    if (input.kind === "FIND_CONTACTS" && !settings.find_contacts) throw conflict(LINKEDIN_FIND_SWITCH_OFF_MESSAGE);
    if (input.kind === "CHECK_REPLY" && !settings.read_replies) throw conflict(LINKEDIN_READ_SWITCH_OFF_MESSAGE);
  }
  const at = linkedinNow();
  if (input.kind === "FIND_CONTACTS") return queueFind(ctx, store, input.company_id, at);
  const contact = await findContact(ctx, store, input.contact_id);
  if (input.kind === "CHECK_REPLY") return queueReplyCheck(ctx, store, contact);
  if (contact.do_not_contact) throw conflict(LINKEDIN_DO_NOT_CONTACT_MESSAGE); // nothing is queued for a person who asked to be left alone
  if (input.kind === "CONNECT") {
    if (isAutopilot(ctx) && !(await hasQualifiedOutreach(store, ctx.org.id, contact, at))) {
      throw conflict(OUTREACH_UNQUALIFIED_MESSAGE);
    }
    return queueConnect(ctx, store, contact, at);
  }
  const draft = await findDraft(ctx, store, input.draft_id);
  if (isAutopilot(ctx) && (draft.approved_via !== "autopilot" || draft.requested_by !== null)) throw conflict(LINKEDIN_NOT_APPROVED_MESSAGE); // the system queues only what it released itself
  if (isAutopilot(ctx) && draft.sequence !== 3 && !(await hasQualifiedOutreach(store, ctx.org.id, contact, at))) {
    throw conflict(OUTREACH_UNQUALIFIED_MESSAGE);
  }
  if (isAutopilot(ctx) && draft.sequence !== 3 && !(await hasHighReaderScore(store, ctx.org.id, draft.id, draft.version))) {
    throw conflict("Autopilot requires a High reader score for this draft version.");
  }
  return queueMessage(ctx, store, contact, draft, (input.follow_up_days ?? null) as FollowUpDays | null, at);
}

/** GET /api/linkedin/tasks?state= (Reviewer or Admin): active (oldest first), finished or all (newest first), at most LINKEDIN_TASK_LIST_MAX, with the full total. */
export async function listTasks(ctx: ActingContext, query: TaskQuery): Promise<TaskList> {
  const { store } = await getDeps();
  const { rows, total } = await store.listTasks(ctx.org.id, query.state, LINKEDIN_TASK_LIST_MAX);
  return { items: await viewsOf(store, ctx.org.id, rows), total };
}

/** POST /api/linkedin/tasks/[id]/cancel (Reviewer or Admin): cancels a task that no device holds yet. A task that is claimed or finished is 409. */
export async function cancelTask(ctx: ActingContext, id: string): Promise<TaskView> {
  const { store } = await getDeps();
  const org = ctx.org.id;
  if (!UUID.test(id)) throw notFound();
  const task = await store.getTask(org, id);
  if (!task) {
    if (await store.existsInOtherOrg("linkedin_task", id, org)) {
      await store.audit({ orgId: org, actor: uid(ctx), action: "CROSS_ORG_ACCESS_DENIED", targetType: "linkedin_task", targetId: id });
    }
    throw notFound();
  }
  if (task.state !== "QUEUED" && task.state !== "WAITING_FOR_CONNECTION") throw conflict(LINKEDIN_TASK_FINAL_MESSAGE);
  if (!(await cancelOpenTask(store, org, task, "CANCELLED_BY_PERSON", linkedinNow(), uid(ctx)))) throw conflict(LINKEDIN_TASK_FINAL_MESSAGE); // a device claimed it a moment ago
  const after = await store.getTask(org, id);
  return (await viewsOf(store, org, [after ?? { ...task, state: "CANCELLED" }]))[0];
}

/** GET /api/linkedin/usage (every role): what the companion did today, this hour and this week against the limits, and the queue and contact counts. Numbers only. */
export async function getUsage(ctx: ActingContext): Promise<LinkedinUsage> {
  const { store } = await getDeps();
  const org = ctx.org.id;
  const at = linkedinNow();
  const [settings, events, tasks, contacts] = await Promise.all([
    settingsOf(store, org),
    store.listClaimEvents(org, new Date(at.getTime() - 8 * 24 * 3_600_000).toISOString()),
    store.taskCounts(org),
    store.contactCounts(org),
  ]);
  return toUsageView({ events, settings, at, tasks, contacts });
}
