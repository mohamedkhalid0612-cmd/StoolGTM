/**
 * Mock LinkedIn companion routes (CR-016 phase E2), following lib/contracts/linkedin.ts and project-docs/cr016-kickoff.md ("Phase E1 design"):
 *   GET  /api/linkedin/settings                  PUT  /api/linkedin/settings         POST /api/linkedin/control
 *   POST /api/linkedin/devices/pairing           GET  /api/linkedin/devices          DELETE /api/linkedin/devices/:id
 *   GET  /api/companies/:id/contacts             POST /api/companies/:id/contacts
 *   PATCH /api/linkedin/contacts/:id             DELETE /api/linkedin/contacts/:id   PUT /api/linkedin/contacts/:id/connection
 *   POST /api/linkedin/tasks                     GET  /api/linkedin/tasks?state=     POST /api/linkedin/tasks/:id/cancel
 *   GET  /api/linkedin/usage
 * and the two pieces the other mocks carry: `DashboardSummary.linkedin` (see `linkedinNumbers`, used by mocks/dashboard.ts) and the bell events (mocks/notifications.ts reads
 * `db.linkedin`).
 *
 * The real rules live in lib/server (WS-BE). This mock imitates their SHAPE so every screen can be seen without the server: Admin writes settings, the control calls, the pairing
 * code and the computers; Reviewer and Admin write contacts and the queue (a Researcher gets 403 on both: a name is personal data); every role reads the settings and the usage numbers.
 * A task is queued only when the feature is on, the kill switch is off and the companion is not paused (in that order), the company is not blocked and the draft is approved. A message
 * for a contact who has not accepted yet waits. Only a queued or waiting task can be cancelled. The pairing code is in the answer that creates it and nowhere else.
 * The mock never runs a companion, never sends anything and never talks to LinkedIn: tasks only change when a person acts here (or in the sample set).
 *
 * CR-018 F2 and F3: POST /api/linkedin/tasks also takes FIND_CONTACTS (a company, no contact) and CHECK_REPLY (a contact); a task of the first kind has a null contact. A person's request is not
 * held back by Autopilot's own rules (country, 7 days, "nothing delivered yet"); a contact marked do-not-contact gets a refusal for every kind.
 *
 * Sample sets: `?mock-seed=linkedin`, `linkedin-off`, `linkedin-paused`, `linkedin-killed`, `linkedin-empty`, and `linkedin-people` (CR-018: found and do-not-contact contacts, the new task kinds; see mocks/linkedin-seed.ts).
 */
import { http, HttpResponse } from "msw";
import { z } from "zod";
import {
  ContactInput,
  ContactPatch,
  LINKEDIN_ALREADY_QUEUED_MESSAGE,
  LINKEDIN_COMPANY_BLOCKED_MESSAGE,
  LINKEDIN_CONNECTION_BUSY_MESSAGE,
  LINKEDIN_DISABLED_MESSAGE,
  LINKEDIN_KILLED_MESSAGE,
  LINKEDIN_PAUSED_MESSAGE,
  LINKEDIN_REREQUEST_BLOCKED_MESSAGE,
  LINKEDIN_CONNECT_NOT_NEEDED_MESSAGE,
  LINKEDIN_CONTACTS_PER_COMPANY_MAX,
  LINKEDIN_CONTACT_EXISTS_MESSAGE,
  LINKEDIN_CONTACT_LIMIT_MESSAGE,
  LINKEDIN_LIMIT_CEILINGS,
  LINKEDIN_MIN_GAP_FLOOR,
  LINKEDIN_NOT_APPROVED_MESSAGE,
  LINKEDIN_NOT_CONNECTED_MESSAGE,
  LINKEDIN_PAIRING_TTL_MINUTES,
  LINKEDIN_PROFILE_URL_RE,
  LINKEDIN_SETTINGS_DEFAULTS,
  LINKEDIN_TASK_FINAL_MESSAGE,
  LINKEDIN_TASK_LIST_MAX,
  LinkedinControlInput,
  LinkedinSettingsInput,
  QueueTaskInput,
  SetConnectionInput,
  TaskQuery,
  connectionMoveAllowed,
  type ContactView,
  type DeviceView,
  type LinkedinHomeNumbers,
  type LinkedinSettingsView,
  type LinkedinUsage,
  type TaskView,
} from "@/lib/contracts/linkedin";
import {
  LINKEDIN_CONTACT_COMPANY_MESSAGE,
  LINKEDIN_CONTACT_WORKING_MESSAGE,
  LINKEDIN_DO_NOT_CONTACT_MESSAGE,
} from "@/lib/domain/linkedin-codes";
import type { ApiErrorCode } from "@/lib/contracts/org";
import { FINAL_BLOCKING_STATUSES, type Role } from "@/lib/contracts/status";
import { localToday, viewerTimeZone } from "../date-range";
import { saveMockDb, type MockDb, type MockLinkedin } from "./state";

function fail(status: number, code: ApiErrorCode, message: string, fields?: Record<string, string>) {
  return HttpResponse.json({ error: { code, message, ...(fields ? { fields } : {}) } }, { status });
}

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const iso = (ms: number) => new Date(ms).toISOString();
const newId = () => globalThis.crypto.randomUUID();

/** The 90 days of the "no second request" rule (K4), in milliseconds. */
const REREQUEST_MS = 90 * DAY;

/**
 * A stored profile link looks like the contract's own pattern: its host and path come from `LINKEDIN_PROFILE_URL_RE`, so sample data never names the host in this file (social hosts are
 * named only in the reviewed modules, rule S14). The sample set and the tests use this; a person's pasted link goes through the contract's own normaliser instead.
 */
const PROFILE_PREFIX = LINKEDIN_PROFILE_URL_RE.source.replace(/^\^/, "").replace(/\\/g, "").split("[")[0];
export const sampleProfileUrl = (slug: string): string => `${PROFILE_PREFIX}${slug}`;

// ---------------------------------------------------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------------------------------------------------

export const emptyLinkedin = (): MockLinkedin => ({
  settings: { ...LINKEDIN_SETTINGS_DEFAULTS, limits: { ...LINKEDIN_SETTINGS_DEFAULTS.limits } },
  paused: false,
  pause_reason: null,
  paused_at: null,
  kill_switch: false,
  updated_at: null,
  devices: [],
  contacts: [],
  tasks: [],
  usage: { day: { connect: 0, message: 0, check: 0, search: 0, reply_check: 0 }, hour: { connect: 0, message: 0, search: 0 }, week: { connect: 0 } },
  next_allowed_in_minutes: null,
});

/** The LinkedIn state of the mock organization (stored state written before phase E2 has none: the feature is off). */
export const linkedinState = (db: MockDb): MockLinkedin => (db.linkedin ??= emptyLinkedin());

// ---------------------------------------------------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------------------------------------------------

export function settingsView(db: MockDb): LinkedinSettingsView {
  const s = linkedinState(db);
  return {
    ...s.settings,
    paused: s.paused,
    pause_reason: s.pause_reason,
    paused_at: s.paused_at,
    kill_switch: s.kill_switch,
    ceilings: { ...LINKEDIN_LIMIT_CEILINGS, min_gap_floor: LINKEDIN_MIN_GAP_FLOOR },
    devices: s.devices.filter((d) => d.revoked_at === null).length,
    updated_at: s.updated_at,
  };
}

export function usageView(db: MockDb, now: number = Date.now()): LinkedinUsage {
  const s = linkedinState(db);
  const count = (state: TaskView["state"][]) => s.tasks.filter((t) => state.includes(t.state)).length;
  return {
    // CR-018 F2/F3: the numbers of people searches and reply reads (stored state written before F2 has none: zero).
    day: { ...s.usage.day, search: s.usage.day.search ?? 0, reply_check: s.usage.day.reply_check ?? 0 },
    hour: { ...s.usage.hour, search: s.usage.hour.search ?? 0 },
    week: { ...s.usage.week },
    limits: { ...s.settings.limits },
    next_allowed_at: s.next_allowed_in_minutes === null ? null : iso(now + s.next_allowed_in_minutes * MIN),
    tasks: { queued: count(["QUEUED"]), waiting: count(["WAITING_FOR_CONNECTION"]), claimed: count(["CLAIMED"]), needs_person: count(["NEEDS_PERSON"]) },
    contacts: {
      total: s.contacts.length,
      connected: s.contacts.filter((c) => c.connection_state === "CONNECTED").length,
      pending: s.contacts.filter((c) => c.connection_state === "REQUEST_PENDING" || c.connection_state === "REQUEST_QUEUED").length,
    },
  };
}

/**
 * The numbers of Home (`DashboardSummary.linkedin`): companies counted once however many contacts they have. A company that never saved settings has the feature off and zeros, which
 * Home draws as an "Off" card.
 */
export function linkedinNumbers(db: MockDb, now: Date = new Date()): LinkedinHomeNumbers {
  const s = linkedinState(db);
  const today = localToday(viewerTimeZone(), now);
  const companies = (pick: (c: ContactView) => boolean) => new Set(s.contacts.filter(pick).map((c) => c.company_id)).size;
  return {
    enabled: s.settings.enabled,
    paused: s.paused,
    kill_switch: s.kill_switch,
    requested_companies: companies((c) => c.last_request_at !== null),
    connected_companies: companies((c) => c.connection_state === "CONNECTED"),
    waiting_tasks: s.tasks.filter((t) => t.state === "QUEUED" || t.state === "WAITING_FOR_CONNECTION").length,
    needs_person_tasks: s.tasks.filter((t) => t.state === "NEEDS_PERSON").length,
    delivered_today: s.tasks.filter((t) => t.kind === "MESSAGE" && t.state === "COMPLETED" && t.finished_at !== null && localToday(viewerTimeZone(), new Date(t.finished_at)) === today).length,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------------------------------------------------

type Who = "any" | "reviewer" | "admin";

export function linkedinHandlers(db: MockDb) {
  const deny = (who: Who) => {
    if (!db.signedIn) return fail(401, "UNAUTHENTICATED", "Your session has ended. Please sign in again.");
    if (!db.hasOrg) return fail(404, "ORG_NOT_FOUND", "You do not have an organization yet.");
    const allowed: Role[] = who === "any" ? ["admin", "reviewer", "researcher"] : who === "reviewer" ? ["admin", "reviewer"] : ["admin"];
    if (!db.roles.some((r) => allowed.includes(r))) return fail(403, "FORBIDDEN", "Your role does not allow this action.");
    return null;
  };
  const NOT_FOUND = () => fail(404, "NOT_FOUND", "We could not find that.");
  const invalid = (issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }>) => {
    const fields: Record<string, string> = {};
    for (const i of issues) fields[i.path.length ? i.path.join(".") : "_"] ??= i.message;
    return fail(400, "VALIDATION_FAILED", "Some fields are missing or invalid.", fields);
  };
  const companyOf = (id: string) => db.companies.find((c) => c.id === id);
  const taskView = (t: TaskView): TaskView => ({ ...t });

  /** Moves a contact and stamps the time, the way the server does for a person's correction or a task. */
  const moveContact = (c: ContactView, to: ContactView["connection_state"], at: number) => {
    c.connection_state = to;
    c.connection_changed_at = iso(at);
  };

  /** Cancels the waiting work that names a contact or everything (kill switch). A cancelled connection request puts the contact back to Not connected. */
  const cancelTask = (t: TaskView, code: string, at: number) => {
    t.state = "CANCELLED";
    t.finished_at = iso(at);
    t.result_code = code;
    t.run_after = null;
    if (t.kind === "CONNECT") {
      const c = linkedinState(db).contacts.find((x) => x.id === t.contact_id);
      if (c && c.connection_state === "REQUEST_QUEUED") moveContact(c, "NOT_CONNECTED", at);
    }
  };

  /** A task. A people search (FIND_CONTACTS) is about a company, so it has no contact: `contact` is null, `companyId` names the company. */
  const taskFor = (contact: ContactView | null, kind: TaskView["kind"], state: TaskView["state"], draft: { id: string; version: number } | null, at: number, companyId: string = contact?.company_id ?? ""): TaskView => ({
    id: newId(),
    kind,
    state,
    company_id: companyId,
    company_name: companyOf(companyId)?.name ?? "Unknown company",
    contact_id: contact?.id ?? null,
    contact_name: contact?.name ?? null,
    draft_id: draft?.id ?? null,
    draft_version: draft?.version ?? null,
    queued_by: db.user.id,
    queued_at: iso(at),
    run_after: null,
    claimed_at: null,
    finished_at: null,
    attempts: 0,
    result_code: null,
    needs_person_code: null,
    outreach_id: null,
  });

  return [
    // ---- settings and control ----
    http.get("*/api/linkedin/settings", () => deny("any") ?? HttpResponse.json(settingsView(db))),
    http.put("*/api/linkedin/settings", async ({ request }) => {
      const denied = deny("admin");
      if (denied) return denied;
      const parsed = LinkedinSettingsInput.safeParse(await request.json().catch(() => ({})));
      if (!parsed.success) return invalid(parsed.error.issues);
      const s = linkedinState(db);
      s.settings = parsed.data;
      s.updated_at = new Date().toISOString();
      saveMockDb();
      return HttpResponse.json(settingsView(db));
    }),
    http.post("*/api/linkedin/control", async ({ request }) => {
      const denied = deny("admin");
      if (denied) return denied;
      const parsed = LinkedinControlInput.safeParse(await request.json().catch(() => ({})));
      if (!parsed.success) return invalid(parsed.error.issues);
      const s = linkedinState(db);
      const at = Date.now();
      switch (parsed.data.action) {
        case "PAUSE":
          s.paused = true;
          s.pause_reason = "MANUAL";
          s.paused_at = iso(at);
          break;
        case "RESUME":
          s.paused = false;
          s.pause_reason = null;
          s.paused_at = null;
          break;
        case "KILL":
          s.kill_switch = true;
          // The kill switch cancels what is queued or waiting at once; a task the companion already holds finishes.
          for (const t of s.tasks) if (t.state === "QUEUED" || t.state === "WAITING_FOR_CONNECTION") cancelTask(t, "KILL_SWITCH", at);
          break;
        case "CLEAR_KILL":
          s.kill_switch = false;
          break;
      }
      saveMockDb();
      return HttpResponse.json(settingsView(db));
    }),

    // ---- computers and the pairing code ----
    http.post("*/api/linkedin/devices/pairing", () => {
      const denied = deny("admin");
      if (denied) return denied;
      // The code is in this answer and nowhere else: nothing here keeps it, and the list of computers never has it.
      const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
      const bytes = globalThis.crypto.getRandomValues(new Uint8Array(8));
      const code = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
      return HttpResponse.json({ code, expires_at: iso(Date.now() + LINKEDIN_PAIRING_TTL_MINUTES * MIN) }, { status: 201 });
    }),
    http.get("*/api/linkedin/devices", () => {
      const denied = deny("admin");
      if (denied) return denied;
      const devices = [...linkedinState(db).devices].sort((a, b) => b.created_at.localeCompare(a.created_at));
      return HttpResponse.json({ devices });
    }),
    http.delete("*/api/linkedin/devices/:id", ({ params }) => {
      const denied = deny("admin");
      if (denied) return denied;
      const d: DeviceView | undefined = linkedinState(db).devices.find((x) => x.id === params.id);
      if (!d) return NOT_FOUND();
      if (d.revoked_at === null) d.revoked_at = new Date().toISOString();
      saveMockDb();
      return HttpResponse.json(d);
    }),

    // ---- contacts ----
    http.get("*/api/companies/:id/contacts", ({ params }) => {
      const denied = deny("reviewer");
      if (denied) return denied;
      const id = String(params.id);
      if (!companyOf(id)) return NOT_FOUND();
      const contacts = linkedinState(db)
        .contacts.filter((c) => c.company_id === id)
        .sort((a, b) => a.created_at.localeCompare(b.created_at));
      return HttpResponse.json({ company_id: id, contacts, max: LINKEDIN_CONTACTS_PER_COMPANY_MAX });
    }),
    http.post("*/api/companies/:id/contacts", async ({ params, request }) => {
      const denied = deny("reviewer");
      if (denied) return denied;
      const id = String(params.id);
      if (!companyOf(id)) return NOT_FOUND();
      const parsed = ContactInput.safeParse(await request.json().catch(() => ({})));
      if (!parsed.success) return invalid(parsed.error.issues);
      const s = linkedinState(db);
      const mine = s.contacts.filter((c) => c.company_id === id);
      if (mine.length >= LINKEDIN_CONTACTS_PER_COMPANY_MAX) return fail(409, "CONFLICT", LINKEDIN_CONTACT_LIMIT_MESSAGE);
      if (mine.some((c) => c.profile_url === parsed.data.profile_url)) return fail(409, "CONFLICT", LINKEDIN_CONTACT_EXISTS_MESSAGE);
      const contact: ContactView = {
        id: newId(),
        company_id: id,
        name: parsed.data.name,
        profile_url: parsed.data.profile_url,
        connection_state: "NOT_CONNECTED",
        connection_changed_at: null,
        connection_checked_at: null,
        last_request_at: null,
        added_by: db.user.id,
        created_at: new Date().toISOString(),
      };
      s.contacts.push(contact);
      saveMockDb();
      return HttpResponse.json(contact, { status: 201 });
    }),
    http.patch("*/api/linkedin/contacts/:id", async ({ params, request }) => {
      const denied = deny("reviewer");
      if (denied) return denied;
      const s = linkedinState(db);
      const c = s.contacts.find((x) => x.id === params.id);
      if (!c) return NOT_FOUND();
      const parsed = ContactPatch.safeParse(await request.json().catch(() => ({})));
      if (!parsed.success) return invalid(parsed.error.issues);
      if (parsed.data.profile_url !== undefined && parsed.data.profile_url !== c.profile_url) {
        if (s.contacts.some((x) => x.company_id === c.company_id && x.id !== c.id && x.profile_url === parsed.data.profile_url)) return fail(409, "CONFLICT", LINKEDIN_CONTACT_EXISTS_MESSAGE);
        if (s.tasks.some((t) => t.contact_id === c.id && t.state === "CLAIMED")) return fail(409, "CONFLICT", LINKEDIN_CONTACT_WORKING_MESSAGE);
        // Another link is another person: the state starts again and what waited for the old one does not run.
        c.profile_url = parsed.data.profile_url;
        c.connection_state = "NOT_CONNECTED";
        c.connection_changed_at = new Date().toISOString();
        c.connection_checked_at = null;
        c.last_request_at = null;
        for (const t of s.tasks) if (t.contact_id === c.id && (t.state === "QUEUED" || t.state === "WAITING_FOR_CONNECTION")) cancelTask(t, "CONTACT_CHANGED", Date.now());
      }
      if (parsed.data.name !== undefined) c.name = parsed.data.name;
      for (const t of s.tasks) if (t.contact_id === c.id) t.contact_name = c.name;
      saveMockDb();
      return HttpResponse.json(c);
    }),
    http.delete("*/api/linkedin/contacts/:id", ({ params }) => {
      const denied = deny("reviewer");
      if (denied) return denied;
      const s = linkedinState(db);
      const i = s.contacts.findIndex((x) => x.id === params.id);
      if (i < 0) return NOT_FOUND();
      if (s.tasks.some((t) => t.contact_id === s.contacts[i].id && t.state === "CLAIMED")) return fail(409, "CONFLICT", LINKEDIN_CONTACT_WORKING_MESSAGE);
      // The contact and every task that names it go together (a name and a link are personal data).
      const id = s.contacts[i].id;
      s.contacts.splice(i, 1);
      s.tasks = s.tasks.filter((t) => t.contact_id !== id);
      saveMockDb();
      return HttpResponse.json({ removed: true });
    }),
    http.put("*/api/linkedin/contacts/:id/connection", async ({ params, request }) => {
      const denied = deny("reviewer");
      if (denied) return denied;
      const c = linkedinState(db).contacts.find((x) => x.id === params.id);
      if (!c) return NOT_FOUND();
      const parsed = SetConnectionInput.safeParse(await request.json().catch(() => ({})));
      if (!parsed.success) return invalid(parsed.error.issues);
      if (c.connection_state === "REQUEST_QUEUED") return fail(409, "CONFLICT", LINKEDIN_CONNECTION_BUSY_MESSAGE);
      if (c.connection_state !== parsed.data.state && connectionMoveAllowed(c.connection_state, parsed.data.state, "person")) {
        moveContact(c, parsed.data.state, Date.now());
        // A connection a person says exists lets a waiting message go; one they say does not exist cancels it.
        for (const t of linkedinState(db).tasks) {
          if (t.contact_id !== c.id || t.state !== "WAITING_FOR_CONNECTION") continue;
          if (parsed.data.state === "CONNECTED") t.state = "QUEUED";
          else cancelTask(t, "NOT_CONNECTED", Date.now());
        }
      }
      saveMockDb();
      return HttpResponse.json(c);
    }),

    // ---- the queue ----
    http.post("*/api/linkedin/tasks", async ({ request }) => {
      const denied = deny("reviewer");
      if (denied) return denied;
      const raw = await request.json().catch(() => ({}));
      // The practice companies have ids like "co_3", which are not UUIDs, so a people search is checked with the same shape as the contract's but a company id of any text. Everything else is the contract's own schema.
      const search = z.object({ kind: z.literal("FIND_CONTACTS"), company_id: z.string().min(1) }).strict().safeParse(raw);
      const parsed = search.success ? { success: true as const, data: search.data } : QueueTaskInput.safeParse(raw);
      if (!parsed.success) return invalid(parsed.error.issues);
      const s = linkedinState(db);
      const input: QueueTaskInput | { kind: "FIND_CONTACTS"; company_id: string } = parsed.data;
      // A people search names a company; every other kind names a contact.
      const contact = input.kind === "FIND_CONTACTS" ? undefined : s.contacts.find((c) => c.id === input.contact_id);
      if (input.kind !== "FIND_CONTACTS" && !contact) return NOT_FOUND();
      const companyId = input.kind === "FIND_CONTACTS" ? input.company_id : contact!.company_id;
      if (!companyOf(companyId)) return NOT_FOUND();
      // The three fixed sentences, in the server's order.
      if (!s.settings.enabled) return fail(409, "CONFLICT", LINKEDIN_DISABLED_MESSAGE);
      if (s.kill_switch) return fail(409, "CONFLICT", LINKEDIN_KILLED_MESSAGE);
      if (s.paused) return fail(409, "CONFLICT", LINKEDIN_PAUSED_MESSAGE);
      const company = companyOf(companyId);
      if (!company) return NOT_FOUND();
      if (company.status === "ON_HOLD" || FINAL_BLOCKING_STATUSES.includes(company.status)) return fail(409, "CONFLICT", LINKEDIN_COMPANY_BLOCKED_MESSAGE);
      const at = Date.now();

      // CR-018 F2: a people search for one company. A person may ask for any company that is not blocked (the country and the 7-day rule are for the system's own searches); it is refused when the company
      // already has the most contacts it may have, and while another search of that company is queued or running.
      if (input.kind === "FIND_CONTACTS") {
        if (s.contacts.filter((c) => c.company_id === company.id).length >= LINKEDIN_CONTACTS_PER_COMPANY_MAX) return fail(409, "CONFLICT", LINKEDIN_CONTACT_LIMIT_MESSAGE);
        if (s.tasks.some((t) => t.kind === "FIND_CONTACTS" && t.company_id === company.id && (t.state === "QUEUED" || t.state === "CLAIMED"))) return fail(409, "CONFLICT", LINKEDIN_ALREADY_QUEUED_MESSAGE);
        const task = taskFor(null, "FIND_CONTACTS", "QUEUED", null, at, company.id);
        s.tasks.push(task);
        saveMockDb();
        return HttpResponse.json(taskView(task), { status: 201 });
      }

      // CR-018 F3: read the conversation with one contact. Refused for a person who asked not to be contacted and while a read of that contact is queued or running.
      if (input.kind === "CHECK_REPLY") {
        if (contact!.do_not_contact === true) return fail(409, "CONFLICT", LINKEDIN_DO_NOT_CONTACT_MESSAGE);
        if (s.tasks.some((t) => t.kind === "CHECK_REPLY" && t.contact_id === contact!.id && (t.state === "QUEUED" || t.state === "CLAIMED"))) return fail(409, "CONFLICT", LINKEDIN_ALREADY_QUEUED_MESSAGE);
        const task = taskFor(contact!, "CHECK_REPLY", "QUEUED", null, at);
        s.tasks.push(task);
        saveMockDb();
        return HttpResponse.json(taskView(task), { status: 201 });
      }

      // Only a request or a message is left: both name a contact (checked above), and nothing is queued for a person who asked to be left alone.
      const person = contact!;
      if (person.do_not_contact === true) return fail(409, "CONFLICT", LINKEDIN_DO_NOT_CONTACT_MESSAGE);

      if (input.kind === "CONNECT") {
        if (s.tasks.some((t) => t.kind === "CONNECT" && t.contact_id === person.id && (t.state === "QUEUED" || t.state === "CLAIMED"))) return fail(409, "CONFLICT", LINKEDIN_ALREADY_QUEUED_MESSAGE);
        const state = person.connection_state;
        if (state === "REQUEST_QUEUED" || state === "REQUEST_PENDING" || state === "CONNECTED") return fail(409, "CONFLICT", LINKEDIN_CONNECT_NOT_NEEDED_MESSAGE);
        if ((state === "NOT_ACCEPTED" || state === "UNKNOWN") && person.last_request_at !== null && at - new Date(person.last_request_at).getTime() < REREQUEST_MS) {
          return fail(409, "CONFLICT", LINKEDIN_REREQUEST_BLOCKED_MESSAGE);
        }
        const task = taskFor(person, "CONNECT", "QUEUED", null, at);
        s.tasks.push(task);
        moveContact(person, "REQUEST_QUEUED", at);
        saveMockDb();
        return HttpResponse.json(taskView(task), { status: 201 });
      }

      const draft = db.drafts.find((d) => d.id === input.draft_id);
      if (!draft) return NOT_FOUND();
      if (draft.state !== "APPROVED") return fail(409, "CONFLICT", LINKEDIN_NOT_APPROVED_MESSAGE);
      if (draft.company_id !== person.company_id) return fail(409, "CONFLICT", LINKEDIN_CONTACT_COMPANY_MESSAGE);
      if (s.tasks.some((t) => t.kind === "MESSAGE" && t.draft_id === draft.id && (t.state === "QUEUED" || t.state === "WAITING_FOR_CONNECTION" || t.state === "CLAIMED" || t.state === "COMPLETED"))) {
        return fail(409, "CONFLICT", LINKEDIN_ALREADY_QUEUED_MESSAGE);
      }
      const state = person.connection_state;
      if (state !== "CONNECTED" && state !== "REQUEST_QUEUED" && state !== "REQUEST_PENDING") return fail(409, "CONFLICT", LINKEDIN_NOT_CONNECTED_MESSAGE);
      const task = taskFor(person, "MESSAGE", state === "CONNECTED" ? "QUEUED" : "WAITING_FOR_CONNECTION", { id: draft.id, version: draft.version }, at);
      s.tasks.push(task);
      saveMockDb();
      return HttpResponse.json(taskView(task), { status: 201 });
    }),
    http.get("*/api/linkedin/tasks", ({ request }) => {
      const denied = deny("reviewer");
      if (denied) return denied;
      const parsed = TaskQuery.safeParse(Object.fromEntries(new URL(request.url).searchParams));
      if (!parsed.success) return invalid(parsed.error.issues);
      const active = ["QUEUED", "WAITING_FOR_CONNECTION", "CLAIMED"];
      const all = [...linkedinState(db).tasks].sort((a, b) => b.queued_at.localeCompare(a.queued_at));
      const kept = all.filter((t) => (parsed.data.state === "all" ? true : parsed.data.state === "active" ? active.includes(t.state) : !active.includes(t.state)));
      return HttpResponse.json({ items: kept.slice(0, LINKEDIN_TASK_LIST_MAX).map(taskView), total: kept.length });
    }),
    http.post("*/api/linkedin/tasks/:id/cancel", ({ params }) => {
      const denied = deny("reviewer");
      if (denied) return denied;
      const t = linkedinState(db).tasks.find((x) => x.id === params.id);
      if (!t) return NOT_FOUND();
      if (t.state !== "QUEUED" && t.state !== "WAITING_FOR_CONNECTION") return fail(409, "CONFLICT", LINKEDIN_TASK_FINAL_MESSAGE);
      cancelTask(t, "CANCELLED_BY_PERSON", Date.now());
      saveMockDb();
      return HttpResponse.json(taskView(t));
    }),

    // ---- numbers (every role) ----
    http.get("*/api/linkedin/usage", () => deny("any") ?? HttpResponse.json(usageView(db))),
  ];
}
