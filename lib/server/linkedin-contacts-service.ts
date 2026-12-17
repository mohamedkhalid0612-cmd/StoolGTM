/**
 * CR-016 phase E1: the contacts of a company (contract: GET and POST /api/companies/[id]/contacts, PATCH and DELETE /api/linkedin/contacts/[id], PUT /api/linkedin/contacts/[id]/connection).
 * The roles are decided by the routes: Reviewer or Admin for everything here (a Researcher gets 403: a contact's name is personal data). The organization id comes from the session.
 *
 * A contact is a name and a profile link that a person typed in. Nothing here reads anything from LinkedIn to get them. The name and the link are returned to Reviewer and Admin only and are
 * NEVER written to an audit row, a log line or an error: audit details hold ids, the names of the changed fields, states and counts.
 */
import { randomUUID } from "node:crypto";
import {
  LINKEDIN_CONNECTION_BUSY_MESSAGE,
  LINKEDIN_CONTACT_EXISTS_MESSAGE,
  LINKEDIN_CONTACT_LIMIT_MESSAGE,
  LINKEDIN_CONTACTS_PER_COMPANY_MAX,
  connectionMoveAllowed,
  type ContactInput,
  type ContactList,
  type ContactPatch,
  type ContactView,
  type SetConnectionInput,
} from "@/lib/contracts";
import { toContactView, type ContactRow } from "@/lib/domain/linkedin";
import { LINKEDIN_CHANGED_MESSAGE, LINKEDIN_CONTACT_WORKING_MESSAGE, LINKEDIN_DO_NOT_CONTACT_MESSAGE } from "@/lib/domain/linkedin-codes";
import { uid, type ActingContext } from "./actor";
import type { SessionContext } from "./auth";
import { getDeps } from "./deps";
import { ApiError, notFound } from "./errors";
import { auditLinkedin, cancelOpenTasksOfContact, releaseWaitingMessages, settingsOf } from "./linkedin-core";
import { linkedinNow } from "./linkedin-clock";
import { loadCompany } from "./research-service";
import type { Store } from "./store";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const conflict = (message: string): ApiError => new ApiError("CONFLICT", message);

/** The contact of this organization, or 404 (another organization's contact is 404 as well, and is audited as a cross-organization attempt). */
export async function findContact(ctx: ActingContext, store: Store, id: string): Promise<ContactRow> {
  if (!UUID.test(id)) throw notFound();
  const row = await store.getContact(ctx.org.id, id);
  if (!row) {
    if (await store.existsInOtherOrg("linkedin_contact", id, ctx.org.id)) {
      await store.audit({ orgId: ctx.org.id, actor: uid(ctx), action: "CROSS_ORG_ACCESS_DENIED", targetType: "linkedin_contact", targetId: id });
    }
    throw notFound();
  }
  return row;
}

/** GET /api/companies/[id]/contacts: the company's saved contacts, oldest first. */
export async function listCompanyContacts(ctx: SessionContext, companyId: string): Promise<ContactList> {
  const { store } = await getDeps();
  const company = await loadCompany(ctx, store, companyId);
  const rows = await store.listContacts(ctx.org.id, company.id);
  return { company_id: company.id, contacts: rows.map(toContactView), max: LINKEDIN_CONTACTS_PER_COMPANY_MAX };
}

/** POST /api/companies/[id]/contacts: saves a name and a profile link (the schema has normalised the link). At most LINKEDIN_CONTACTS_PER_COMPANY_MAX per company, no link twice. */
export async function addContact(ctx: SessionContext, companyId: string, input: ContactInput): Promise<ContactView> {
  const { store } = await getDeps();
  const company = await loadCompany(ctx, store, companyId);
  const saved = await store.insertContact(ctx.org.id, { id: randomUUID(), company_id: company.id, name: input.name, profile_url: input.profile_url, added_by: ctx.user.id });
  if (!saved.ok) throw conflict(saved.reason === "duplicate" ? LINKEDIN_CONTACT_EXISTS_MESSAGE : LINKEDIN_CONTACT_LIMIT_MESSAGE);
  await auditLinkedin(store, ctx.org.id, ctx.user.id, "LINKEDIN_CONTACT_ADDED", { type: "linkedin_contact", id: saved.row.id }, { company_id: company.id });
  return toContactView(saved.row);
}

/** Does a device hold a task of this contact right now? Then the contact cannot be changed or removed (the device is working on it). */
async function isBeingWorkedOn(store: Store, orgId: string, contactId: string): Promise<boolean> {
  return (await store.listTasksOfContact(orgId, contactId, ["CLAIMED"])).length > 0;
}

/**
 * PATCH /api/linkedin/contacts/[id]: a new name, a new link, or both. A NEW link is another person: the contact's queued and waiting tasks are cancelled FIRST, then the connection state goes back
 * to NOT_CONNECTED and the request date is forgotten. The order matters: if the reset came first, a task could be claimed in between and run against a contact that already points at another person.
 * Refused (409) while a connection request waits for the companion or a device holds a task of the contact (looked at again after the cancel). A link another contact of the company already has
 * is refused before anything is cancelled.
 */
export async function updateContact(ctx: SessionContext, id: string, patch: ContactPatch): Promise<ContactView> {
  const { store } = await getDeps();
  const org = ctx.org.id;
  const at = linkedinNow();
  const current = await findContact(ctx, store, id);
  const newLink = patch.profile_url !== undefined && patch.profile_url !== current.profile_url;
  const newName = patch.name !== undefined && patch.name !== current.name;
  if (!newLink && !newName) return toContactView(current);

  const changed: string[] = [];
  let row = current;
  let cancelled = 0;
  if (newLink) {
    if (current.do_not_contact) throw conflict(LINKEDIN_DO_NOT_CONTACT_MESSAGE); // the flag belongs to this person: a new link would hand it to someone who never asked
    if (current.connection_state === "REQUEST_QUEUED") throw conflict(LINKEDIN_CONNECTION_BUSY_MESSAGE);
    if (await isBeingWorkedOn(store, org, id)) throw conflict(LINKEDIN_CONTACT_WORKING_MESSAGE);
    if ((await store.listContacts(org, current.company_id)).some((c) => c.id !== id && c.profile_url === patch.profile_url)) throw conflict(LINKEDIN_CONTACT_EXISTS_MESSAGE);
    cancelled = await cancelOpenTasksOfContact(store, org, id, "CONTACT_CHANGED", at, ctx.user.id);
    if (await isBeingWorkedOn(store, org, id)) throw conflict(LINKEDIN_CONTACT_WORKING_MESSAGE); // a device claimed a task of the contact after the first look
    const reset = await store.resetConnection(org, id, { profile_url: patch.profile_url as string, ...(newName ? { name: patch.name } : {}) }, at.toISOString());
    if (reset === null) throw notFound();
    if ("duplicate" in reset) throw conflict(LINKEDIN_CONTACT_EXISTS_MESSAGE);
    row = reset;
    changed.push("profile_url");
    if (newName) changed.push("name");
  } else {
    const updated = await store.updateContact(org, id, { name: patch.name as string });
    if (updated === null) throw notFound();
    if ("duplicate" in updated) throw conflict(LINKEDIN_CONTACT_EXISTS_MESSAGE);
    row = updated;
    changed.push("name");
  }
  await auditLinkedin(store, org, ctx.user.id, "LINKEDIN_CONTACT_UPDATED", { type: "linkedin_contact", id }, { company_id: current.company_id, changed, connection_reset: newLink, cancelled_tasks: cancelled });
  return toContactView(row);
}

/** DELETE /api/linkedin/contacts/[id]: removes the contact and, with it, its tasks. Refused (409) while a device holds a task of the contact. */
export async function removeContact(ctx: SessionContext, id: string): Promise<{ removed: true }> {
  const { store } = await getDeps();
  const org = ctx.org.id;
  const current = await findContact(ctx, store, id);
  if (await isBeingWorkedOn(store, org, id)) throw conflict(LINKEDIN_CONTACT_WORKING_MESSAGE);
  const open = (await store.listTasksOfContact(org, id, ["QUEUED", "WAITING_FOR_CONNECTION"])).length;
  if (!(await store.deleteContact(org, id))) throw notFound();
  await auditLinkedin(store, org, ctx.user.id, "LINKEDIN_CONTACT_REMOVED", { type: "linkedin_contact", id }, { company_id: current.company_id, removed_tasks: open });
  return { removed: true };
}

/**
 * PUT /api/linkedin/contacts/[id]/connection: a person corrects the connection state to CONNECTED or NOT_CONNECTED (never while a connect task is in flight). Setting it to the state the
 * contact already has changes nothing. CONNECTED lets waiting messages run (after the wait); NOT_CONNECTED cancels the contact's unclaimed tasks.
 */
export async function setConnection(ctx: SessionContext, id: string, input: SetConnectionInput): Promise<ContactView> {
  const { store } = await getDeps();
  const org = ctx.org.id;
  const at = linkedinNow();
  const current = await findContact(ctx, store, id);
  if (current.connection_state === input.state) return toContactView(current);
  if (current.connection_state === "REQUEST_QUEUED") throw conflict(LINKEDIN_CONNECTION_BUSY_MESSAGE);
  if (!connectionMoveAllowed(current.connection_state, input.state, "person")) throw conflict(LINKEDIN_CHANGED_MESSAGE);
  const moved = await store.moveConnection(org, id, current.connection_state, input.state, { changed_at: at.toISOString() });
  if (!moved) throw conflict(LINKEDIN_CHANGED_MESSAGE); // another change got there first
  let released = 0;
  let cancelled = 0;
  if (input.state === "CONNECTED") {
    released = await releaseWaitingMessages(store, org, moved, (await settingsOf(store, org)).message_wait_days_after_accept, at);
    cancelled = await cancelOpenTasksOfContact(store, org, id, "CONTACT_CHANGED", at, ctx.user.id, ["CHECK_CONNECTION"]); // a check of a request the person says is accepted is moot
  } else {
    cancelled = await cancelOpenTasksOfContact(store, org, id, "NOT_CONNECTED", at, ctx.user.id);
  }
  await auditLinkedin(store, org, ctx.user.id, "LINKEDIN_CONNECTION_SET", { type: "linkedin_contact", id }, { company_id: current.company_id, from: current.connection_state, to: input.state, released_tasks: released, cancelled_tasks: cancelled });
  return toContactView(moved);
}
