/**
 * CR-016 phase E1 test kit (WS-BE): the world both API test files (lib/server/cr016-linkedin-api.test.ts, the dashboard side, and lib/server/cr016-companion-api.test.ts, the device side) stand
 * in. Offline: the fake store, the real routes called directly, no database, no network. It lives under tests/ so it counts as test code for the safety scan and the draft-state review.
 *
 * What it gives: two organizations, one Admin, Reviewer and Researcher in the first, an Admin in the second; a controllable clock for every clock the LinkedIn flow reads; seed helpers
 * that write rows straight into the fake store where a case needs a state the routes would not allow (an approved draft, a contact in a given connection state, a task that is claimed);
 * one function per route; and `Companion`, a fake companion that speaks to the real companion routes with a device token only (no session, no cookie, no organization id).
 */
import { expect } from "vitest";
import { GET as getDevices } from "@/app/api/linkedin/devices/route";
import { DELETE as deleteDevice } from "@/app/api/linkedin/devices/[id]/route";
import { POST as postPairing } from "@/app/api/linkedin/devices/pairing/route";
import { GET as getSettings, PUT as putSettings } from "@/app/api/linkedin/settings/route";
import { POST as postControl } from "@/app/api/linkedin/control/route";
import { GET as getContacts, POST as postContact } from "@/app/api/companies/[id]/contacts/route";
import { DELETE as deleteContact, PATCH as patchContact } from "@/app/api/linkedin/contacts/[id]/route";
import { PUT as putConnection } from "@/app/api/linkedin/contacts/[id]/connection/route";
import { GET as getTasks, POST as postTask } from "@/app/api/linkedin/tasks/route";
import { POST as postCancel } from "@/app/api/linkedin/tasks/[id]/cancel/route";
import { GET as getUsage } from "@/app/api/linkedin/usage/route";
import { POST as postPair } from "@/app/api/companion/pair/route";
import { POST as postHeartbeat } from "@/app/api/companion/heartbeat/route";
import { POST as postClaim } from "@/app/api/companion/claim/route";
import { POST as postResult } from "@/app/api/companion/tasks/[id]/result/route";
import { LINKEDIN_SETTINGS_DEFAULTS, type ConnectionState, type LinkedinSettingsInput, type TaskKind, type TaskState } from "@/lib/contracts";
import type { DraftRow } from "@/lib/domain/draft-facts";
import { companionText } from "@/lib/domain/draft-linkedin";
import { setDeps } from "@/lib/server/deps";
import { setDraftClock } from "@/lib/server/draft-service";
import { fakeDeps, FakeStore } from "@/lib/server/fake-store";
import { setLinkedinClock } from "@/lib/server/linkedin-clock";
import { setOutreachClock } from "@/lib/server/outreach-service";
import type { StoredContact, StoredTask } from "@/lib/server/linkedin-store";
import type { NewCompany } from "@/lib/server/store";

export const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
export const ORG_B = "bbbbbbbb-0000-4000-8000-000000000002";
export const ADMIN = "11111111-0000-4000-8000-000000000001";
export const RESEARCHER = "11111111-0000-4000-8000-000000000002";
export const REVIEWER = "11111111-0000-4000-8000-000000000003";
export const ADMIN_B = "22222222-0000-4000-8000-000000000001";
export const UNKNOWN_ID = "99999999-0000-4000-8000-000000000009";

/** Personal data the tests type in. Every audit row, log line and error is searched for these. */
export const CONTACT_NAME = "Quentin Zephyrwood";
export const CONTACT_SLUG = "quentin-zephyrwood-7731";
export const CONTACT_URL = `https://www.linkedin.com/in/${CONTACT_SLUG}`;
export const DRAFT_TEXT = "Hello, your newest clinic opened in Leeds in October and I would like to ask how hiring is going.";

/** A Tuesday, 10:00 UTC: inside the default window (08:00 to 18:00, weekdays, UTC). */
export const START = "2026-12-15T10:00:00.000Z";
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export interface World {
  store: FakeStore;
  /** The test clock (every LinkedIn clock reads it). */
  now(): Date;
  setNow(at: string | Date): void;
  advance(ms: number): void;
}

/** Fresh store, the two organizations, the members, and the clocks pinned to START. Call `resetWorld` in afterEach. */
export function newWorld(start: string = START): World {
  const store = new FakeStore();
  store.addOrg(ORG, "Org A");
  store.addOrg(ORG_B, "Org B");
  store.addMember(ORG, ADMIN, ["admin"]);
  store.addMember(ORG, RESEARCHER, ["researcher"]);
  store.addMember(ORG, REVIEWER, ["reviewer"]);
  store.addMember(ORG_B, ADMIN_B, ["admin"]);
  let t = new Date(start).getTime();
  const clock = () => new Date(t);
  setLinkedinClock(clock);
  setOutreachClock(clock);
  setDraftClock(clock);
  as(store, ADMIN);
  return {
    store,
    now: clock,
    setNow(at) {
      t = new Date(at).getTime();
    },
    advance(ms) {
      t += ms;
    },
  };
}

export function resetWorld(): void {
  setDeps(null);
  setLinkedinClock(null);
  setOutreachClock(null);
  setDraftClock(null);
}

/** Signs the next calls in as this user (or nobody). */
export function as(store: FakeStore, id: string | null): void {
  setDeps(fakeDeps(store, id ? { id, email: `${id}@example.test` } : null));
}

// ---------------------------------------------------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------------------------------------------------

export const idp = (id: string) => ({ params: Promise.resolve({ id }) });
export const request = (method: string, body?: unknown, url = "http://x/api/x", headers: Record<string, string> = {}) =>
  new Request(url, { method, body: body === undefined ? undefined : JSON.stringify(body), headers });
/** The body of an answer, whatever its status. */
export const bodyOf = async (res: Response): Promise<unknown> => res.json();
export const errorCodeOf = async (res: Response): Promise<string | undefined> => ((await res.json()) as { error?: { code?: string } }).error?.code;

export const api = {
  settings: () => getSettings(),
  saveSettings: (body: unknown) => putSettings(request("PUT", body)),
  control: (action: string) => postControl(request("POST", { action })),
  pairing: () => postPairing(),
  devices: () => getDevices(),
  revoke: (id: string) => deleteDevice(request("DELETE"), idp(id)),
  contacts: (companyId: string) => getContacts(request("GET"), idp(companyId)),
  addContact: (companyId: string, body: unknown) => postContact(request("POST", body), idp(companyId)),
  patchContact: (id: string, body: unknown) => patchContact(request("PATCH", body), idp(id)),
  removeContact: (id: string) => deleteContact(request("DELETE"), idp(id)),
  setConnection: (id: string, state: string) => putConnection(request("PUT", { state }), idp(id)),
  queue: (body: unknown) => postTask(request("POST", body)),
  tasks: (state?: string) => getTasks(request("GET", undefined, `http://x/api/linkedin/tasks${state ? `?state=${state}` : ""}`)),
  cancel: (id: string) => postCancel(request("POST"), idp(id)),
  usage: () => getUsage(),
};

// ---------------------------------------------------------------------------------------------------------------------
// Seeds
// ---------------------------------------------------------------------------------------------------------------------

export async function seedCompany(store: FakeStore, org: string, name = "Acme Clinics", status: NewCompany["status"] = "RESEARCHED"): Promise<string> {
  const id = store.id("cccccccc");
  const row: NewCompany = { id, name, domain: `c-${id.slice(-4)}.example`, companyNumber: null, country: "GB", employees: 50, sourceOfRecord: "test", collectedOn: "2026-11-01", status, holdReason: null, possibleDuplicateOf: null, notes: null, contact: null, placedBy: ADMIN };
  await store.insertCompanies(org, [row]);
  return id;
}

export function seedContact(
  store: FakeStore,
  org: string,
  companyId: string,
  o: {
    state?: ConnectionState;
    name?: string;
    slug?: string;
    changed_at?: string | null;
    last_request_at?: string | null;
    checked_at?: string | null;
    /** CR-018: a contact the companion's people search found has no `added_by` and the source 'companion_search'. */
    source?: "person" | "companion_search";
    do_not_contact?: boolean;
    thread_closed_at?: string | null;
    reply_checked_at?: string | null;
  } = {},
): StoredContact {
  const id = store.id("ec0ec0ec");
  const row: StoredContact = {
    org_id: org,
    id,
    company_id: companyId,
    name: o.name ?? CONTACT_NAME,
    profile_url: `https://www.linkedin.com/in/${o.slug ?? `person-${id.slice(-4)}`}`,
    connection_state: o.state ?? "CONNECTED",
    connection_changed_at: o.changed_at === undefined ? "2026-12-01T09:00:00.000Z" : o.changed_at,
    connection_checked_at: o.checked_at ?? null,
    last_request_at: o.last_request_at ?? null,
    added_by: o.source === "companion_search" ? null : REVIEWER,
    source: o.source ?? "person",
    do_not_contact: o.do_not_contact ?? false,
    thread_closed_at: o.thread_closed_at ?? null,
    reply_checked_at: o.reply_checked_at ?? null,
    created_at: store.linkedinClock(),
  };
  store.linkedinContacts.push(row);
  return row;
}

export function seedDraft(store: FakeStore, org: string, companyId: string, o: { state?: DraftRow["state"]; version?: number; text?: string; sequence?: 1 | 2; parent?: string | null } = {}): DraftRow & { org_id: string } {
  const row: DraftRow & { org_id: string } = {
    org_id: org,
    id: store.id("0d0d0d0d"),
    company_id: companyId,
    version: o.version ?? 1,
    sequence: o.sequence ?? 1,
    parent_draft_id: o.parent ?? null,
    subject: "Your new Leeds clinic",
    segments: [{ type: "statement", text: o.text ?? DRAFT_TEXT, fact_ids: [] }],
    validator_result: { passed: true, failures: [] },
    evidence: [],
    state: o.state ?? "APPROVED",
    requested_by: RESEARCHER,
    approved_by: REVIEWER,
    approved_at: START,
    consent_confirmed_by: null,
    consent_confirmed_at: null,
    rejection_reason: null,
    rejected_by: null,
    rejected_at: null,
    revoked_at: null,
    exported_at: null,
    created_at: store.draftNow ?? "2026-12-14T09:00:00.000Z",
  };
  store.drafts.push(row);
  return row;
}

/** A task straight in the store, for the states the routes would not make (claimed, finished, a lease that ran out). */
export function seedTask(
  store: FakeStore,
  org: string,
  o: { kind: TaskKind; state: TaskState; company_id: string; /** Null for a FIND_CONTACTS task (CR-018). */ contact_id: string | null; draft?: DraftRow | null; queued_by?: string | null; queued_at?: string; device_id?: string | null; claimed_at?: string | null; lease_expires_at?: string | null; attempts?: number; follow_up_days?: 3 | 5 | 7 | null; finished_at?: string | null; needs_person_code?: string | null; result_code?: string | null },
): StoredTask {
  const row: StoredTask = {
    org_id: org,
    id: store.id("7a5c7a5c"),
    kind: o.kind,
    state: o.state,
    company_id: o.company_id,
    contact_id: o.contact_id,
    draft_id: o.draft?.id ?? null,
    draft_version: o.draft?.version ?? null,
    text_hash: o.draft ? companionText(o.draft).hash : null,
    follow_up_days: o.follow_up_days ?? null,
    queued_by: o.queued_by === undefined ? REVIEWER : o.queued_by,
    queued_at: o.queued_at ?? START,
    run_after: null,
    device_id: o.device_id ?? null,
    claimed_at: o.claimed_at ?? null,
    lease_expires_at: o.lease_expires_at ?? null,
    finished_at: o.finished_at !== undefined ? o.finished_at : ["COMPLETED", "FAILED", "CANCELLED", "NEEDS_PERSON"].includes(o.state) ? START : null,
    attempts: o.attempts ?? 0,
    rehearsed_at: null,
    result_code: o.result_code !== undefined ? o.result_code : ["COMPLETED", "FAILED", "CANCELLED"].includes(o.state) ? "SEEDED" : null,
    needs_person_code: o.needs_person_code !== undefined ? o.needs_person_code : o.state === "NEEDS_PERSON" ? "LOGIN_NEEDED" : null,
    outreach_id: null,
  };
  store.linkedinTasks.push(row);
  return row;
}

// ---------------------------------------------------------------------------------------------------------------------
// The companion: speaks only to the companion routes, with a device token and nothing else
// ---------------------------------------------------------------------------------------------------------------------

export class Companion {
  constructor(
    readonly token: string,
    readonly deviceId: string,
  ) {}

  private headers(): Record<string, string> {
    return { authorization: `Bearer ${this.token}` };
  }

  heartbeat(): Promise<Response> {
    return postHeartbeat(request("POST", undefined, "http://x/api/companion/heartbeat", this.headers()));
  }

  /** Claims with no body at all, as the real companion does for a real claim. */
  claim(rehearse?: boolean, contactVerification = false): Promise<Response> {
    const body = contactVerification ? { rehearse, contact_verification: true } : rehearse === undefined ? undefined : { rehearse };
    return postClaim(request("POST", body, "http://x/api/companion/claim", this.headers()));
  }

  result(taskId: string, body: unknown): Promise<Response> {
    return postResult(request("POST", body, `http://x/api/companion/tasks/${taskId}/result`, this.headers()), idp(taskId));
  }

  /** Claims and returns the parsed answer (the status must be 200). */
  async claimed(rehearse?: boolean, contactVerification = false): Promise<{
    task: { task_id: string; kind: TaskKind; /** Absent for a FIND_CONTACTS task (CR-018: no contact yet). */ profile_url?: string; lease_expires_at: string; text?: string; text_hash?: string; company_name?: string; title_keywords?: string[]; max_results?: number; max_messages?: number } | null;
    reason: string | null;
    retry_after_seconds: number;
  }> {
    const res = await this.claim(rehearse, contactVerification);
    expect(res.status).toBe(200);
    return (await res.json()) as never;
  }
}

/** The companion calls that carry no device token (pairing) or a made-up one. */
export const pairWith = (code: unknown, label: unknown = "Maria's laptop") => postPair(request("POST", { code, label }, "http://x/api/companion/pair"));
export const companionWith = (token: string) => new Companion(token, "unknown");

/** An Admin (the first one unless `by` says another) creates a pairing code, the companion pairs with it and gets its token. Returns the companion. */
export async function pairDevice(store: FakeStore, label = "Maria's laptop", by: string = ADMIN): Promise<Companion> {
  as(store, by);
  const created = (await (await api.pairing()).json()) as { code: string };
  const res = await pairWith(created.code, label);
  expect(res.status).toBe(200);
  const paired = (await res.json()) as { device_id: string; token: string };
  return new Companion(paired.token, paired.device_id);
}

/** Saves settings as the Admin: the defaults, switched on, with these changes. */
export async function enableCompanion(store: FakeStore, patch: Partial<Omit<LinkedinSettingsInput, "limits">> & { limits?: Partial<LinkedinSettingsInput["limits"]> } = {}): Promise<void> {
  as(store, ADMIN);
  const { limits, ...rest } = patch;
  const body: LinkedinSettingsInput = { ...LINKEDIN_SETTINGS_DEFAULTS, limits: { ...LINKEDIN_SETTINGS_DEFAULTS.limits, ...limits }, enabled: true, ...rest };
  const res = await api.saveSettings(body);
  expect(res.status).toBe(200);
}

/** Every audit row, the whole store's logs and every written body, as one string: the personal data must not be in it. */
export const auditText = (store: FakeStore): string => JSON.stringify(store.audits);
export const auditsOf = (store: FakeStore, action: string) => store.audits.filter((a) => a.action === action);
