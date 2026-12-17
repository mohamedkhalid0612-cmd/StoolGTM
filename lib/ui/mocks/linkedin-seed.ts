/**
 * The practice-mode sample sets of the LinkedIn companion (CR-016 phase E2): `?mock-seed=linkedin` and four variants. Each is the outreach set (mocks/outreach-seed.ts: the approvals set plus
 * sent messages) with the companion's own data on top, so the settings page, the contacts of a company page, the approval view, the queue, Home and the bell can all be seen. Add
 * `&mock-roles=reviewer` (a person who queues but does not change settings) or `&mock-roles=researcher` (reads the settings and the numbers; sees no name) for those views.
 *
 *   linkedin          on, within limits. Two computers paired (one seen minutes ago, one six days ago) and one removed. Contacts in every connection state; tasks in every state
 *                     that needs no stop: queued, waiting for acceptance, done, failed, cancelled; one old "a person is needed" that an Admin already resumed from.
 *   linkedin-off      the switch is off (the default of every organization): contacts exist, nothing can be queued, no computer is paired.
 *   linkedin-paused   a person is needed: the companion is paused and the queue holds one stopped task for each of the eight reasons, newest first.
 *   linkedin-killed   the kill switch is on: queued and waiting tasks were cancelled by it.
 *   linkedin-empty    on, but nothing yet: no computer, no contact, no task ("no devices").
 *   linkedin-people   (CR-018 F2 to F4) the `linkedin` set plus what the people search and the reply reading leave behind: contacts "Found by the companion" (Dunmore Cold Storage, Brightfield
 *                     Packaging), a contact who asked not to be contacted ("Do not contact", Pennine Haulage), companies with no contact yet (Oakmere Foods: the "Find people" button), tasks of
 *                     the new kinds with no contact (a people search queued and finished), reading tasks in every result (found messages, nothing new, no conversation), and usage numbers for both.
 *                     The Autopilot sets with the people switches on (`autopilot-people`, `autopilot-reading`) are built on this one.
 *
 * Companies and what to open (all in the `linkedin` set):
 *   Brightfield Packaging   an APPROVED draft: "Send with the LinkedIn companion" is on. Maya is connected (the message goes at once), Daniel is not (the button explains).
 *   Marlow Dairy            an APPROVED draft already queued: it waits for Tom to accept (shown with its queue state).
 *   Northwind Logistics     Priya's request is pending; Sam's request is queued for the companion.
 *   Dunmore Cold Storage    one request not accepted in time, one the companion could not tell.
 *   Pennine Haulage         the first message was delivered by the companion (a done task, linked to its sent record).
 *   Kestrel Freight         the old stop ("login needed", resumed).
 *   Greenfield Logistics    on hold: nothing can be queued (the contact is shown, the buttons say why not).
 * Names are made up for the practice set. The sample links take their host from the contract's own pattern (see `sampleProfileUrl`).
 */
import type { ContactView, DeviceView, NeedsPersonCode, TaskView } from "@/lib/contracts/linkedin";
import type { CompanyDetail } from "@/lib/contracts/company";
import { ago, byDomain, makeDraft, MS, uuid } from "./drafts";
import { emptyLinkedin, sampleProfileUrl } from "./linkedin";
import { seedOutreach } from "./outreach-seed";
import type { MockDb, MockLinkedin } from "./state";

const id = (kind: "c" | "t" | "d", n: number) => `00000000-0000-4000-b${kind === "c" ? "000" : kind === "t" ? "100" : "200"}-${String(n).padStart(12, "0")}`;

const ALL_CODES: readonly NeedsPersonCode[] = [
  "DELIVERY_UNKNOWN",
  "LOGIN_NEEDED",
  "CHALLENGE_SHOWN",
  "RESTRICTION_NOTICE",
  "RATE_LIMIT_MESSAGE",
  "PAGE_NOT_AS_EXPECTED",
  "MESSAGE_BOX_NOT_FOUND",
  "CONTACT_NOT_FOUND",
];

interface PeopleHelpers {
  task: (n: number, kind: TaskView["kind"], c: ContactView, over?: Partial<TaskView>) => TaskView;
  done: (daysAgo: number, over?: Partial<TaskView>) => Partial<TaskView>;
  ben: ContactView;
  elena: ContactView;
}

/**
 * CR-018 F2 to F4: the contacts and tasks the people search and the reply reading leave behind (the `linkedin-people` set). A search result is saved with no person who added it
 * (`added_by` null, `source` companion_search); a person who asked to be left alone is `do_not_contact`. A task for a company search has no contact.
 */
function addPeople(db: MockDb, state: MockLinkedin, tasks: TaskView[], h: PeopleHelpers): void {
  const co = (part: string): CompanyDetail => byDomain(db, part);
  const dunmore = co("dunmore");
  const bright = co("brightfield-packaging");
  const pennine = co("pennine-haulage");
  const oakmere = co("oakmere");
  const guess = co("guess");
  const found = (n: number, c: CompanyDetail, name: string, slug: string, over: Partial<ContactView> = {}): ContactView => ({
    id: id("c", n),
    company_id: c.id,
    name,
    profile_url: sampleProfileUrl(slug),
    connection_state: "NOT_CONNECTED",
    connection_changed_at: null,
    connection_checked_at: null,
    last_request_at: null,
    added_by: null,
    source: "companion_search",
    created_at: ago(2 * MS.day),
    ...over,
  });
  const rosa = found(12, dunmore, "Rosa Lindqvist", "rosa-lindqvist-3b7");
  const jonas = found(13, bright, "Jonas Pike", "jonas-pike-5c9", { created_at: ago(1 * MS.day) });
  const marcus: ContactView = {
    id: id("c", 14),
    company_id: pennine.id,
    name: "Marcus Webb",
    profile_url: sampleProfileUrl("marcus-webb-8d1"),
    connection_state: "CONNECTED",
    connection_changed_at: ago(30 * MS.day),
    connection_checked_at: ago(30 * MS.day),
    last_request_at: ago(36 * MS.day),
    added_by: db.user.id,
    source: "person",
    do_not_contact: true,
    created_at: ago(36 * MS.day),
  };
  const anika = found(15, co("riverside-couriers"), "Anika Rao", "anika-rao-4e2", { connection_state: "CONNECTED", connection_changed_at: ago(12 * MS.day), connection_checked_at: ago(12 * MS.day), last_request_at: ago(15 * MS.day) });
  state.contacts.push(rosa, jonas, marcus, anika);

  // The system read two replies: Atlas Distribution's reply and Riverside Couriers' confirmed meeting were recorded by Autopilot, not by a person ("Recorded by Autopilot" on the Outreach page).
  for (const row of db.outreach ?? []) {
    if (row.company_id === co("riverside-couriers").id && row.outcome === "MEETING") row.outcome_source = "autopilot";
    if (row.company_id === co("atlas-distribution").id && row.outcome === "REPLIED") row.outcome_source = "autopilot";
  }

  // A company search has no contact: the card says "Look for people at <company>". queued_by null means Autopilot queued it.
  const search = (n: number, c: CompanyDetail, over: Partial<TaskView>): TaskView => ({
    ...h.task(n, "FIND_CONTACTS", h.ben, over),
    company_id: c.id,
    company_name: c.name,
    contact_id: null,
    contact_name: null,
    queued_by: null,
  });
  tasks.push(search(30, oakmere, { state: "QUEUED", queued_at: ago(15 * MS.min) }));
  tasks.push(search(31, dunmore, { state: "COMPLETED", result_code: "FOUND", ...h.done(2) }));
  tasks.push(search(32, guess, { state: "COMPLETED", result_code: "NONE_FOUND", queued_by: db.user.id, ...h.done(1) }));
  tasks.push(search(33, bright, { state: "COMPLETED", result_code: "FOUND", ...h.done(1.2) }));

  // Reading a conversation: the contact is named; the result code says what was found. A queued_by of null is Autopilot.
  tasks.push({ ...h.task(34, "CHECK_REPLY", h.elena, { state: "QUEUED", queued_at: ago(8 * MS.min) }), queued_by: null });
  tasks.push({ ...h.task(35, "CHECK_REPLY", h.elena, { state: "COMPLETED", result_code: "NEW_MESSAGES", ...h.done(0.3) }), queued_by: null });
  tasks.push({ ...h.task(36, "CHECK_REPLY", h.elena, { state: "COMPLETED", result_code: "NO_NEW_MESSAGES", ...h.done(1.3) }), queued_by: null });
  tasks.push({ ...h.task(37, "CHECK_REPLY", h.ben, { state: "COMPLETED", result_code: "NO_THREAD", ...h.done(2.5) }), queued_by: db.user.id });
}

export function seedLinkedin(db: MockDb, seed: string): void {
  if (db.linkedin && db.linkedin.contacts.length + db.linkedin.devices.length > 0) return; // React strict mode can run the mock setup twice
  seedOutreach(db);
  const variant = seed === "linkedin" ? "on" : seed.replace(/^linkedin-?/, "") || "on";
  const state: MockLinkedin = emptyLinkedin();
  db.linkedin = state;
  state.settings = { ...state.settings, enabled: variant !== "off", timezone: "Europe/London" };
  if (variant === "empty") return;

  const company = (part: string): CompanyDetail => byDomain(db, part);
  const bright = company("brightfield-packaging");
  const marlow = company("marlow");
  const northwind = company("northwind");
  const dunmore = company("dunmore");
  const pennine = company("pennine-haulage");
  const kestrel = company("kestrel");
  const castle = company("castle-storage");
  const greenfield = company("greenfield-logistics");

  // Marlow Dairy gets an approved draft of its own, so there is one that waits for an acceptance.
  const marlowDraft = makeDraft(marlow, { id: uuid(50), version: 1, state: "APPROVED", created_at: ago(5 * MS.hour), approved_at: ago(1 * MS.hour) });
  db.drafts.push(marlowDraft);
  const draftOf = (c: CompanyDetail) => db.drafts.filter((d) => d.company_id === c.id).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];

  const contact = (n: number, c: CompanyDetail, name: string, slug: string, over: Partial<ContactView> = {}): ContactView => ({
    id: id("c", n),
    company_id: c.id,
    name,
    profile_url: sampleProfileUrl(slug),
    connection_state: "NOT_CONNECTED",
    connection_changed_at: null,
    connection_checked_at: null,
    last_request_at: null,
    added_by: db.user.id,
    created_at: ago((30 - n) * MS.day),
    ...over,
  });
  const maya = contact(1, bright, "Maya Okafor", "maya-okafor-7a1", { connection_state: "CONNECTED", connection_changed_at: ago(2 * MS.day), connection_checked_at: ago(2 * MS.day), last_request_at: ago(9 * MS.day) });
  const daniel = contact(2, bright, "Daniel Rees", "daniel-rees-4c2");
  const priya = contact(3, northwind, "Priya Nair", "priya-nair-91b", { connection_state: "REQUEST_PENDING", connection_changed_at: ago(3 * MS.day), connection_checked_at: ago(1 * MS.day), last_request_at: ago(3 * MS.day) });
  const sam = contact(4, northwind, "Sam Whitfield", "sam-whitfield-3d8", { connection_state: "REQUEST_QUEUED", connection_changed_at: ago(20 * MS.min) });
  const tom = contact(5, marlow, "Tom Hargreaves", "tom-hargreaves-5e0", { connection_state: "REQUEST_PENDING", connection_changed_at: ago(5 * MS.day), connection_checked_at: ago(1 * MS.day), last_request_at: ago(5 * MS.day) });
  const elena = contact(6, pennine, "Elena Cruz", "elena-cruz-2f6", { connection_state: "CONNECTED", connection_changed_at: ago(40 * MS.day), connection_checked_at: ago(40 * MS.day), last_request_at: ago(46 * MS.day) });
  const hugh = contact(7, dunmore, "Hugh Maddox", "hugh-maddox-8b4", { connection_state: "NOT_ACCEPTED", connection_changed_at: ago(9 * MS.day), connection_checked_at: ago(9 * MS.day), last_request_at: ago(30 * MS.day) });
  const isla = contact(8, dunmore, "Isla Brandt", "isla-brandt-6a9", { connection_state: "UNKNOWN", connection_changed_at: ago(1 * MS.day), connection_checked_at: ago(1 * MS.day), last_request_at: ago(10 * MS.day) });
  const olu = contact(9, kestrel, "Olu Adeyemi", "olu-adeyemi-1d3", { connection_state: "CONNECTED", connection_changed_at: ago(35 * MS.day), connection_checked_at: ago(35 * MS.day), last_request_at: ago(41 * MS.day) });
  const ben = contact(10, castle, "Ben Sorensen", "ben-sorensen-0c7");
  const nadia = contact(11, greenfield, "Nadia Koch", "nadia-koch-7e5");
  state.contacts = [maya, daniel, priya, sam, tom, elena, hugh, isla, olu, ben, nadia];

  if (variant === "off") return;

  const devices: DeviceView[] = [
    { id: id("d", 1), label: "Work laptop", paired_by: db.user.id, created_at: ago(20 * MS.day), last_seen_at: ago(3 * MS.min), revoked_at: null },
    { id: id("d", 2), label: "Home desktop", paired_by: "u_2", created_at: ago(12 * MS.day), last_seen_at: ago(6 * MS.day), revoked_at: null },
    { id: id("d", 3), label: "Old laptop", paired_by: db.user.id, created_at: ago(40 * MS.day), last_seen_at: ago(30 * MS.day), revoked_at: ago(25 * MS.day) },
  ];
  state.devices = devices;

  const task = (n: number, kind: TaskView["kind"], c: ContactView, over: Partial<TaskView> = {}): TaskView => {
    const co = db.companies.find((x) => x.id === c.company_id)!;
    return {
      id: id("t", n),
      kind,
      state: "QUEUED",
      company_id: co.id,
      company_name: co.name,
      contact_id: c.id,
      contact_name: c.name,
      draft_id: null,
      draft_version: null,
      queued_by: db.user.id,
      queued_at: ago(1 * MS.hour),
      run_after: null,
      claimed_at: null,
      finished_at: null,
      attempts: 0,
      result_code: null,
      needs_person_code: null,
      outreach_id: null,
      ...over,
    };
  };
  const done = (daysAgo: number, over: Partial<TaskView> = {}): Partial<TaskView> => ({ queued_at: ago(daysAgo * MS.day + 2 * MS.hour), claimed_at: ago(daysAgo * MS.day + MS.hour), finished_at: ago(daysAgo * MS.day), attempts: 1, ...over });

  const tasks: TaskView[] = [];
  if (variant === "paused") {
    // One stopped task for each reason, the newest first; the connection requests and messages are spread over the contacts.
    const targets: [ContactView, TaskView["kind"]][] = [
      [olu, "MESSAGE"],
      [maya, "MESSAGE"],
      [sam, "CONNECT"],
      [daniel, "CONNECT"],
      [priya, "CHECK_CONNECTION"],
      [maya, "MESSAGE"],
      [tom, "MESSAGE"],
      [ben, "CONNECT"],
    ];
    ALL_CODES.forEach((code, i) => {
      const [c, kind] = targets[i];
      const d = kind === "MESSAGE" ? draftOf(db.companies.find((x) => x.id === c.company_id)!) : null;
      tasks.push(task(20 + i, kind, c, { state: "NEEDS_PERSON", needs_person_code: code, draft_id: d?.id ?? null, draft_version: d?.version ?? null, ...done(0.05 + i * 0.4) }));
    });
    state.paused = true;
    state.pause_reason = "NEEDS_PERSON";
    state.paused_at = ago(2 * MS.hour);
  } else {
    tasks.push(task(1, "CONNECT", sam, { state: "QUEUED", queued_at: ago(20 * MS.min) }));
    tasks.push(task(4, "MESSAGE", tom, { state: "WAITING_FOR_CONNECTION", draft_id: marlowDraft.id, draft_version: 1, queued_at: ago(50 * MS.min), run_after: null }));
    tasks.push(task(2, "CONNECT", priya, { state: "COMPLETED", result_code: "REQUESTED", ...done(3) }));
    tasks.push(task(3, "CHECK_CONNECTION", priya, { state: "COMPLETED", result_code: "STILL_PENDING", ...done(1) }));
    const pennineFirst = (db.outreach ?? []).find((r) => r.company_id === pennine.id && r.channel === "linkedin");
    tasks.push(task(5, "MESSAGE", elena, { state: "COMPLETED", result_code: "DELIVERED", draft_id: pennineFirst?.draft_id ?? draftOf(pennine).id, draft_version: 1, outreach_id: pennineFirst?.id ?? null, queued_by: "u_2", ...done(13) }));
    tasks.push(task(6, "CONNECT", hugh, { state: "COMPLETED", result_code: "REQUESTED", ...done(30) }));
    tasks.push(task(7, "CONNECT", isla, { state: "COMPLETED", result_code: "REQUESTED", ...done(10) }));
    tasks.push(task(8, "CHECK_CONNECTION", isla, { state: "COMPLETED", result_code: "UNKNOWN", ...done(1) }));
    tasks.push(task(9, "CONNECT", ben, { state: "FAILED", result_code: "TIMEOUT", ...done(2) }));
    tasks.push(task(10, "CONNECT", nadia, { state: "CANCELLED", result_code: "COMPANY_BLOCKED", finished_at: ago(5 * MS.day), queued_at: ago(5 * MS.day + MS.hour) }));
    tasks.push(task(11, "CONNECT", daniel, { state: "CANCELLED", result_code: "CANCELLED_BY_PERSON", finished_at: ago(6 * MS.day), queued_at: ago(6 * MS.day + MS.hour) }));
    const kestrelDraft = draftOf(kestrel);
    tasks.push(task(12, "MESSAGE", olu, { state: "NEEDS_PERSON", needs_person_code: "LOGIN_NEEDED", draft_id: kestrelDraft.id, draft_version: kestrelDraft.version, ...done(8) }));
    if (variant === "killed") {
      state.kill_switch = true;
      for (const t of tasks) {
        if (t.state === "QUEUED" || t.state === "WAITING_FOR_CONNECTION") {
          t.state = "CANCELLED";
          t.result_code = "KILL_SWITCH";
          t.finished_at = ago(30 * MS.min);
        }
      }
      sam.connection_state = "NOT_CONNECTED";
    }
  }
  if (variant === "people") addPeople(db, state, tasks, { task, done, ben, elena });
  state.tasks = tasks;
  state.usage = {
    day: { connect: 3, message: 4, check: 6, ...(variant === "people" ? { search: 5, reply_check: 12 } : {}) },
    hour: { connect: 1, message: 1, ...(variant === "people" ? { search: 1 } : {}) },
    week: { connect: 9 },
  };
  state.next_allowed_in_minutes = variant === "paused" || variant === "killed" ? null : 12;
  state.updated_at = ago(2 * MS.day);
}
