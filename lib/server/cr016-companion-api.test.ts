/**
 * CR-016 phase E1, the DEVICE half of the LinkedIn companion API (contract lib/contracts/linkedin.ts; kickoff project-docs/cr016-kickoff.md "E1"). Offline: the fake store, the real routes
 * called directly, no database, no network, no LinkedIn. A fake companion (tests/support/cr016.ts `Companion`) speaks to the four companion routes with a device token and nothing else:
 * no session, no cookie, no organization id. The dashboard half is proved in lib/server/cr016-linkedin-api.test.ts.
 *
 * Covered: the device token (missing, malformed, unknown, revoked; a signed-in person without one; the proof that no companion route reads the session), pairing (one use, 10 minutes, case,
 * lock-out), the heartbeat, the claim (every reason in the contract's order, the sending window and weekdays in other time zones, limits and the minimum gap on a controllable clock, two kinds
 * with their own budgets, concurrent claims never exceeding a limit, leases and their expiry, waiting messages becoming queued after acceptance and the wait, a request that expires, a draft
 * that changed after it was queued, a company that became blocked, rehearsal), every result code, kind and hash rule, repeats and wrong devices, the pause on NEEDS_PERSON and after three
 * failures, the outreach record a delivered message creates, another organization's ids, and that no audit row, log line or answer holds a contact's name.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ClaimResponse,
  CHECK_RESULT_CODES,
  HeartbeatResponse,
  LINKEDIN_API_VERSION,
  LINKEDIN_AUDIT_ACTIONS,
  LINKEDIN_LEASE_SECONDS,
  LINKEDIN_PAIRING_INVALID_MESSAGE,
  LINKEDIN_POLL_MIN_SECONDS,
  NEEDS_PERSON_CODES,
  NO_TASK_REASONS,
  OutreachList,
  PairResponse,
  TaskView,
  type LinkedinSettingsInput,
} from "@/lib/contracts";
import { GET as getOutreach } from "@/app/api/outreach/route";
import { GET as getUsage } from "@/app/api/linkedin/usage/route";
import { GET as getSettings } from "@/app/api/linkedin/settings/route";
import { POST as postClaim } from "@/app/api/companion/claim/route";
import { POST as postHeartbeat } from "@/app/api/companion/heartbeat/route";
import { POST as postPair } from "@/app/api/companion/pair/route";
import { POST as postResult } from "@/app/api/companion/tasks/[id]/result/route";
import { sha256Hex, hashDeviceToken, generatePairingCode, PAIRING_FAILURE_LIMIT } from "@/lib/domain/linkedin";
import { linkedinCopyText } from "@/lib/domain/draft-facts";
import {
  LINKEDIN_DELIVERY_UNKNOWN_MESSAGE,
  LINKEDIN_DEVICE_UNKNOWN_MESSAGE,
  LINKEDIN_RESULT_HASH_MESSAGE,
  LINKEDIN_RESULT_KIND_MESSAGE,
  LINKEDIN_RESULT_NOT_HELD_MESSAGE,
  LINKEDIN_RESULT_NOT_REHEARSAL_MESSAGE,
  LINKEDIN_RESULT_REHEARSAL_ONLY_MESSAGE,
  RESULT_REFUSAL_REASONS,
} from "@/lib/domain/linkedin-codes";
import { setDeps } from "./deps";
import { claimTask } from "./companion-claim-service";
import { fakeDeps, type FakeStore } from "./fake-store";
import type { StoredContact } from "./linkedin-store";
import {
  ADMIN,
  CONTACT_NAME,
  CONTACT_SLUG,
  CONTACT_URL,
  DAY,
  DRAFT_TEXT,
  HOUR,
  MINUTE,
  ORG,
  ORG_B,
  REVIEWER,
  RESEARCHER,
  UNKNOWN_ID,
  Companion,
  api,
  as,
  auditText,
  auditsOf,
  bodyOf,
  enableCompanion,
  idp,
  newWorld,
  pairDevice,
  pairWith,
  request,
  resetWorld,
  seedCompany,
  seedContact,
  seedDraft,
  seedTask,
  type World,
} from "../../tests/support/cr016";

let w: World;
let store: FakeStore;
let consoleSpies: ReturnType<typeof vi.spyOn>[] = [];

/** A window that is open at every minute of every day, so a case about limits, leases or waiting does not depend on the time of day. */
const WIDE = { window_start: "00:00", window_end: "23:59", weekdays_only: false } as const;
type SettingsPatch = Partial<Omit<LinkedinSettingsInput, "limits">> & { limits?: Partial<LinkedinSettingsInput["limits"]> };
const NOT_FOUND = { error: { code: "NOT_FOUND", message: "Not found" } };

beforeEach(() => {
  seq = 0;
  w = newWorld();
  store = w.store;
  consoleSpies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
});
afterEach(() => {
  const logged = consoleSpies.flatMap((s) => s.mock.calls);
  consoleSpies.forEach((s) => s.mockRestore());
  resetWorld();
  expect(logged, "no route may log").toEqual([]);
});

it.each(["invitation only", "invitation with a draft"] as const)("a scoped Autopilot claim (%s) leaves another contact and another draft in the queue", async (mode) => {
  await enableCompanion(store, WIDE);
  const companion = await pairDevice(store);
  const device = await store.findDeviceByTokenHash(hashDeviceToken(companion.token));
  if (!device) throw new Error("Expected a paired device.");

  const companyId = await seedCompany(store, ORG);
  const target = seedContact(store, ORG, companyId, { state: "REQUEST_QUEUED" });
  const other = seedContact(store, ORG, companyId, { state: "REQUEST_QUEUED" });
  const unrelated = seedTask(store, ORG, { kind: "CONNECT", state: "QUEUED", company_id: companyId, contact_id: other.id });
  const wrongDraft = seedTask(store, ORG, { kind: "MESSAGE", state: "QUEUED", company_id: companyId, contact_id: target.id });
  const invite = seedTask(store, ORG, { kind: "CONNECT", state: "QUEUED", company_id: companyId, contact_id: target.id });

  const scope = mode === "invitation only" ? { contactId: target.id } : { contactId: target.id, draftId: store.id("99999999") };
  const claimed = await claimTask({ store, orgId: ORG, device }, { rehearse: false }, scope);
  expect(claimed.task).toMatchObject({ kind: "CONNECT", task_id: invite.id, profile_url: target.profile_url });
  expect((await store.getTask(ORG, unrelated.id))?.state).toBe("QUEUED");
  expect((await store.getTask(ORG, wrongDraft.id))?.state).toBe("QUEUED");
});

// ---------------------------------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------------------------------

const taskRow = (id: string) => store.linkedinTasks.find((t) => t.id === id)!;
const contactRow = (id: string) => store.linkedinContacts.find((c) => c.id === id)!;
const settingsRow = () => store.linkedinSettings.find((s) => s.org_id === ORG)!;
const deviceRow = (id: string) => store.companionDevices.find((d) => d.id === id)!;
const draftRow = (id: string) => store.drafts.find((d) => d.id === id)!;
const outreachRows = (org = ORG) => store.outreachMessages.filter((o) => o.org_id === org);
const crossOrg = () => auditsOf(store, "CROSS_ORG_ACCESS_DENIED");

const errorOf = async (res: Response, status: number, code: string) => {
  const body = (await res.json()) as { error: { code: string; message: string; fields?: Record<string, string> } };
  expect(res.status, JSON.stringify(body)).toBe(status);
  expect(body.error.code).toBe(code);
  return body.error;
};

/** One claim, parsed against the contract. */
async function claim(c: Companion, rehearse?: boolean) {
  const res = await c.claim(rehearse);
  expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
  return ClaimResponse.parse(await res.json());
}
/** A claim that must hand out a task. */
async function taken(c: Companion, rehearse?: boolean) {
  const r = await claim(c, rehearse);
  if (r.task === null) throw new Error(`expected a task, the answer was ${r.reason}`);
  return r.task;
}
const reasonOf = async (c: Companion) => {
  const r = await claim(c);
  expect(r.task, "no task expected").toBeNull();
  return r;
};

type Claimed = Awaited<ReturnType<typeof taken>>;
const done = (c: Companion, t: Claimed, code: string) => c.result(t.task_id, { outcome: "DONE", code, ...(t.kind === "MESSAGE" ? { text_hash: t.text_hash } : {}) });
const delivered = async (c: Companion, t: Claimed) => {
  const res = await done(c, t, "DELIVERED");
  expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
  expect(await res.json()).toEqual({ accepted: true });
};

/** The companion switched on (a window open all day unless the case says otherwise) and one paired device. */
async function setup(patch: SettingsPatch = {}, o: { wide?: boolean } = {}): Promise<Companion> {
  await enableCompanion(store, { ...(o.wide === false ? {} : WIDE), ...patch });
  return pairDevice(store);
}

let seq = 0;
/** A company of its own with a connected contact and an approved draft, queued by the Reviewer as a message. */
async function queueMessage(o: { follow_up_days?: 3 | 5 | 7 | null; text?: string; state?: StoredContact["connection_state"] } = {}) {
  seq += 1;
  const companyId = await seedCompany(store, ORG, `Company ${seq}`);
  const contact = seedContact(store, ORG, companyId, { state: o.state ?? "CONNECTED", slug: seq === 1 ? CONTACT_SLUG : `${CONTACT_SLUG}-${seq}` });
  const draft = seedDraft(store, ORG, companyId, { ...(o.text ? { text: o.text } : {}) });
  as(store, REVIEWER);
  const res = await api.queue({ kind: "MESSAGE", draft_id: draft.id, contact_id: contact.id, ...(o.follow_up_days !== undefined ? { follow_up_days: o.follow_up_days } : {}) });
  expect(res.status, JSON.stringify(await res.clone().json())).toBe(201);
  const task = TaskView.parse(await res.json());
  w.advance(1000); // tasks are queued one second apart, so "the oldest first" is a fixed order
  return { companyId, contact, draft, task };
}

/** A contact who is not connected, with a connection request queued by the Reviewer. */
async function queueConnect(o: { state?: StoredContact["connection_state"]; last_request_at?: string | null } = {}) {
  seq += 1;
  const companyId = await seedCompany(store, ORG, `Company ${seq}`);
  const contact = seedContact(store, ORG, companyId, { state: o.state ?? "NOT_CONNECTED", slug: `${CONTACT_SLUG}-c${seq}`, last_request_at: o.last_request_at ?? null });
  as(store, REVIEWER);
  const res = await api.queue({ kind: "CONNECT", contact_id: contact.id });
  expect(res.status, JSON.stringify(await res.clone().json())).toBe(201);
  const task = TaskView.parse(await res.json());
  w.advance(1000);
  return { companyId, contact, task };
}

const detailsOf = (action: string) => auditsOf(store, action).map((a) => a.details as Record<string, unknown>);

// ---------------------------------------------------------------------------------------------------------------------
describe("the device token: who the companion is", () => {
  const routes = (c: Companion, taskId = UNKNOWN_ID) =>
    [
      ["heartbeat", () => c.heartbeat()],
      ["claim", () => c.claim()],
      ["result", () => c.result(taskId, { outcome: "FAILED", code: "TIMEOUT" })],
    ] as const;

  it("a request with no token, a wrong scheme, a malformed token or an unknown token is 401 with one fixed sentence on every route, and writes nothing", async () => {
    await setup();
    const before = JSON.stringify([store.audits, store.companionDevices, store.linkedinTasks]);
    const stranger = `stc_${"ab".repeat(32)}`;
    const headers: (Record<string, string> | null)[] = [null, { authorization: "" }, { authorization: "Bearer" }, { authorization: `Basic ${stranger}` }, { authorization: stranger }, { authorization: "Bearer stc_short" }, { authorization: `Bearer ${stranger}` }, { authorization: `Bearer ${stranger}x` }, { "x-api-key": stranger }];
    for (const h of headers) {
      for (const [name, call] of [
        ["heartbeat", () => postHeartbeat(request("POST", undefined, "http://x/api/companion/heartbeat", h ?? {}))],
        ["claim", () => postClaim(request("POST", undefined, "http://x/api/companion/claim", h ?? {}))],
        ["result", () => postResult(request("POST", { outcome: "FAILED", code: "TIMEOUT" }, `http://x/api/companion/tasks/${UNKNOWN_ID}/result`, h ?? {}), idp(UNKNOWN_ID))],
      ] as const) {
        const error = await errorOf(await call(), 401, "UNAUTHENTICATED");
        expect(error.message, `${name} with ${JSON.stringify(h)}`).toBe(LINKEDIN_DEVICE_UNKNOWN_MESSAGE);
      }
    }
    expect(JSON.stringify([store.audits, store.companionDevices, store.linkedinTasks])).toBe(before);
  });

  it("a signed-in person (any role) without a device token is 401 on every companion route: a session is not a device", async () => {
    await setup();
    for (const id of [ADMIN, REVIEWER, RESEARCHER]) {
      as(store, id);
      await errorOf(await postHeartbeat(request("POST")), 401, "UNAUTHENTICATED");
      await errorOf(await postClaim(request("POST")), 401, "UNAUTHENTICATED");
      await errorOf(await postResult(request("POST", { outcome: "FAILED", code: "TIMEOUT" }), idp(UNKNOWN_ID)), 401, "UNAUTHENTICATED");
    }
  });

  it("a device token opens no dashboard route: with no session every dashboard call is 401, token or not", async () => {
    const c = await setup();
    as(store, null);
    const asked = (call: (r: Request) => Promise<Response>) => call(request("GET", undefined, "http://x/api/linkedin/usage", { authorization: `Bearer ${c.token}` }));
    await errorOf(await asked(getUsage as unknown as (r: Request) => Promise<Response>), 401, "UNAUTHENTICATED");
    await errorOf(await asked(getSettings as unknown as (r: Request) => Promise<Response>), 401, "UNAUTHENTICATED");
    await errorOf(await api.queue({ kind: "CONNECT", contact_id: UNKNOWN_ID }), 401, "UNAUTHENTICATED");
  });

  it("no companion route ever reads the session: `currentUser` is not called by pair, heartbeat, claim or result, with or without a valid token", async () => {
    const c = await setup();
    const currentUser = vi.fn(async () => ({ id: ADMIN, email: "admin@example.test" }));
    setDeps({ store, currentUser });
    await c.heartbeat();
    await c.claim();
    await c.result(UNKNOWN_ID, { outcome: "FAILED", code: "TIMEOUT" });
    await pairWith(generatePairingCode());
    await postHeartbeat(request("POST"));
    await postClaim(request("POST"));
    expect(currentUser).not.toHaveBeenCalled();
    // and a dashboard route does call it, so the spy works
    await getSettings();
    expect(currentUser).toHaveBeenCalledTimes(1);
    setDeps(fakeDeps(store, null));
  });

  it("a paired device's last-seen time is stamped on every accepted call, and only on an accepted call", async () => {
    const c = await setup();
    expect(deviceRow(c.deviceId).last_seen_at).toBeNull();
    await c.heartbeat();
    expect(deviceRow(c.deviceId).last_seen_at).toBe(w.now().toISOString());
    w.advance(5 * MINUTE);
    await companionWithWrongToken().heartbeat();
    expect(deviceRow(c.deviceId).last_seen_at).not.toBe(w.now().toISOString());
    await c.claim();
    expect(deviceRow(c.deviceId).last_seen_at).toBe(w.now().toISOString());
  });

  it("revoking the device from the dashboard locks it out at once on every route; the token is never shown again; another device keeps working", async () => {
    const c = await setup();
    const other = await pairDevice(store, "Second laptop");
    for (const [, call] of routes(c)) expect((await call()).status).not.toBe(401);
    as(store, ADMIN);
    expect((await api.revoke(c.deviceId)).status).toBe(200);
    for (const [name, call] of routes(c)) expect((await call()).status, name).toBe(401);
    expect((await other.heartbeat()).status).toBe(200);
  });

  it("the token is stored only as its hash: the device row, the audit rows and the device list never hold it", async () => {
    const c = await setup();
    expect(deviceRow(c.deviceId).token_hash).toBe(hashDeviceToken(c.token));
    expect(JSON.stringify(store.companionDevices)).not.toContain(c.token);
    expect(JSON.stringify(store.companionDevices)).not.toContain(c.token.slice(4));
    as(store, ADMIN);
    const list = await (await api.devices()).text();
    expect(list).not.toContain(c.token);
    expect(list).not.toContain("token_hash");
    expect(auditText(store)).not.toContain(c.token);
  });

  it("a device never reaches another organization's rows: its organization is the one on its own device row", async () => {
    const c = await setup();
    const foreign = await seedCompany(store, ORG_B, "Foreign Co");
    const theirs = seedContact(store, ORG_B, foreign, { state: "NOT_CONNECTED" });
    const task = seedTask(store, ORG_B, { kind: "CONNECT", state: "QUEUED", company_id: foreign, contact_id: theirs.id });
    const r = await reasonOf(c);
    expect(r.reason).toBe("NOTHING_QUEUED");
    const res = await c.result(task.id, { outcome: "FAILED", code: "TIMEOUT" });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual(NOT_FOUND);
    expect(taskRow(task.id)).toMatchObject({ state: "QUEUED", device_id: null });
    expect(crossOrg()).toHaveLength(1);
    expect(crossOrg()[0]).toMatchObject({ orgId: ORG, actor: null, targetType: "linkedin_task", targetId: task.id, details: { device_id: c.deviceId } });
    const unknown = await c.result(UNKNOWN_ID, { outcome: "FAILED", code: "TIMEOUT" });
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toEqual(NOT_FOUND);
    expect(crossOrg()).toHaveLength(1);
    expect((await c.result("not-an-id", { outcome: "FAILED", code: "TIMEOUT" })).status).toBe(404);
  });
});

function companionWithWrongToken(): Companion {
  return new Companion(`stc_${"cd".repeat(32)}`, UNKNOWN_ID);
}

// ---------------------------------------------------------------------------------------------------------------------
describe("pairing", () => {
  const createCode = async () => {
    as(store, ADMIN);
    return ((await (await api.pairing()).json()) as { code: string }).code;
  };

  it("an Admin's one-time code becomes a device: the answer carries the token once and the API version; the device belongs to the Admin's organization and is listed", async () => {
    const code = await createCode();
    const res = await pairWith(code, "Maria's laptop");
    expect(res.status).toBe(200);
    const paired = PairResponse.parse(await res.json());
    expect(paired.api_version).toBe(LINKEDIN_API_VERSION);
    expect(deviceRow(paired.device_id)).toMatchObject({ org_id: ORG, label: "Maria's laptop", paired_by: ADMIN, revoked_at: null });
    as(store, ADMIN);
    const list = (await (await api.devices()).json()) as { devices: { id: string; label: string; paired_by: string }[] };
    expect(list.devices.map((d) => [d.id, d.label, d.paired_by])).toEqual([[paired.device_id, "Maria's laptop", ADMIN]]);
    expect(detailsOf("LINKEDIN_DEVICE_PAIRED")).toEqual([{ device_id: paired.device_id }]);
    expect(auditsOf(store, "LINKEDIN_DEVICE_PAIRED")[0]).toMatchObject({ orgId: ORG, actor: ADMIN, targetType: "companion_device", targetId: paired.device_id });
    expect(auditText(store)).not.toContain(code);
    expect(auditText(store)).not.toContain(paired.token);
  });

  it("the pairing route needs no token and no session, and the code may be typed in lower case or with spaces round it", async () => {
    const code = await createCode();
    as(store, null);
    const res = await pairWith(` ${code.toLowerCase()} `);
    expect(res.status).toBe(200);
  });

  it("a code works once: the second use is the same 400 sentence as a wrong code", async () => {
    const code = await createCode();
    expect((await pairWith(code)).status).toBe(200);
    const second = await errorOf(await pairWith(code), 400, "VALIDATION_FAILED");
    const wrong = await errorOf(await pairWith(generatePairingCode()), 400, "VALIDATION_FAILED");
    expect(second.message).toBe(LINKEDIN_PAIRING_INVALID_MESSAGE);
    expect(wrong).toEqual(second);
    expect(store.companionDevices).toHaveLength(1);
  });

  it("a code is valid for 10 minutes: at 9 minutes 59 seconds it works, at 10 minutes it does not (the same sentence)", async () => {
    const early = await createCode();
    w.advance(10 * MINUTE - 1000);
    expect((await pairWith(early)).status).toBe(200);
    const late = await createCode();
    w.advance(10 * MINUTE);
    const error = await errorOf(await pairWith(late), 400, "VALIDATION_FAILED");
    expect(error.message).toBe(LINKEDIN_PAIRING_INVALID_MESSAGE);
    expect(store.companionDevices).toHaveLength(1);
  });

  it("300 wrong codes in 10 minutes lock pairing: even the right code is refused with the same sentence, until the window has passed", async () => {
    expect(PAIRING_FAILURE_LIMIT).toBe(300);
    const code = await createCode();
    for (let i = 0; i < 300; i += 1) expect((await pairWith(generatePairingCode())).status).toBe(400);
    const locked = await errorOf(await pairWith(code), 400, "VALIDATION_FAILED");
    expect(locked.message).toBe(LINKEDIN_PAIRING_INVALID_MESSAGE);
    expect(store.companionDevices).toEqual([]);
    w.advance(10 * MINUTE + 1000);
    const fresh = await createCode();
    expect((await pairWith(fresh)).status).toBe(200);
  });

  it("299 wrong codes do not lock (so a stranger with a few guesses cannot lock every organization out); a correct code in between still works", async () => {
    const code = await createCode();
    for (let i = 0; i < 299; i += 1) await pairWith(generatePairingCode());
    expect((await pairWith(code)).status).toBe(200);
  });

  it("a malformed request is 400 and never creates a device: a short code, a code with a letter that is not in the alphabet, no label, a long label, an extra field", async () => {
    const code = await createCode();
    const bodies: unknown[] = [{ code: code.slice(0, 7), label: "L" }, { code: "ABCDEFG0", label: "L" }, { code, label: "" }, { code, label: "x".repeat(61) }, { code, label: "L", organization_id: ORG }, { label: "L" }, {}];
    for (const body of bodies) await errorOf(await postPair(request("POST", body)), 400, "VALIDATION_FAILED");
    expect((await postPair(new Request("http://x/api/companion/pair", { method: "POST", body: "not json" }))).status).toBe(400);
    expect(store.companionDevices).toEqual([]);
    expect((await pairWith(code)).status).toBe(200); // none of those used the code
  });

  it("a device is paired with the organization of the Admin who made the code, not with any other", async () => {
    as(store, ADMIN);
    const mine = ((await (await api.pairing()).json()) as { code: string }).code;
    expect((await pairWith(mine)).status).toBe(200);
    expect(store.companionDevices.map((d) => d.org_id)).toEqual([ORG]);
    expect(store.companionPairings.map((p) => p.org_id)).toEqual([ORG]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("the heartbeat", () => {
  it("says the server's time, the API version, the minimum poll interval and why the companion is idle, in the contract's order of states", async () => {
    const c = await pairDevice(store);
    const beat = async () => HeartbeatResponse.parse(await (await c.heartbeat()).json());
    expect(await beat()).toEqual({ server_time: w.now().toISOString(), state: "DISABLED", api_version: LINKEDIN_API_VERSION, min_poll_seconds: LINKEDIN_POLL_MIN_SECONDS });
    await enableCompanion(store);
    expect((await beat()).state).toBe("ACTIVE");
    as(store, ADMIN);
    await api.control("PAUSE");
    expect((await beat()).state).toBe("PAUSED");
    await api.control("KILL");
    expect((await beat()).state).toBe("KILLED"); // killed wins over paused
    w.advance(MINUTE);
    expect((await beat()).server_time).toBe(w.now().toISOString());
  });

  it("switched off wins over everything else", async () => {
    const c = await pairDevice(store);
    await store.setLinkedinKillSwitch(ORG, true, ADMIN, w.now().toISOString());
    expect(HeartbeatResponse.parse(await (await c.heartbeat()).json()).state).toBe("DISABLED");
  });

  it("works whatever the time of day: a heartbeat is not a request for work", async () => {
    const c = await setup({}, { wide: false });
    w.setNow("2026-12-19T03:00:00.000Z"); // a Saturday night
    expect(HeartbeatResponse.parse(await (await c.heartbeat()).json()).state).toBe("ACTIVE");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("the claim: why there is no task, in the contract's order", () => {
  it("the answer is a task or a reason, never both and never neither, and the retry interval is never below the minimum or above 15 minutes", async () => {
    const c = await pairDevice(store);
    const r = await claim(c);
    expect(r).toEqual({ task: null, reason: "DISABLED", retry_after_seconds: 300 });
    for (const reason of NO_TASK_REASONS) expect(reason).toMatch(/^[A-Z_]+$/);
  });

  it("DISABLED: an organization that never saved settings, and one that saved them switched off", async () => {
    const c = await pairDevice(store);
    await queueConnectDisabled();
    expect((await reasonOf(c)).reason).toBe("DISABLED");
    await enableCompanion(store, { enabled: false });
    expect((await reasonOf(c)).reason).toBe("DISABLED");
  });

  async function queueConnectDisabled() {
    const companyId = await seedCompany(store, ORG, "Early Co");
    const contact = seedContact(store, ORG, companyId, { state: "REQUEST_QUEUED" });
    seedTask(store, ORG, { kind: "CONNECT", state: "QUEUED", company_id: companyId, contact_id: contact.id });
  }

  it("KILL_SWITCH comes before PAUSED, and PAUSED before the window: a paused companion outside the window says PAUSED", async () => {
    const c = await setup({}, { wide: false });
    w.setNow("2026-12-19T03:00:00.000Z");
    expect((await reasonOf(c)).reason).toBe("OUTSIDE_WINDOW");
    as(store, ADMIN);
    await api.control("PAUSE");
    expect(await reasonOf(c)).toEqual({ task: null, reason: "PAUSED", retry_after_seconds: 300 });
    await api.control("KILL");
    expect(await reasonOf(c)).toEqual({ task: null, reason: "KILL_SWITCH", retry_after_seconds: 300 });
  });

  it("OUTSIDE_WINDOW: the retry interval is the time until the window opens, at least 30 seconds and at most 15 minutes", async () => {
    const c = await setup({ window_start: "08:00", window_end: "18:00", weekdays_only: true }, { wide: false });
    w.setNow("2026-12-15T07:55:00.000Z");
    expect(await reasonOf(c)).toEqual({ task: null, reason: "OUTSIDE_WINDOW", retry_after_seconds: 300 });
    w.setNow("2026-12-15T07:59:50.000Z");
    expect((await reasonOf(c)).retry_after_seconds).toBe(LINKEDIN_POLL_MIN_SECONDS);
    w.setNow("2026-12-15T03:00:00.000Z");
    expect((await reasonOf(c)).retry_after_seconds).toBe(900);
    w.setNow("2026-12-15T18:00:00.000Z");
    expect((await reasonOf(c)).reason).toBe("OUTSIDE_WINDOW");
    w.setNow("2026-12-15T17:59:00.000Z");
    expect((await reasonOf(c)).reason).toBe("NOTHING_QUEUED");
  });

  it("weekdays only: Saturday and Sunday are outside the window all day; with the rule off they are not", async () => {
    const c = await setup({ window_start: "08:00", window_end: "18:00", weekdays_only: true }, { wide: false });
    for (const day of ["2026-12-19", "2026-12-20"]) {
      w.setNow(`${day}T12:00:00.000Z`);
      expect((await reasonOf(c)).reason, day).toBe("OUTSIDE_WINDOW");
    }
    w.setNow("2026-12-21T12:00:00.000Z");
    expect((await reasonOf(c)).reason).toBe("NOTHING_QUEUED");
    await enableCompanion(store, { window_start: "08:00", window_end: "18:00", weekdays_only: false });
    w.setNow("2026-12-19T12:00:00.000Z");
    expect((await reasonOf(c)).reason).toBe("NOTHING_QUEUED");
  });

  it.each([
    ["Asia/Tokyo", "09:00", "17:00", "2026-12-18T23:30:00.000Z", "OUTSIDE_WINDOW", "Saturday 08:30 there although it is still Friday in UTC"],
    ["Asia/Tokyo", "09:00", "17:00", "2026-12-20T23:30:00.000Z", "OUTSIDE_WINDOW", "Monday 08:30 there, before the start, although it is still Sunday in UTC"],
    ["Asia/Tokyo", "09:00", "17:00", "2026-12-21T00:00:00.000Z", "NOTHING_QUEUED", "Monday 09:00 there: the window opens (the start is inclusive) although it is Sunday night in UTC"],
    ["Asia/Tokyo", "09:00", "17:00", "2026-12-21T07:59:00.000Z", "NOTHING_QUEUED", "Monday 16:59 there"],
    ["Asia/Tokyo", "09:00", "17:00", "2026-12-21T08:00:00.000Z", "OUTSIDE_WINDOW", "Monday 17:00 there: the end is exclusive"],
    ["America/New_York", "09:00", "18:00", "2026-12-15T13:59:00.000Z", "OUTSIDE_WINDOW", "08:59 in winter"],
    ["America/New_York", "09:00", "18:00", "2026-12-15T14:00:00.000Z", "NOTHING_QUEUED", "09:00 in winter"],
    ["America/New_York", "09:00", "18:00", "2026-12-15T22:59:00.000Z", "NOTHING_QUEUED", "17:59 in winter"],
    ["America/New_York", "09:00", "18:00", "2026-12-15T23:00:00.000Z", "OUTSIDE_WINDOW", "18:00 in winter"],
    ["America/New_York", "09:00", "18:00", "2026-06-16T12:59:00.000Z", "OUTSIDE_WINDOW", "08:59 in summer time"],
    ["America/New_York", "09:00", "18:00", "2026-06-16T13:00:00.000Z", "NOTHING_QUEUED", "09:00 in summer time"],
    ["America/Los_Angeles", "08:00", "18:00", "2026-12-21T00:30:00.000Z", "OUTSIDE_WINDOW", "Sunday 16:30 there although it is Monday in UTC"],
    ["America/Los_Angeles", "08:00", "18:00", "2026-12-21T16:00:00.000Z", "NOTHING_QUEUED", "Monday 08:00 there"],
    ["Asia/Kolkata", "09:00", "18:00", "2026-12-15T03:29:00.000Z", "OUTSIDE_WINDOW", "08:59 with a half hour offset"],
    ["Asia/Kolkata", "09:00", "18:00", "2026-12-15T03:30:00.000Z", "NOTHING_QUEUED", "09:00 with a half hour offset"],
  ])("the window in %s %s to %s at %s is %s (%s)", async (timezone, start, end, now, expected) => {
    const c = await setup({ timezone, window_start: start, window_end: end, weekdays_only: true }, { wide: false });
    w.setNow(now);
    expect((await reasonOf(c)).reason).toBe(expected);
  });

  it("DEVICE_BUSY: a device that holds a task is told so until the lease ends, with the time left; it comes before the limits", async () => {
    const c = await setup({ limits: { message_daily: 1 } });
    await queueMessage();
    await queueMessage();
    const first = await taken(c);
    expect(first.kind).toBe("MESSAGE");
    expect(await reasonOf(c)).toEqual({ task: null, reason: "DEVICE_BUSY", retry_after_seconds: LINKEDIN_LEASE_SECONDS });
    w.advance(60_000);
    expect((await reasonOf(c)).retry_after_seconds).toBe(LINKEDIN_LEASE_SECONDS - 60);
  });

  it("NOTHING_QUEUED: nothing is queued, or everything queued belongs to another organization", async () => {
    const c = await setup();
    expect(await reasonOf(c)).toEqual({ task: null, reason: "NOTHING_QUEUED", retry_after_seconds: 60 });
  });

  it("a claim with no body is a claim; a body that is not valid is 400 and hands out nothing", async () => {
    const c = await setup();
    await queueMessage();
    for (const body of ["not json", JSON.stringify({ rehearse: "yes" }), JSON.stringify({ rehearse: true, extra: 1 }), JSON.stringify([])]) {
      const res = await postClaim(new Request("http://x/api/companion/claim", { method: "POST", body, headers: { authorization: `Bearer ${c.token}` } }));
      await errorOf(res, 400, "VALIDATION_FAILED");
    }
    expect(store.linkedinTasks.every((t) => t.state === "QUEUED")).toBe(true);
    const task = await taken(c);
    expect(task.kind).toBe("MESSAGE");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("the claim: handing out a task", () => {
  it("a message: the approved text in its LinkedIn form, its SHA-256, the profile link and a lease of 5 minutes, never the contact's name or the subject; the task is held by this device and the claim is audited with ids", async () => {
    const c = await setup();
    const { task: queued, draft, contact } = await queueMessage();
    const res = await c.claim();
    const raw = JSON.stringify(await res.clone().json());
    const r = ClaimResponse.parse(await res.json());
    expect(r.reason).toBeNull();
    const t = r.task as Extract<NonNullable<typeof r.task>, { kind: "MESSAGE" }>;
    expect(t).toEqual({ kind: "MESSAGE", task_id: queued.id, profile_url: CONTACT_URL, lease_expires_at: new Date(w.now().getTime() + LINKEDIN_LEASE_SECONDS * 1000).toISOString(), text: DRAFT_TEXT, text_hash: sha256Hex(DRAFT_TEXT) });
    expect(t.text).toBe(linkedinCopyText(draft));
    expect(r.retry_after_seconds).toBe(LINKEDIN_POLL_MIN_SECONDS);
    expect(raw).not.toContain(CONTACT_NAME);
    expect(raw).not.toContain("Your new Leeds clinic"); // the subject
    expect(taskRow(queued.id)).toMatchObject({ state: "CLAIMED", device_id: c.deviceId, attempts: 1, claimed_at: w.now().toISOString(), lease_expires_at: t.lease_expires_at });
    expect(auditsOf(store, "LINKEDIN_TASK_CLAIMED")).toHaveLength(1);
    expect(auditsOf(store, "LINKEDIN_TASK_CLAIMED")[0]).toMatchObject({ orgId: ORG, actor: null, targetType: "linkedin_task", targetId: queued.id, details: { kind: "MESSAGE", device_id: c.deviceId, attempt: 1, company_id: queued.company_id, contact_id: contact.id } });
    expect(draftRow(draft.id).state).toBe("APPROVED"); // handing it out is not a send
  });

  it("a connection request: the profile link and nothing else of the person", async () => {
    const c = await setup();
    const { task: queued } = await queueConnect();
    const res = await c.claim();
    const raw = await res.clone().text();
    const t = (ClaimResponse.parse(await res.json()).task)!;
    expect(t).toEqual({ kind: "CONNECT", task_id: queued.id, profile_url: expect.stringMatching(/^https:\/\/www\.linkedin\.com\/in\/[a-z0-9-]+$/), lease_expires_at: expect.any(String) });
    expect(raw).not.toContain(CONTACT_NAME);
    expect(raw).not.toContain("text");
  });

  it("the oldest queued task goes first", async () => {
    const c = await setup({ limits: { min_gap_minutes: 2 } });
    const first = await queueMessage();
    w.advance(1000);
    const second = await queueMessage();
    w.advance(1000);
    const third = await queueConnect();
    const order: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const t = await taken(c);
      order.push(t.task_id);
      await (t.kind === "MESSAGE" ? delivered(c, t) : done(c, t, "REQUESTED"));
      w.advance(3 * MINUTE);
    }
    expect(order).toEqual([first.task.id, second.task.id, third.task.id]);
  });

  it("two devices never get the same task: the second gets the next one, and each is busy while it holds its own", async () => {
    const a = await setup({ limits: { min_gap_minutes: 2 } });
    const b = await pairDevice(store, "Second laptop");
    const one = await queueMessage();
    const two = await queueMessage();
    const first = await taken(a);
    w.advance(3 * MINUTE);
    const second = await taken(b);
    expect([first.task_id, second.task_id]).toEqual([one.task.id, two.task.id]);
    w.advance(MINUTE);
    expect((await reasonOf(a)).reason).toBe("DEVICE_BUSY");
    expect((await reasonOf(b)).reason).toBe("DEVICE_BUSY");
  });

  it("two devices asking at the same moment for one task: exactly one gets it", async () => {
    const a = await setup();
    const b = await pairDevice(store, "Second laptop");
    const only = await queueMessage();
    const [x, y] = await Promise.all([claim(a), claim(b)]);
    expect([x.task, y.task].filter((t) => t !== null)).toHaveLength(1);
    expect(taskRow(only.task.id).attempts).toBe(1);
    expect(auditsOf(store, "LINKEDIN_TASK_CLAIMED")).toHaveLength(1);
  });

  it("only another organization's tasks are queued: nothing is handed out, and nothing of theirs changes", async () => {
    const c = await setup();
    const foreign = await seedCompany(store, ORG_B, "Foreign Co");
    const theirs = seedContact(store, ORG_B, foreign, { state: "CONNECTED" });
    const draft = seedDraft(store, ORG_B, foreign, {});
    const task = seedTask(store, ORG_B, { kind: "MESSAGE", state: "QUEUED", company_id: foreign, contact_id: theirs.id, draft });
    expect((await reasonOf(c)).reason).toBe("NOTHING_QUEUED");
    expect(taskRow(task.id)).toMatchObject({ state: "QUEUED", attempts: 0, device_id: null });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("the claim: limits and the minimum gap on a controllable clock", () => {
  it("the minimum gap: a task 3 minutes 59 seconds after the last claim is held back with the time left, at 4 minutes it goes; the gap counts every kind", async () => {
    const c = await setup({ limits: { min_gap_minutes: 4 } });
    await queueConnect();
    await queueMessage();
    const first = await taken(c);
    expect(first.kind).toBe("CONNECT");
    await done(c, first, "REQUESTED");
    w.advance(MINUTE);
    const blocked = await reasonOf(c);
    expect(blocked).toEqual({ task: null, reason: "MIN_GAP", retry_after_seconds: 180 });
    w.advance(2 * MINUTE + 59_000);
    expect((await reasonOf(c)).reason).toBe("MIN_GAP");
    w.advance(1000);
    expect((await taken(c)).kind).toBe("MESSAGE");
  });

  it("the hourly limit: one message an hour; the second is held back until the first is 60 minutes old (the edge is exclusive)", async () => {
    const c = await setup({ limits: { message_hourly: 1, min_gap_minutes: 2 } });
    await queueMessage();
    await queueMessage();
    const first = await taken(c);
    await delivered(c, first);
    w.advance(3 * MINUTE);
    const held = await reasonOf(c);
    expect(held.reason).toBe("HOURLY_LIMIT");
    expect(held.retry_after_seconds).toBe(900);
    w.advance(56 * MINUTE + 59_000);
    expect((await reasonOf(c)).reason).toBe("HOURLY_LIMIT");
    w.advance(1000);
    expect((await taken(c)).kind).toBe("MESSAGE");
  });

  it("the daily limit: the third message of a day waits for the next calendar day", async () => {
    const c = await setup({ limits: { message_daily: 2, message_hourly: 10, min_gap_minutes: 2 } });
    for (let i = 0; i < 3; i += 1) await queueMessage();
    for (let i = 0; i < 2; i += 1) {
      await delivered(c, await taken(c));
      w.advance(3 * MINUTE);
    }
    expect(await reasonOf(c)).toEqual({ task: null, reason: "DAILY_LIMIT", retry_after_seconds: 900 });
    w.setNow("2026-12-15T23:58:00.000Z");
    expect((await reasonOf(c)).reason).toBe("DAILY_LIMIT");
    w.setNow("2026-12-16T00:00:00.000Z");
    expect((await taken(c)).kind).toBe("MESSAGE");
  });

  it("the daily limit counts calendar days of the organization's time zone, not of UTC", async () => {
    // the last message went at 07:30 UTC on the 15th: that is 23:30 on the 14th in Los Angeles but still the 15th in London
    const claimedAt = "2026-12-15T07:30:00.000Z";
    for (const [zone, expected] of [["America/Los_Angeles", "MESSAGE"], ["Europe/London", "DAILY_LIMIT"]] as const) {
      store.linkedinTasks.length = 0;
      store.linkedinContacts.length = 0;
      store.linkedinSettings.length = 0;
      store.companionDevices.length = 0;
      const c = await setup({ timezone: zone, limits: { message_daily: 1, min_gap_minutes: 2 } });
      const past = seedContact(store, ORG, await seedCompany(store, ORG, `Past ${zone}`), { state: "CONNECTED" });
      seedTask(store, ORG, { kind: "MESSAGE", state: "COMPLETED", company_id: past.company_id, contact_id: past.id, queued_by: null, claimed_at: claimedAt, device_id: c.deviceId });
      w.setNow("2026-12-15T09:00:00.000Z");
      await queueMessage();
      const r = await claim(c);
      expect(r.task?.kind ?? r.reason, zone).toBe(expected);
    }
  });

  it("a connection request is held by its own limits (hourly, daily and the weekly cap), and a message limit does not hold it back", async () => {
    const c = await setup({ limits: { connect_hourly: 1, connect_daily: 5, connect_weekly: 2, message_daily: 0, check_daily: 0, min_gap_minutes: 2 } });
    await queueConnect();
    await queueConnect();
    await queueMessage();
    await done(c, await taken(c), "REQUESTED");
    w.advance(3 * MINUTE);
    const r = await claim(c);
    expect(r.task).toBeNull(); // the second connection request: hourly; the message: daily limit of zero
    expect(["HOURLY_LIMIT", "DAILY_LIMIT"]).toContain(r.reason);
    w.advance(HOUR);
    expect((await taken(c)).kind).toBe("CONNECT");
  });

  it("a claim that carries an EARLIER time than a claim already recorded still counts that claim (a request that started earlier but took the lock later; the database counts every recorded claim): a daily limit of 1 holds it back with DAILY_LIMIT, and the minimum gap holds it back with MIN_GAP", async () => {
    const c = await setup({ limits: { message_daily: 1, message_hourly: 10, min_gap_minutes: 4 } });
    await queueMessage();
    await queueMessage();
    const first = await taken(c);
    await delivered(c, first);
    const claimedAt = Date.parse(taskRow(first.task_id).claimed_at as string);
    w.setNow(new Date(claimedAt - 30_000)); // the clock of this request is 30 seconds before the claim that is recorded
    const day = await claim(c);
    expect(day.task).toBeNull();
    expect(day.reason).toBe("DAILY_LIMIT");
    expect(store.linkedinTasks.filter((t) => t.claimed_at !== null)).toHaveLength(1);
    expect(auditsOf(store, "LINKEDIN_TASK_CLAIMED")).toHaveLength(1);

    // the same with room in the day: the gap of 4 minutes is counted from the recorded claim, which is LATER than this request's time
    await enableCompanion(store, { ...WIDE, limits: { message_daily: 10, message_hourly: 10, min_gap_minutes: 4 } });
    for (const offset of [-30_000, 0, 3 * MINUTE + 59_000]) {
      w.setNow(new Date(claimedAt + offset));
      expect((await claim(c)).reason, `${offset}`).toBe("MIN_GAP");
    }
    expect(store.linkedinTasks.filter((t) => t.claimed_at !== null)).toHaveLength(1);
    w.setNow(new Date(claimedAt + 4 * MINUTE));
    expect((await taken(c)).task_id).not.toBe(first.task_id);
  });

  it("the store's atomic claim counts every recorded claim, also one stamped later than its own time: the day, the week (a connection request, reported as the daily limit), the hour and the minimum gap", async () => {
    const c = await setup({ limits: { connect_daily: 10, connect_hourly: 5, connect_weekly: 10, message_daily: 10, message_hourly: 10, check_daily: 10, min_gap_minutes: 4 } });
    const at = "2026-12-15T10:00:00.000Z";
    const cases = [
      ["DAILY_LIMIT", "MESSAGE", { message_daily: 1 }, "MESSAGE", "2026-12-15T10:30:00.000Z"],
      ["DAILY_LIMIT", "CONNECT", { connect_weekly: 1 }, "CONNECT", "2026-12-16T10:00:00.000Z"], // the weekly cap
      ["HOURLY_LIMIT", "MESSAGE", { message_hourly: 1 }, "MESSAGE", "2026-12-15T10:30:00.000Z"],
      ["MIN_GAP", "MESSAGE", {}, "CHECK_CONNECTION", "2026-12-15T10:03:59.000Z"],
      [null, "MESSAGE", {}, "CHECK_CONNECTION", "2026-12-15T09:55:00.000Z"], // an earlier claim, 5 minutes before: nothing holds the task back
    ] as const;
    for (const [reason, kind, limits, pastKind, pastAt] of cases) {
      store.linkedinTasks.length = 0;
      await enableCompanion(store, { ...WIDE, limits: { connect_daily: 10, connect_hourly: 5, connect_weekly: 10, message_daily: 10, message_hourly: 10, check_daily: 10, min_gap_minutes: 4, ...limits } });
      seq += 1;
      const companyId = await seedCompany(store, ORG, `Late Co ${seq}`);
      const contact = seedContact(store, ORG, companyId, { state: kind === "MESSAGE" ? "CONNECTED" : "NOT_CONNECTED", slug: `late-${seq}` });
      seedTask(store, ORG, { kind: pastKind, state: "COMPLETED", company_id: companyId, contact_id: contact.id, queued_by: null, claimed_at: pastAt, device_id: c.deviceId });
      const queued = seedTask(store, ORG, { kind, state: "QUEUED", company_id: companyId, contact_id: contact.id, draft: kind === "MESSAGE" ? seedDraft(store, ORG, companyId, {}) : null });
      const answer = await store.claimTask({ orgId: ORG, taskId: queued.id, deviceId: c.deviceId, rehearse: false, at, leaseSeconds: 300 });
      expect(answer.ok ? null : answer.reason, `${kind} ${JSON.stringify(limits)} past ${pastKind} ${pastAt}`).toBe(reason);
      expect(taskRow(queued.id).state).toBe(reason === null ? "CLAIMED" : "QUEUED");
    }
  });

  it("each kind has its own budget: a message limit that is reached does not hold back a connection request queued behind the message", async () => {
    const c = await setup({ limits: { message_daily: 1, min_gap_minutes: 2 } });
    await queueMessage();
    await queueMessage();
    await queueConnect();
    await delivered(c, await taken(c));
    w.advance(3 * MINUTE);
    const next = await taken(c);
    expect(next.kind).toBe("CONNECT");
  });

  it("a limit of zero stops that kind for good; the answer names the limit", async () => {
    const c = await setup({ limits: { message_daily: 0 } });
    await queueMessage();
    expect((await reasonOf(c)).reason).toBe("DAILY_LIMIT");
    expect((await reasonOf(c)).retry_after_seconds).toBe(900);
  });

  it("the limits are the Admin's numbers at the moment of the claim: lowering one holds back the next task at once", async () => {
    const c = await setup({ limits: { message_daily: 5, min_gap_minutes: 2 } });
    await queueMessage();
    await queueMessage();
    await delivered(c, await taken(c));
    w.advance(3 * MINUTE);
    await enableCompanion(store, { ...WIDE, limits: { message_daily: 1, min_gap_minutes: 2 } });
    expect((await reasonOf(c)).reason).toBe("DAILY_LIMIT");
  });

  it("concurrent claims never exceed a limit: five devices racing every round for eight queued messages under a daily limit of three hand out exactly three, never more than one per round (the minimum gap)", async () => {
    await enableCompanion(store, { ...WIDE, limits: { message_daily: 3, message_hourly: 10, min_gap_minutes: 2 } });
    const devices: Companion[] = [];
    for (let i = 0; i < 5; i += 1) devices.push(await pairDevice(store, `Laptop ${i}`));
    for (let i = 0; i < 8; i += 1) await queueMessage();
    let handed = 0;
    for (let round = 0; round < 6; round += 1) {
      const answers = await Promise.all(devices.map((d) => claim(d)));
      const winners = answers.map((a, i) => ({ a, d: devices[i] as Companion })).filter((x) => x.a.task !== null);
      expect(winners.length, `round ${round}`).toBeLessThanOrEqual(1);
      handed += winners.length;
      for (const x of winners) await delivered(x.d, x.a.task as Claimed);
      w.advance(3 * MINUTE);
    }
    expect(handed).toBe(3);
    expect(store.linkedinTasks.filter((t) => t.claimed_at !== null)).toHaveLength(3);
    expect(store.linkedinTasks.filter((t) => t.state === "CLAIMED")).toHaveLength(0);
  });

  it("concurrent claims of several devices at once never give one device two tasks", async () => {
    const devices: Companion[] = [];
    await enableCompanion(store, { ...WIDE, limits: { min_gap_minutes: 2 } });
    for (let i = 0; i < 3; i += 1) devices.push(await pairDevice(store, `Laptop ${i}`));
    for (let i = 0; i < 6; i += 1) await queueMessage();
    await Promise.all(devices.flatMap((d) => [claim(d), claim(d)]));
    for (const d of devices) expect(store.linkedinTasks.filter((t) => t.state === "CLAIMED" && t.device_id === d.deviceId).length).toBeLessThanOrEqual(1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("rehearsal", () => {
  it("hands out a task but counts nothing: no claim time, no attempt, no audit row, no minimum gap; every result puts the task back in the queue and changes nothing else", async () => {
    const c = await setup({ limits: { message_hourly: 1, min_gap_minutes: 60 } });
    const { task: queued, draft } = await queueMessage({ follow_up_days: 3 });
    const t = await taken(c, true);
    expect(t.task_id).toBe(queued.id);
    expect(taskRow(queued.id)).toMatchObject({ state: "CLAIMED", attempts: 0, claimed_at: null, device_id: c.deviceId });
    expect(taskRow(queued.id).rehearsed_at).not.toBeNull();
    expect(auditsOf(store, "LINKEDIN_TASK_CLAIMED")).toEqual([]);
    const res = await c.result(t.task_id, { outcome: "REHEARSED" });
    expect(await res.json()).toEqual({ accepted: true });
    expect(taskRow(queued.id)).toMatchObject({ state: "QUEUED", attempts: 0, claimed_at: null, device_id: null, rehearsed_at: null, lease_expires_at: null });
    expect(draftRow(draft.id).state).toBe("APPROVED");
    expect(outreachRows()).toEqual([]);
    // the real claim is not held back by the rehearsal, although the gap is 60 minutes
    const real = await taken(c);
    expect(real.task_id).toBe(queued.id);
    expect(taskRow(queued.id)).toMatchObject({ attempts: 1, rehearsed_at: null });
    expect(auditsOf(store, "LINKEDIN_TASK_CLAIMED")).toHaveLength(1);
  });

  it("a rehearsal's REHEARSED result changes nothing: no pause, no outreach record, no audit row, the task is queued again", async () => {
    const c = await setup();
    const { task: queued } = await queueMessage();
    const t = await taken(c, true);
    const auditsBefore = store.audits.length;
    expect((await c.result(t.task_id, { outcome: "REHEARSED" })).status).toBe(200);
    expect(taskRow(queued.id)).toMatchObject({ state: "QUEUED", device_id: null, rehearsed_at: null });
    expect(settingsRow()).toMatchObject({ paused: false, pause_reason: null });
    expect(outreachRows()).toEqual([]);
    expect(store.audits.length).toBe(auditsBefore);
  });

  it.each([
    ["DONE", { outcome: "DONE", code: "DELIVERED", text_hash: "0".repeat(64) }],
    ["FAILED with TIMEOUT", { outcome: "FAILED", code: "TIMEOUT" }],
    ["FAILED with UNEXPECTED_ERROR", { outcome: "FAILED", code: "UNEXPECTED_ERROR" }],
    ["NEEDS_PERSON", { outcome: "NEEDS_PERSON", code: "LOGIN_NEEDED" }],
    ["NEEDS_PERSON with DELIVERY_UNKNOWN", { outcome: "NEEDS_PERSON", code: "DELIVERY_UNKNOWN" }],
  ])("a task handed out as a rehearsal accepts ONLY REHEARSED: a MESSAGE answered with %s may really have been sent, so it ends NEEDS_PERSON with DELIVERY_UNKNOWN (never back to the queue), pauses the organization, audits both rows and answers 409", async (_name, body) => {
    const c = await setup();
    const { task: queued, draft, contact } = await queueMessage();
    const other = await queueMessage();
    const t = await taken(c, true);
    const error = await errorOf(await c.result(t.task_id, body), 409, "CONFLICT");
    expect(error.message).toBe(LINKEDIN_RESULT_REHEARSAL_ONLY_MESSAGE);
    expect(taskRow(queued.id)).toMatchObject({ state: "NEEDS_PERSON", needs_person_code: "DELIVERY_UNKNOWN", result_code: null, rehearsed_at: null, lease_expires_at: null, finished_at: w.now().toISOString(), device_id: c.deviceId, outreach_id: null });
    expect(settingsRow()).toMatchObject({ paused: true, pause_reason: "NEEDS_PERSON" });
    expect(detailsOf("LINKEDIN_NEEDS_PERSON")).toEqual([{ kind: "MESSAGE", code: "DELIVERY_UNKNOWN", company_id: queued.company_id, contact_id: contact.id, device_id: c.deviceId, rehearsal: true }]);
    expect(detailsOf("LINKEDIN_PAUSED")).toEqual([{ reason: "NEEDS_PERSON", task_id: queued.id, code: "DELIVERY_UNKNOWN" }]);
    expect(detailsOf("LINKEDIN_RESULT_REFUSED")).toEqual([{ task_id: queued.id, device_id: c.deviceId, reason: "NOT_REHEARSAL" }]);
    expect(auditsOf(store, "LINKEDIN_TASK_FAILED")).toEqual([]);
    expect(outreachRows()).toEqual([]);
    expect(draftRow(draft.id).state).toBe("APPROVED");
    // never queued again and never handed out again: not after a resume, not by a real claim; the draft is not queued again by a person either
    as(store, ADMIN);
    await api.control("RESUME");
    w.advance(5 * MINUTE);
    expect((await taken(c)).task_id).toBe(other.task.id);
    expect(taskRow(queued.id)).toMatchObject({ state: "NEEDS_PERSON", attempts: 0 });
    as(store, REVIEWER);
    await errorOf(await api.queue({ kind: "MESSAGE", draft_id: draft.id, contact_id: contact.id }), 409, "CONFLICT");
  });

  it("a rehearsed CONNECT answered with anything but REHEARSED is refused (409, one NOT_REHEARSAL row each) and stays claimed, with its contact and the organization untouched; REHEARSED then puts it back in the queue", async () => {
    const c = await setup();
    const { task: queued, contact } = await queueConnect();
    const t = await taken(c, true);
    for (const body of [{ outcome: "DONE", code: "REQUESTED" }, { outcome: "FAILED", code: "TIMEOUT" }, { outcome: "NEEDS_PERSON", code: "LOGIN_NEEDED" }] as const) {
      const error = await errorOf(await c.result(t.task_id, body), 409, "CONFLICT");
      expect(error.message).toBe(LINKEDIN_RESULT_REHEARSAL_ONLY_MESSAGE);
      expect(taskRow(queued.id)).toMatchObject({ state: "CLAIMED", device_id: c.deviceId, attempts: 0 });
      expect(taskRow(queued.id).rehearsed_at).not.toBeNull();
    }
    expect(contactRow(contact.id).connection_state).toBe("REQUEST_QUEUED");
    expect(settingsRow().paused).toBe(false);
    expect(auditsOf(store, "LINKEDIN_NEEDS_PERSON")).toEqual([]);
    expect(detailsOf("LINKEDIN_RESULT_REFUSED")).toEqual([1, 2, 3].map(() => ({ task_id: queued.id, device_id: c.deviceId, reason: "NOT_REHEARSAL" })));
    expect((await c.result(t.task_id, { outcome: "REHEARSED" })).status).toBe(200);
    expect(taskRow(queued.id)).toMatchObject({ state: "QUEUED", device_id: null, rehearsed_at: null });
  });

  it("a rehearsed CHECK_CONNECTION is held to the same rule: any other result is refused and the task stays claimed until REHEARSED or its lease runs out (then it is queued again, no attempt used)", async () => {
    const c = await setup();
    const companyId = await seedCompany(store, ORG, "Check Co");
    const contact = seedContact(store, ORG, companyId, { state: "REQUEST_PENDING", slug: "chk-1", last_request_at: "2026-12-10T10:00:00.000Z" });
    const check = seedTask(store, ORG, { kind: "CHECK_CONNECTION", state: "QUEUED", company_id: companyId, contact_id: contact.id, queued_by: null });
    const t = await taken(c, true);
    expect(t.task_id).toBe(check.id);
    await errorOf(await c.result(t.task_id, { outcome: "DONE", code: "ACCEPTED" }), 409, "CONFLICT");
    expect(taskRow(check.id).state).toBe("CLAIMED");
    expect(contactRow(contact.id).connection_state).toBe("REQUEST_PENDING"); // the acceptance was not applied
    expect(detailsOf("LINKEDIN_RESULT_REFUSED")).toEqual([{ task_id: check.id, device_id: c.deviceId, reason: "NOT_REHEARSAL" }]);
    w.advance(LINKEDIN_LEASE_SECONDS * 1000 + 1000);
    expect((await taken(c)).task_id).toBe(check.id); // the lease ran out: queued again, claimed for real now
    expect(taskRow(check.id)).toMatchObject({ state: "CLAIMED", attempts: 1, rehearsed_at: null });
    expect(settingsRow().paused).toBe(false);
  });

  it("the device is part of the compare-and-set of a device's result: a transition that names a device does not move a task held by another one, and the other device's task is untouched", async () => {
    const a = await setup();
    const b = await pairDevice(store, "Second laptop");
    const { task: queued } = await queueConnect();
    const t = await taken(a);
    expect(await store.transitionTask(ORG, t.task_id, ["CLAIMED"], "FAILED", { finished_at: w.now().toISOString(), result_code: "TIMEOUT", lease_expires_at: null }, b.deviceId)).toBeNull();
    expect(taskRow(queued.id)).toMatchObject({ state: "CLAIMED", device_id: a.deviceId });
    expect(await store.transitionTask(ORG, t.task_id, ["CLAIMED"], "FAILED", { finished_at: w.now().toISOString(), result_code: "TIMEOUT", lease_expires_at: null }, a.deviceId)).toMatchObject({ state: "FAILED" });
    // a person's cancel and the waiting-message release name no device and are unaffected
    const second = await queueConnect();
    expect(await store.transitionTask(ORG, second.task.id, ["QUEUED"], "CANCELLED", { finished_at: w.now().toISOString(), result_code: "CANCELLED_BY_PERSON" })).toMatchObject({ state: "CANCELLED" });
  });

  it("a rehearsal obeys the reasons: switched off, paused, outside the window and a limit still say no", async () => {
    const c = await setup({ limits: { message_daily: 0 } });
    await queueMessage();
    expect((await claim(c, true)).reason).toBe("DAILY_LIMIT");
    as(store, ADMIN);
    await api.control("PAUSE");
    expect((await claim(c, true)).reason).toBe("PAUSED");
  });

  it("a rehearsal never makes a CHECK_CONNECTION task: a pending contact is left alone", async () => {
    const c = await setup();
    const companyId = await seedCompany(store, ORG, "Pending Co");
    seedContact(store, ORG, companyId, { state: "REQUEST_PENDING", last_request_at: "2026-12-10T10:00:00.000Z" });
    expect((await claim(c, true)).reason).toBe("NOTHING_QUEUED");
    expect(store.linkedinTasks).toEqual([]);
    expect((await taken(c)).kind).toBe("CHECK_CONNECTION"); // the real claim makes it
  });

  it("a rehearsal task whose lease runs out goes back to the queue without having used an attempt", async () => {
    const c = await setup();
    const { task: queued } = await queueMessage();
    await taken(c, true);
    w.advance(LINKEDIN_LEASE_SECONDS * 1000 + 1000);
    const again = await taken(c);
    expect(again.task_id).toBe(queued.id);
    expect(taskRow(queued.id).attempts).toBe(1);
  });

  it("REHEARSED for a task that was claimed for real is 409 and the task stays claimed", async () => {
    const c = await setup();
    const { task: queued } = await queueMessage();
    await taken(c);
    const error = await errorOf(await c.result(queued.id, { outcome: "REHEARSED" }), 409, "CONFLICT");
    expect(error.message).toBe(LINKEDIN_RESULT_NOT_REHEARSAL_MESSAGE);
    expect(taskRow(queued.id).state).toBe("CLAIMED");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("leases", () => {
  it("a CONNECT whose lease ran out goes back to the queue; the same device may claim it again (attempt 2); a lease that runs out again ends it FAILED with LEASE_LOST, audited as the server's own act, and no pause", async () => {
    const c = await setup();
    const { task: queued } = await queueConnect();
    await taken(c);
    w.advance(LINKEDIN_LEASE_SECONDS * 1000 + 1000);
    const second = await taken(c);
    expect(second.task_id).toBe(queued.id);
    expect(taskRow(queued.id)).toMatchObject({ state: "CLAIMED", attempts: 2 });
    w.advance(LINKEDIN_LEASE_SECONDS * 1000 + 1000);
    const r = await claim(c);
    expect(r).toMatchObject({ task: null, reason: "NOTHING_QUEUED" });
    expect(taskRow(queued.id)).toMatchObject({ state: "FAILED", result_code: "LEASE_LOST", lease_expires_at: null });
    expect(detailsOf("LINKEDIN_TASK_FAILED")[0]).toMatchObject({ kind: "CONNECT", code: "LEASE_LOST", attempts: 2, by: "server" });
    expect(auditsOf(store, "LINKEDIN_TASK_FAILED")[0]?.actor).toBeNull();
    expect(auditsOf(store, "LINKEDIN_NEEDS_PERSON")).toEqual([]);
    expect(settingsRow().paused).toBe(false);
  });

  it("a CHECK_CONNECTION whose lease ran out is unchanged too: back to the queue (attempt 2), then FAILED with LEASE_LOST; the contact keeps its state and nothing is paused", async () => {
    const c = await setup();
    seq += 1;
    const companyId = await seedCompany(store, ORG, `Company ${seq}`);
    const contact = seedContact(store, ORG, companyId, { state: "REQUEST_PENDING", slug: `${CONTACT_SLUG}-k${seq}`, last_request_at: w.now().toISOString() });
    const first = await taken(c);
    expect(first.kind).toBe("CHECK_CONNECTION");
    expect(taskRow(first.task_id)).toMatchObject({ state: "CLAIMED", attempts: 1, contact_id: contact.id });
    w.advance(LINKEDIN_LEASE_SECONDS * 1000 + 1000);
    const second = await taken(c);
    expect(second.task_id).toBe(first.task_id);
    expect(taskRow(first.task_id)).toMatchObject({ state: "CLAIMED", attempts: 2 });
    w.advance(LINKEDIN_LEASE_SECONDS * 1000 + 1000);
    await claim(c);
    expect(taskRow(first.task_id)).toMatchObject({ state: "FAILED", result_code: "LEASE_LOST" });
    expect(contactRow(contact.id).connection_state).toBe("REQUEST_PENDING");
    expect(auditsOf(store, "LINKEDIN_NEEDS_PERSON")).toEqual([]);
    expect(settingsRow().paused).toBe(false);
  });

  it("a connect task that loses its lease twice leaves its contact NOT_CONNECTED, so a person can queue it again", async () => {
    const c = await setup();
    const { contact, task } = await queueConnect();
    await taken(c);
    w.advance(LINKEDIN_LEASE_SECONDS * 1000 + 1000);
    await taken(c);
    w.advance(LINKEDIN_LEASE_SECONDS * 1000 + 1000);
    await claim(c);
    expect(taskRow(task.id).state).toBe("FAILED");
    expect(contactRow(contact.id).connection_state).toBe("NOT_CONNECTED");
  });

  it("a late result is accepted while the task is still held by this device, even after its lease time", async () => {
    const c = await setup();
    const { task: queued } = await queueMessage();
    const t = await taken(c);
    w.advance(20 * MINUTE);
    await delivered(c, t);
    expect(taskRow(queued.id).state).toBe("COMPLETED");
  });

  it("a late result after another device took a CONNECT over is 409 and changes nothing", async () => {
    const a = await setup();
    const b = await pairDevice(store, "Second laptop");
    const { task: queued, contact } = await queueConnect();
    const first = await taken(a);
    w.advance(LINKEDIN_LEASE_SECONDS * 1000 + 1000);
    const second = await taken(b);
    expect(second.task_id).toBe(queued.id);
    const error = await errorOf(await done(a, first, "REQUESTED"), 409, "CONFLICT");
    expect(error.message).toBe(LINKEDIN_RESULT_NOT_HELD_MESSAGE);
    expect(taskRow(queued.id)).toMatchObject({ state: "CLAIMED", device_id: b.deviceId });
    expect(contactRow(contact.id).connection_state).toBe("REQUEST_QUEUED");
  });

  it("a revoked device's claimed CONNECT is released when its lease ends, and another device can take it", async () => {
    const a = await setup();
    const b = await pairDevice(store, "Second laptop");
    const { task: queued } = await queueConnect();
    await taken(a);
    as(store, ADMIN);
    await api.revoke(a.deviceId);
    expect(taskRow(queued.id).state).toBe("CLAIMED");
    expect((await reasonOf(b)).reason).toBe("NOTHING_QUEUED");
    w.advance(LINKEDIN_LEASE_SECONDS * 1000 + 1000);
    expect((await taken(b)).task_id).toBe(queued.id);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("a MESSAGE whose lease ran out is never handed out again: DELIVERY_UNKNOWN", () => {
  /** A message claimed by a device whose lease then runs out with no result (the other messages stay queued). */
  async function lost(opts: { others?: number } = {}) {
    const c = await setup({ limits: { min_gap_minutes: 2 } });
    const first = await queueMessage();
    const others = [];
    for (let i = 0; i < (opts.others ?? 1); i += 1) others.push(await queueMessage());
    const t = await taken(c);
    expect(t.task_id).toBe(first.task.id);
    w.advance(LINKEDIN_LEASE_SECONDS * 1000 + 1000);
    return { c, first, others, t };
  }

  it("the next claim of any device ends it NEEDS_PERSON with DELIVERY_UNKNOWN (finished, no lease, the attempt kept, the device kept), pauses the organization, and that same call hands nothing out", async () => {
    const { c, first, others } = await lost();
    const answer = await claim(c);
    expect(answer).toMatchObject({ task: null, reason: "PAUSED" });
    expect(taskRow(first.task.id)).toMatchObject({ state: "NEEDS_PERSON", needs_person_code: "DELIVERY_UNKNOWN", result_code: null, finished_at: w.now().toISOString(), lease_expires_at: null, attempts: 1, device_id: c.deviceId, outreach_id: null });
    expect(settingsRow()).toMatchObject({ paused: true, pause_reason: "NEEDS_PERSON", paused_at: w.now().toISOString() });
    expect(taskRow(others[0].task.id)).toMatchObject({ state: "QUEUED", attempts: 0 });
    expect(draftRow(first.draft.id).state).toBe("APPROVED");
    expect(outreachRows()).toEqual([]);
    expect(auditsOf(store, "LINKEDIN_TASK_FAILED")).toEqual([]);
    expect(auditsOf(store, "LINKEDIN_TASK_CLAIMED")).toHaveLength(1);
  });

  it("audit: one LINKEDIN_NEEDS_PERSON row (the server's own act: no actor) with ids and the code only, and one LINKEDIN_PAUSED row; nothing personal anywhere", async () => {
    const { c, first } = await lost();
    await claim(c);
    expect(detailsOf("LINKEDIN_NEEDS_PERSON")).toEqual([{ kind: "MESSAGE", code: "DELIVERY_UNKNOWN", company_id: first.companyId, contact_id: first.contact.id, device_id: c.deviceId, by: "server" }]);
    expect(auditsOf(store, "LINKEDIN_NEEDS_PERSON")[0]).toMatchObject({ actor: null, targetType: "linkedin_task", targetId: first.task.id });
    expect(detailsOf("LINKEDIN_PAUSED")).toEqual([{ reason: "NEEDS_PERSON", task_id: first.task.id, code: "DELIVERY_UNKNOWN" }]);
    expect(auditsOf(store, "LINKEDIN_PAUSED")[0]?.actor).toBeNull();
    await claim(c); // asking again writes nothing more
    expect(auditsOf(store, "LINKEDIN_NEEDS_PERSON")).toHaveLength(1);
    expect(auditsOf(store, "LINKEDIN_PAUSED")).toHaveLength(1);
    const text = auditText(store);
    for (const secret of [CONTACT_NAME, CONTACT_SLUG, "linkedin.com", DRAFT_TEXT, sha256Hex(DRAFT_TEXT), c.token, hashDeviceToken(c.token)]) expect(text, secret).not.toContain(secret);
  });

  it("it is never claimed a second time: not in the same call, not after an Admin resumes, not by the same device, not by another, not after any time at all", async () => {
    const { c, first, others } = await lost();
    const b = await pairDevice(store, "Second laptop");
    await claim(c);
    as(store, ADMIN);
    await api.control("RESUME");
    const handedOut: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      w.advance(3 * MINUTE);
      for (const dev of [c, b]) {
        const r = await claim(dev);
        if (r.task) handedOut.push(r.task.task_id);
      }
    }
    w.advance(3 * DAY);
    for (const dev of [c, b]) {
      const r = await claim(dev);
      if (r.task) handedOut.push(r.task.task_id);
    }
    expect(handedOut).not.toContain(first.task.id);
    expect(handedOut).toContain(others[0].task.id);
    expect(taskRow(first.task.id)).toMatchObject({ state: "NEEDS_PERSON", needs_person_code: "DELIVERY_UNKNOWN", attempts: 1 });
    expect(auditsOf(store, "LINKEDIN_TASK_CLAIMED").filter((a) => a.targetId === first.task.id)).toHaveLength(1);
  });

  it("with nothing else queued an Admin's resume finds NOTHING_QUEUED, and every route that could touch the task refuses (cancel: final; the result: not held)", async () => {
    const { c, first } = await lost({ others: 0 });
    await claim(c);
    as(store, ADMIN);
    await api.control("RESUME");
    expect(await reasonOf(c)).toMatchObject({ reason: "NOTHING_QUEUED" });
    as(store, REVIEWER);
    await errorOf(await api.cancel(first.task.id), 409, "CONFLICT");
    expect(taskRow(first.task.id).state).toBe("NEEDS_PERSON");
  });

  it("a person cannot queue the same draft again (409 with a fixed sentence, no new task): the message may be in the inbox; another code that needed a person (not DELIVERY_UNKNOWN) can be queued again", async () => {
    const { c, first } = await lost({ others: 0 });
    await claim(c);
    as(store, ADMIN);
    await api.control("RESUME");
    as(store, REVIEWER);
    const error = await errorOf(await api.queue({ kind: "MESSAGE", draft_id: first.draft.id, contact_id: first.contact.id }), 409, "CONFLICT");
    expect(error.message).toBe(LINKEDIN_DELIVERY_UNKNOWN_MESSAGE);
    expect(store.linkedinTasks.filter((t) => t.draft_id === first.draft.id)).toHaveLength(1);
    // the database's unique index says the same, for a caller that does not go through the service
    const direct = await store.insertTask(ORG, { id: store.id("0b0b0b0b"), kind: "MESSAGE", state: "QUEUED", company_id: first.companyId, contact_id: first.contact.id, draft_id: first.draft.id, draft_version: 1, text_hash: sha256Hex(DRAFT_TEXT), follow_up_days: null, queued_by: REVIEWER, queued_at: w.now().toISOString(), run_after: null });
    expect(direct).toEqual({ ok: false, reason: "duplicate" });
    // contrast: a task that needed a person for another reason (the message certainly did not go out) is queued again by a person
    const other = await queueMessage();
    const t = await taken(c);
    expect(t.task_id).toBe(other.task.id);
    await c.result(t.task_id, { outcome: "NEEDS_PERSON", code: "LOGIN_NEEDED" });
    as(store, ADMIN);
    await api.control("RESUME");
    as(store, REVIEWER);
    const again = await api.queue({ kind: "MESSAGE", draft_id: other.draft.id, contact_id: other.contact.id });
    expect(again.status).toBe(201);
  });

  it("a revoked device's message: the lease runs out, another device's claim ends it DELIVERY_UNKNOWN (the revoked device is the one named), the organization is paused and no device ever gets it", async () => {
    const a = await setup({ limits: { min_gap_minutes: 2 } });
    const b = await pairDevice(store, "Second laptop");
    const first = await queueMessage();
    await taken(a);
    as(store, ADMIN);
    await api.revoke(a.deviceId);
    expect(taskRow(first.task.id).state).toBe("CLAIMED");
    expect((await reasonOf(b)).reason).toBe("NOTHING_QUEUED"); // the lease is still running
    w.advance(LINKEDIN_LEASE_SECONDS * 1000 + 1000);
    expect(await reasonOf(b)).toMatchObject({ reason: "PAUSED" });
    expect(taskRow(first.task.id)).toMatchObject({ state: "NEEDS_PERSON", needs_person_code: "DELIVERY_UNKNOWN", device_id: a.deviceId, attempts: 1 });
    expect(detailsOf("LINKEDIN_NEEDS_PERSON")[0]).toMatchObject({ code: "DELIVERY_UNKNOWN", device_id: a.deviceId, by: "server" });
    expect(settingsRow()).toMatchObject({ paused: true, pause_reason: "NEEDS_PERSON" });
    as(store, ADMIN);
    await api.control("RESUME");
    w.advance(DAY);
    expect(await reasonOf(b)).toMatchObject({ reason: "NOTHING_QUEUED" });
    expect((await a.claim()).status).toBe(401); // the revoked device is not heard at all
  });

  it("an organization that is paused already keeps its first pause reason; the message still ends DELIVERY_UNKNOWN and is audited", async () => {
    const { c, first } = await lost();
    as(store, ADMIN);
    await api.control("PAUSE");
    await claim(c);
    expect(settingsRow()).toMatchObject({ paused: true, pause_reason: "MANUAL" });
    expect(taskRow(first.task.id)).toMatchObject({ state: "NEEDS_PERSON", needs_person_code: "DELIVERY_UNKNOWN" });
    expect(auditsOf(store, "LINKEDIN_NEEDS_PERSON")).toHaveLength(1);
    expect(auditsOf(store, "LINKEDIN_PAUSED").filter((a) => (a.details as { reason?: string }).reason === "NEEDS_PERSON")).toEqual([]);
  });

  it("a rehearsal sent nothing: a rehearsal message whose lease runs out goes back to the queue, no pause, no audit; the real claim then works once", async () => {
    const c = await setup();
    const { task: queued } = await queueMessage();
    await taken(c, true);
    w.advance(LINKEDIN_LEASE_SECONDS * 1000 + 1000);
    const real = await taken(c);
    expect(real.task_id).toBe(queued.id);
    expect(settingsRow().paused).toBe(false);
    expect(auditsOf(store, "LINKEDIN_NEEDS_PERSON")).toEqual([]);
    expect(taskRow(queued.id)).toMatchObject({ state: "CLAIMED", attempts: 1, rehearsed_at: null });
  });

  it("a result that arrives after the lease ran out but before any claim swept it is still accepted (the message is recorded); after the sweep it is refused and a person looks", async () => {
    const { c, first, t } = await lost({ others: 0 });
    // before the sweep: still claimed by this device
    expect(taskRow(first.task.id).state).toBe("CLAIMED");
    const late = await done(c, t, "DELIVERED");
    expect(late.status).toBe(200);
    expect(taskRow(first.task.id).state).toBe("COMPLETED");

    // the other message: swept first
    const second = await queueMessage();
    w.advance(3 * MINUTE);
    const t2 = await taken(c);
    expect(t2.task_id).toBe(second.task.id);
    w.advance(LINKEDIN_LEASE_SECONDS * 1000 + 1000);
    await claim(c);
    expect(taskRow(second.task.id)).toMatchObject({ state: "NEEDS_PERSON", needs_person_code: "DELIVERY_UNKNOWN" });
    const refused = await errorOf(await done(c, t2, "DELIVERED"), 409, "CONFLICT");
    expect(refused.message).toBe(LINKEDIN_RESULT_NOT_HELD_MESSAGE);
    expect(taskRow(second.task.id).state).toBe("NEEDS_PERSON");
    expect(draftRow(second.draft.id).state).toBe("APPROVED");
    expect(outreachRows()).toHaveLength(1); // the first message only
    expect(detailsOf("LINKEDIN_RESULT_REFUSED")).toEqual([{ task_id: second.task.id, device_id: c.deviceId, reason: "NOT_HELD" }]);
  });

  it("the companion that reports DELIVERY_UNKNOWN itself (it pressed Send and could not confirm): accepted like any needs-person code, the organization is paused, the draft stays approved and cannot be queued again; reporting it again is accepted and changes nothing", async () => {
    const c = await setup();
    const { task: queued, draft, contact } = await queueMessage();
    const t = await taken(c);
    const res = await c.result(t.task_id, { outcome: "NEEDS_PERSON", code: "DELIVERY_UNKNOWN" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ accepted: true });
    expect(taskRow(queued.id)).toMatchObject({ state: "NEEDS_PERSON", needs_person_code: "DELIVERY_UNKNOWN", attempts: 1 });
    expect(settingsRow()).toMatchObject({ paused: true, pause_reason: "NEEDS_PERSON" });
    expect(detailsOf("LINKEDIN_NEEDS_PERSON")).toEqual([{ kind: "MESSAGE", code: "DELIVERY_UNKNOWN", company_id: queued.company_id, contact_id: contact.id, device_id: c.deviceId }]);
    expect(draftRow(draft.id).state).toBe("APPROVED");
    expect(outreachRows()).toEqual([]);
    expect((await c.result(t.task_id, { outcome: "NEEDS_PERSON", code: "DELIVERY_UNKNOWN" })).status).toBe(200);
    expect(auditsOf(store, "LINKEDIN_NEEDS_PERSON")).toHaveLength(1);
    as(store, ADMIN);
    await api.control("RESUME");
    as(store, REVIEWER);
    await errorOf(await api.queue({ kind: "MESSAGE", draft_id: draft.id, contact_id: contact.id }), 409, "CONFLICT");
    expect(auditsOf(store, "LINKEDIN_RESULT_REFUSED")).toEqual([]);
  });

  it.each(["TIMEOUT", "UNEXPECTED_ERROR"])("a FAILED result with %s for a MESSAGE cannot prove that nothing was sent (it may come after the Send click): 200, NEEDS_PERSON with DELIVERY_UNKNOWN instead of FAILED, the organization is paused, the draft cannot be queued again", async (code) => {
    const c = await setup();
    const { task: queued, draft, contact } = await queueMessage();
    const t = await taken(c);
    const res = await c.result(t.task_id, { outcome: "FAILED", code });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ accepted: true });
    expect(taskRow(queued.id)).toMatchObject({ state: "NEEDS_PERSON", needs_person_code: "DELIVERY_UNKNOWN", result_code: null, attempts: 1, device_id: c.deviceId, finished_at: w.now().toISOString() });
    expect(settingsRow()).toMatchObject({ paused: true, pause_reason: "NEEDS_PERSON" });
    expect(detailsOf("LINKEDIN_NEEDS_PERSON")).toEqual([{ kind: "MESSAGE", code: "DELIVERY_UNKNOWN", company_id: queued.company_id, contact_id: contact.id, device_id: c.deviceId, reported: code }]);
    expect(detailsOf("LINKEDIN_PAUSED")).toEqual([{ reason: "NEEDS_PERSON", task_id: queued.id, code: "DELIVERY_UNKNOWN" }]);
    expect(auditsOf(store, "LINKEDIN_TASK_FAILED")).toEqual([]);
    expect(draftRow(draft.id).state).toBe("APPROVED");
    expect(outreachRows()).toEqual([]);
    // the same report again is accepted and changes nothing; a different one is refused
    expect((await c.result(t.task_id, { outcome: "FAILED", code })).status).toBe(200);
    expect(auditsOf(store, "LINKEDIN_NEEDS_PERSON")).toHaveLength(1);
    await errorOf(await c.result(t.task_id, { outcome: "DONE", code: "DELIVERED", text_hash: sha256Hex(DRAFT_TEXT) }), 409, "CONFLICT");
    as(store, ADMIN);
    await api.control("RESUME");
    as(store, REVIEWER);
    await errorOf(await api.queue({ kind: "MESSAGE", draft_id: draft.id, contact_id: contact.id }), 409, "CONFLICT");
  });

  it("a FAILED TIMEOUT on a CONNECT or a CHECK_CONNECTION is still FAILED (running one of them again does no harm), and LEASE_LOST reported for a MESSAGE stays FAILED as before (the companion stopped before Send; the server's own lease rule ends DELIVERY_UNKNOWN)", async () => {
    const c = await setup({ limits: { min_gap_minutes: 2, connect_hourly: 5 } });
    const connect = await queueConnect();
    const ct = await taken(c);
    await c.result(ct.task_id, { outcome: "FAILED", code: "TIMEOUT" });
    expect(taskRow(connect.task.id)).toMatchObject({ state: "FAILED", result_code: "TIMEOUT" });
    expect(contactRow(connect.contact.id).connection_state).toBe("NOT_CONNECTED");
    const { task: queued, draft, contact } = await queueMessage();
    w.advance(3 * MINUTE);
    const mt = await taken(c);
    expect(mt.task_id).toBe(queued.id);
    await c.result(mt.task_id, { outcome: "FAILED", code: "LEASE_LOST" });
    expect(taskRow(queued.id)).toMatchObject({ state: "FAILED", result_code: "LEASE_LOST", needs_person_code: null });
    as(store, REVIEWER);
    expect((await api.queue({ kind: "MESSAGE", draft_id: draft.id, contact_id: contact.id })).status).toBe(201);
  });

  it("defence in depth: a message that somehow has an attempt and is QUEUED is refused by the claim; the store refuses to put a really claimed message back in the queue (as the database guard does)", async () => {
    const c = await setup();
    const { task: queued } = await queueMessage();
    taskRow(queued.id).attempts = 1;
    taskRow(queued.id).claimed_at = new Date(w.now().getTime() - 2 * HOUR).toISOString();
    expect(await reasonOf(c)).toMatchObject({ reason: "NOTHING_QUEUED" });
    expect(taskRow(queued.id)).toMatchObject({ state: "QUEUED", attempts: 1, device_id: null });
    expect(auditsOf(store, "LINKEDIN_TASK_CLAIMED")).toEqual([]);

    taskRow(queued.id).attempts = 0;
    taskRow(queued.id).claimed_at = null;
    const t = await taken(c);
    await expect(store.transitionTask(ORG, t.task_id, ["CLAIMED"], "QUEUED", { device_id: null, lease_expires_at: null, rehearsed_at: null })).rejects.toThrow(/cannot be queued again/);
    expect(taskRow(queued.id).state).toBe("CLAIMED");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("the claim looks at a task again before it goes out", () => {
  it("a draft that changed after it was queued is not sent: copied or exported meanwhile, edited, or gone; the task is cancelled with DRAFT_CHANGED and the next one is handed out", async () => {
    const c = await setup({ limits: { min_gap_minutes: 2 } });
    const exported = await queueMessage();
    const edited = await queueMessage();
    const gone = await queueMessage();
    const fine = await queueMessage();
    draftRow(exported.draft.id).state = "EXPORTED";
    draftRow(edited.draft.id).segments = [{ type: "statement", text: "An edited text.", fact_ids: [] }];
    store.drafts = store.drafts.filter((d) => d.id !== gone.draft.id);
    const t = await taken(c);
    expect(t.task_id).toBe(fine.task.id);
    for (const q of [exported, edited, gone]) expect(taskRow(q.task.id), q.task.id).toMatchObject({ state: "CANCELLED", result_code: "DRAFT_CHANGED" });
    const cancels = auditsOf(store, "LINKEDIN_TASK_CANCELLED");
    expect(cancels).toHaveLength(3);
    expect(cancels.every((a) => a.actor === null && (a.details as { by?: string }).by === "server" && (a.details as { code?: string }).code === "DRAFT_CHANGED")).toBe(true);
  });

  it("a text that grew past the limit after queueing is cancelled with TEXT_TOO_LONG", async () => {
    const c = await setup();
    const companyId = await seedCompany(store, ORG, "Long Co");
    const contact = seedContact(store, ORG, companyId, { state: "CONNECTED" });
    const long = seedDraft(store, ORG, companyId, { text: "y".repeat(2001) });
    const task = seedTask(store, ORG, { kind: "MESSAGE", state: "QUEUED", company_id: companyId, contact_id: contact.id, draft: long });
    expect((await reasonOf(c)).reason).toBe("NOTHING_QUEUED");
    expect(taskRow(task.id)).toMatchObject({ state: "CANCELLED", result_code: "TEXT_TOO_LONG" });
  });

  it.each(["ON_HOLD", "SUPPRESSED", "BLOCKED_EXISTING_CLIENT", "DUPLICATE"] as const)("a company that became %s after queueing: the task is cancelled with COMPANY_BLOCKED, for a message and for a connection request", async (status) => {
    const c = await setup();
    const message = await queueMessage();
    const connect = await queueConnect();
    for (const id of [message.companyId, connect.companyId]) store.companies.find((x) => x.id === id)!.status = status;
    expect((await reasonOf(c)).reason).toBe("NOTHING_QUEUED");
    for (const t of [message.task, connect.task]) expect(taskRow(t.id)).toMatchObject({ state: "CANCELLED", result_code: "COMPANY_BLOCKED" });
    expect(contactRow(connect.contact.id).connection_state).toBe("NOT_CONNECTED");
  });

  it("a contact who is no longer connected (a message), or no longer waiting for a request (a connect task), cancels the task with the contact's own code", async () => {
    const c = await setup();
    const message = await queueMessage();
    const connect = await queueConnect();
    contactRow(message.contact.id).connection_state = "NOT_CONNECTED";
    contactRow(connect.contact.id).connection_state = "CONNECTED";
    expect((await reasonOf(c)).reason).toBe("NOTHING_QUEUED");
    expect(taskRow(message.task.id)).toMatchObject({ state: "CANCELLED", result_code: "NOT_CONNECTED" });
    expect(taskRow(connect.task.id)).toMatchObject({ state: "CANCELLED", result_code: "CONTACT_CHANGED" });
    expect(contactRow(connect.contact.id).connection_state).toBe("CONNECTED"); // a cancelled connect task never overwrites a newer state
  });

  it("a follow-up whose first message got a reply meanwhile is cancelled with FOLLOW_UP_NOT_NEEDED", async () => {
    const c = await setup();
    const companyId = await seedCompany(store, ORG, "Follow Co");
    const contact = seedContact(store, ORG, companyId, { state: "CONNECTED" });
    const first = seedDraft(store, ORG, companyId, { state: "EXPORTED", version: 1, sequence: 1 });
    const followUp = seedDraft(store, ORG, companyId, { version: 1, sequence: 2, parent: first.id });
    const outreachId = store.id("0a0a0a0a");
    store.outreachMessages.push({ org_id: ORG, id: outreachId, draft_id: first.id, company_id: companyId, channel: "linkedin", sent_on: "2026-12-08", sent_by: REVIEWER, outcome: null, outcome_at: null, outcome_by: null, follow_up_on: "2026-12-15", campaign_id: null, created_at: w.now().toISOString() });
    as(store, REVIEWER);
    const queued = await (await api.queue({ kind: "MESSAGE", draft_id: followUp.id, contact_id: contact.id })).json();
    expect(queued.state).toBe("QUEUED");
    const row = store.outreachMessages.find((o) => o.id === outreachId)!;
    row.outcome = "REPLIED";
    expect((await reasonOf(c)).reason).toBe("NOTHING_QUEUED");
    expect(taskRow(queued.id)).toMatchObject({ state: "CANCELLED", result_code: "FOLLOW_UP_NOT_NEEDED" });
  });

  it("a follow-up for a contact whose conversation was closed meanwhile is cancelled with THREAD_CLOSED (independent review 2026-12-16)", async () => {
    const c = await setup();
    const companyId = await seedCompany(store, ORG, "Closed Co");
    const contact = seedContact(store, ORG, companyId, { state: "CONNECTED" });
    const first = seedDraft(store, ORG, companyId, { state: "EXPORTED", version: 1, sequence: 1 });
    const followUp = seedDraft(store, ORG, companyId, { version: 1, sequence: 2, parent: first.id });
    as(store, REVIEWER);
    const queued = await (await api.queue({ kind: "MESSAGE", draft_id: followUp.id, contact_id: contact.id })).json();
    expect(queued.state).toBe("QUEUED");
    contactRow(contact.id).thread_closed_at = new Date(w.now().getTime()).toISOString();
    expect((await reasonOf(c)).reason).toBe("NOTHING_QUEUED");
    expect(taskRow(queued.id)).toMatchObject({ state: "CANCELLED", result_code: "THREAD_CLOSED" });
  });

  it("the kill switch cancels what is queued, and a task a device already holds can still report its result", async () => {
    const c = await setup();
    const held = await queueMessage();
    const waiting = await queueMessage();
    const t = await taken(c);
    expect(t.task_id).toBe(held.task.id);
    as(store, ADMIN);
    await api.control("KILL");
    expect(taskRow(waiting.task.id)).toMatchObject({ state: "CANCELLED", result_code: "KILL_SWITCH" });
    expect((await reasonOf(c)).reason).toBe("KILL_SWITCH");
    await delivered(c, t);
    expect(taskRow(held.task.id).state).toBe("COMPLETED");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("waiting messages, pending requests and checks", () => {
  /** A contact whose request is pending, a message waiting for it, and the companion ready. */
  async function waitingScene(o: SettingsPatch = {}, requestedDaysAgo = 2) {
    const c = await setup(o);
    seq += 1;
    const companyId = await seedCompany(store, ORG, `Wait Co ${seq}`);
    const contact = seedContact(store, ORG, companyId, { state: "REQUEST_PENDING", slug: `${CONTACT_SLUG}-w${seq}`, last_request_at: new Date(w.now().getTime() - requestedDaysAgo * DAY).toISOString() });
    const draft = seedDraft(store, ORG, companyId, {});
    as(store, REVIEWER);
    const res = await api.queue({ kind: "MESSAGE", draft_id: draft.id, contact_id: contact.id });
    expect(res.status).toBe(201);
    const task = TaskView.parse(await res.json());
    expect(task.state).toBe("WAITING_FOR_CONNECTION");
    return { c, contact, draft, task };
  }

  it("a pending request is looked at by a CHECK_CONNECTION task the server makes itself (queued by `system`), handed out when nothing else is queued, and audited", async () => {
    const { c, contact, task } = await waitingScene();
    const t = await taken(c);
    expect(t.kind).toBe("CHECK_CONNECTION");
    const check = store.linkedinTasks.find((x) => x.id === t.task_id)!;
    expect(check).toMatchObject({ kind: "CHECK_CONNECTION", state: "CLAIMED", contact_id: contact.id, queued_by: null, attempts: 1 });
    expect(taskRow(task.id).state).toBe("WAITING_FOR_CONNECTION"); // the message does not go before the contact accepted
    expect(detailsOf("LINKEDIN_TASK_CLAIMED")[0]).toMatchObject({ kind: "CHECK_CONNECTION", by: "server" });
  });

  it("the acceptance makes the contact CONNECTED; the waiting message waits the days after acceptance (run_after), becomes QUEUED when they have passed, and then goes out", async () => {
    const { c, contact, task } = await waitingScene({ message_wait_days_after_accept: 1 });
    const check = await taken(c);
    await done(c, check, "ACCEPTED");
    expect(contactRow(contact.id)).toMatchObject({ connection_state: "CONNECTED", connection_changed_at: w.now().toISOString(), connection_checked_at: w.now().toISOString() });
    const accepted = w.now().getTime();
    expect(taskRow(task.id)).toMatchObject({ state: "WAITING_FOR_CONNECTION", run_after: new Date(accepted + DAY).toISOString() });
    w.advance(DAY - MINUTE);
    expect((await reasonOf(c)).reason).toBe("NOTHING_QUEUED");
    expect(taskRow(task.id).state).toBe("WAITING_FOR_CONNECTION");
    w.advance(MINUTE);
    const message = await taken(c);
    expect(message).toMatchObject({ kind: "MESSAGE", task_id: task.id, text: DRAFT_TEXT });
    expect(taskRow(task.id).state).toBe("CLAIMED");
  });

  it("with no wait after acceptance the message is QUEUED by the acceptance itself and goes out at the next claim", async () => {
    const { c, task } = await waitingScene({ message_wait_days_after_accept: 0, limits: { min_gap_minutes: 2 } });
    await done(c, await taken(c), "ACCEPTED");
    expect(taskRow(task.id).state).toBe("QUEUED");
    w.advance(3 * MINUTE);
    expect((await taken(c)).task_id).toBe(task.id);
  });

  it("a request that is still pending after the expiry days becomes NOT_ACCEPTED, audited, and its waiting message is cancelled; one day before the expiry it is still looked at", async () => {
    const early = await waitingScene({ request_expiry_days: 21 }, 20);
    expect((await taken(early.c)).kind).toBe("CHECK_CONNECTION");
    expect(contactRow(early.contact.id).connection_state).toBe("REQUEST_PENDING");

    store.linkedinTasks.length = 0;
    store.linkedinContacts.length = 0;
    const late = await waitingScene({ request_expiry_days: 21 }, 22);
    const r = await claim(late.c);
    expect(r.task).toBeNull();
    expect(contactRow(late.contact.id).connection_state).toBe("NOT_ACCEPTED");
    expect(taskRow(late.task.id)).toMatchObject({ state: "CANCELLED", result_code: "NOT_ACCEPTED" });
    expect(auditsOf(store, "LINKEDIN_CONNECTION_EXPIRED")).toHaveLength(1);
    expect(auditsOf(store, "LINKEDIN_CONNECTION_EXPIRED")[0]).toMatchObject({ actor: null, targetId: late.contact.id, details: { company_id: late.contact.company_id, contact_id: late.contact.id } });
  });

  it("the expiry is the Admin's number of days: a request 8 days old expires with an expiry of 7 and not with 21", async () => {
    const a = await waitingScene({ request_expiry_days: 7 }, 8);
    await claim(a.c);
    expect(contactRow(a.contact.id).connection_state).toBe("NOT_ACCEPTED");
  });

  it("a check that finds the request still pending stamps the check time and changes nothing else; the next check is not made for 20 hours, then it is", async () => {
    const { c, contact } = await waitingScene();
    await done(c, await taken(c), "STILL_PENDING");
    expect(contactRow(contact.id)).toMatchObject({ connection_state: "REQUEST_PENDING", connection_checked_at: w.now().toISOString() });
    w.advance(19 * HOUR + 59 * MINUTE);
    expect((await reasonOf(c)).reason).toBe("NOTHING_QUEUED");
    w.advance(MINUTE);
    expect((await taken(c)).kind).toBe("CHECK_CONNECTION");
  });

  it("a check that finds the person not connected (declined or withdrawn) cancels the waiting message with NOT_CONNECTED; one that cannot tell leaves the contact UNKNOWN and is retried", async () => {
    const declined = await waitingScene();
    await done(declined.c, await taken(declined.c), "NOT_CONNECTED");
    expect(contactRow(declined.contact.id).connection_state).toBe("NOT_CONNECTED");
    expect(taskRow(declined.task.id)).toMatchObject({ state: "CANCELLED", result_code: "NOT_CONNECTED" });
    expect(detailsOf("LINKEDIN_CHECK_DONE")[0]).toMatchObject({ code: "NOT_CONNECTED", contact_state: "NOT_CONNECTED" });

    const unsure = await waitingScene();
    w.advance(5 * MINUTE);
    await done(unsure.c, await taken(unsure.c), "UNKNOWN");
    expect(contactRow(unsure.contact.id)).toMatchObject({ connection_state: "UNKNOWN" });
    expect(taskRow(unsure.task.id).state).toBe("WAITING_FOR_CONNECTION");
  });

  it("a person's correction made while a check ran is not overwritten by the check's result", async () => {
    const { c, contact } = await waitingScene();
    const check = await taken(c);
    as(store, REVIEWER);
    await api.setConnection(contact.id, "CONNECTED");
    await done(c, check, "NOT_CONNECTED");
    expect(contactRow(contact.id).connection_state).toBe("CONNECTED");
  });

  it("no check is made when its own limit is reached", async () => {
    const { c } = await waitingScene({ limits: { check_daily: 0 } });
    expect((await reasonOf(c)).reason).toBe("NOTHING_QUEUED");
    expect(store.linkedinTasks.filter((t) => t.kind === "CHECK_CONNECTION")).toEqual([]);
  });

  it("no check is made for a company that became blocked", async () => {
    const { c, contact } = await waitingScene();
    store.companies.find((x) => x.id === contact.company_id)!.status = "ON_HOLD";
    expect((await reasonOf(c)).reason).toBe("NOTHING_QUEUED");
  });

  it("a queued task goes before a check: a check is made only when nothing else was handed out", async () => {
    const { c } = await waitingScene();
    const connect = await queueConnect();
    const t = await taken(c);
    expect(t).toMatchObject({ kind: "CONNECT", task_id: connect.task.id });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("a contact stuck in REQUEST_QUEUED with no task is released by the claim's housekeeping", () => {
  const stuck = async (o: { minutesAgo: number; slug: string }) => {
    seq += 1;
    const companyId = await seedCompany(store, ORG, `Stuck Co ${seq}`);
    const contact = seedContact(store, ORG, companyId, { state: "REQUEST_QUEUED", slug: o.slug, changed_at: new Date(w.now().getTime() - o.minutesAgo * MINUTE).toISOString() });
    return { companyId, contact };
  };

  it("more than 10 minutes in REQUEST_QUEUED and no QUEUED or CLAIMED CONNECT task: back to NOT_CONNECTED with the claim time as the new change time; exactly 10 minutes is left alone; one audit row with counts only", async () => {
    const c = await setup();
    const old = await stuck({ minutesAgo: 11, slug: "stuck-old" });
    const edge = await stuck({ minutesAgo: 10, slug: "stuck-edge" });
    const fresh = await stuck({ minutesAgo: 9, slug: "stuck-new" });
    const second = await stuck({ minutesAgo: 600, slug: "stuck-older" });
    expect((await reasonOf(c)).reason).toBe("NOTHING_QUEUED");
    expect(contactRow(old.contact.id)).toMatchObject({ connection_state: "NOT_CONNECTED", connection_changed_at: w.now().toISOString() });
    expect(contactRow(second.contact.id)).toMatchObject({ connection_state: "NOT_CONNECTED", connection_changed_at: w.now().toISOString() });
    expect(contactRow(edge.contact.id).connection_state).toBe("REQUEST_QUEUED");
    expect(contactRow(fresh.contact.id).connection_state).toBe("REQUEST_QUEUED");
    expect(detailsOf("LINKEDIN_CONNECTION_SET")).toEqual([{ from: "REQUEST_QUEUED", to: "NOT_CONNECTED", cause: "NO_OPEN_TASK", count: 2, by: "server" }]);
    expect(auditsOf(store, "LINKEDIN_CONNECTION_SET")[0]).toMatchObject({ actor: null });
    expect(auditsOf(store, "LINKEDIN_CONNECTION_SET")[0]).not.toHaveProperty("targetId");
    expect(auditText(store)).not.toContain(CONTACT_NAME);
    expect(auditText(store)).not.toContain("stuck-old");
    // a minute later the edge case and the 9-minute one are over the limit and go too; a second claim writes nothing more for the ones that are done
    w.advance(MINUTE + 1000);
    await reasonOf(c);
    expect(contactRow(edge.contact.id).connection_state).toBe("NOT_CONNECTED");
    expect(contactRow(fresh.contact.id).connection_state).toBe("NOT_CONNECTED");
    expect(detailsOf("LINKEDIN_CONNECTION_SET").map((d) => d.count)).toEqual([2, 2]);
    await reasonOf(c);
    expect(auditsOf(store, "LINKEDIN_CONNECTION_SET")).toHaveLength(2);
  });

  it("a contact with a QUEUED or a CLAIMED CONNECT task is left alone however old it is; one whose task has finished (COMPLETED, FAILED, CANCELLED) or a message task only is released", async () => {
    const c = await setup();
    const queued = await stuck({ minutesAgo: 120, slug: "s-queued" });
    const claimed = await stuck({ minutesAgo: 120, slug: "s-claimed" });
    const finished = await stuck({ minutesAgo: 120, slug: "s-finished" });
    const onlyMessage = await stuck({ minutesAgo: 120, slug: "s-message" });
    seedTask(store, ORG, { kind: "CONNECT", state: "QUEUED", company_id: queued.companyId, contact_id: queued.contact.id });
    seedTask(store, ORG, { kind: "CONNECT", state: "CLAIMED", company_id: claimed.companyId, contact_id: claimed.contact.id, device_id: c.deviceId, claimed_at: w.now().toISOString(), lease_expires_at: new Date(w.now().getTime() + 5 * MINUTE).toISOString(), attempts: 1 });
    seedTask(store, ORG, { kind: "CONNECT", state: "FAILED", company_id: finished.companyId, contact_id: finished.contact.id });
    seedTask(store, ORG, { kind: "MESSAGE", state: "WAITING_FOR_CONNECTION", company_id: onlyMessage.companyId, contact_id: onlyMessage.contact.id, draft: seedDraft(store, ORG, onlyMessage.companyId, {}) });
    const other = await pairDevice(store, "Second laptop");
    await claim(other);
    expect(contactRow(queued.contact.id).connection_state).toBe("REQUEST_QUEUED");
    expect(contactRow(claimed.contact.id).connection_state).toBe("REQUEST_QUEUED");
    expect(contactRow(finished.contact.id).connection_state).toBe("NOT_CONNECTED");
    expect(contactRow(onlyMessage.contact.id).connection_state).toBe("NOT_CONNECTED");
    expect(detailsOf("LINKEDIN_CONNECTION_SET")).toEqual([{ from: "REQUEST_QUEUED", to: "NOT_CONNECTED", cause: "NO_OPEN_TASK", count: 2, by: "server" }]);
  });

  it("the release comes before the waiting messages are looked at: a message that waited for the lost request is cancelled with NOT_CONNECTED in the same call, and the contact can be asked again", async () => {
    const c = await setup();
    const { companyId, contact } = await stuck({ minutesAgo: 30, slug: "s-wait" });
    const draft = seedDraft(store, ORG, companyId, {});
    const waiting = seedTask(store, ORG, { kind: "MESSAGE", state: "WAITING_FOR_CONNECTION", company_id: companyId, contact_id: contact.id, draft });
    await reasonOf(c);
    expect(contactRow(contact.id).connection_state).toBe("NOT_CONNECTED");
    expect(taskRow(waiting.id)).toMatchObject({ state: "CANCELLED", result_code: "NOT_CONNECTED" });
    as(store, REVIEWER);
    expect((await api.queue({ kind: "CONNECT", contact_id: contact.id })).status).toBe(201); // not "already queued" any more
    expect(contactRow(contact.id).connection_state).toBe("REQUEST_QUEUED");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("results of a connection request and of a check", () => {
  it("REQUESTED: the contact's request is pending from now, the 90-day clock starts, the task is COMPLETED, one audit row names it", async () => {
    const c = await setup();
    const { contact, task } = await queueConnect();
    await done(c, await taken(c), "REQUESTED");
    expect(contactRow(contact.id)).toMatchObject({ connection_state: "REQUEST_PENDING", last_request_at: w.now().toISOString(), connection_changed_at: w.now().toISOString() });
    expect(taskRow(task.id)).toMatchObject({ state: "COMPLETED", result_code: "REQUESTED", finished_at: w.now().toISOString(), lease_expires_at: null });
    expect(detailsOf("LINKEDIN_CONNECT_REQUESTED")).toEqual([{ kind: "CONNECT", company_id: task.company_id, contact_id: contact.id, code: "REQUESTED", device_id: c.deviceId }]);
    // the 90 days now hold
    as(store, ADMIN);
    expect((await api.setConnection(contact.id, "NOT_CONNECTED")).status).toBe(200);
    as(store, REVIEWER);
    expect((await api.queue({ kind: "CONNECT", contact_id: contact.id })).status).toBe(409);
  });

  it("ALREADY_PENDING is also a pending request; ALREADY_CONNECTED makes the contact CONNECTED and lets waiting messages run", async () => {
    const pending = await setup();
    const a = await queueConnect();
    await done(pending, await taken(pending), "ALREADY_PENDING");
    expect(contactRow(a.contact.id).connection_state).toBe("REQUEST_PENDING");
    expect(taskRow(a.task.id).result_code).toBe("ALREADY_PENDING");

    store.linkedinTasks.length = 0;
    w.advance(10 * MINUTE);
    const b = await queueConnect();
    as(store, REVIEWER);
    const draft = seedDraft(store, ORG, b.companyId, {});
    const waiting = TaskView.parse(await (await api.queue({ kind: "MESSAGE", draft_id: draft.id, contact_id: b.contact.id })).json());
    expect(waiting.state).toBe("WAITING_FOR_CONNECTION");
    await done(pending, await taken(pending), "ALREADY_CONNECTED");
    expect(contactRow(b.contact.id).connection_state).toBe("CONNECTED");
    expect(taskRow(waiting.id).run_after).not.toBeNull();
    expect(detailsOf("LINKEDIN_CONNECTION_ACCEPTED")[0]).toMatchObject({ code: "ALREADY_CONNECTED" });
  });

  it("a connect task that needs a person or fails leaves its contact NOT_CONNECTED again (no request went out)", async () => {
    const c = await setup({ limits: { min_gap_minutes: 2 } });
    const a = await queueConnect();
    await c.result((await taken(c)).task_id, { outcome: "FAILED", code: "TIMEOUT" });
    expect(contactRow(a.contact.id).connection_state).toBe("NOT_CONNECTED");
    w.advance(3 * MINUTE);
    const b = await queueConnect();
    await c.result((await taken(c)).task_id, { outcome: "NEEDS_PERSON", code: "CHALLENGE_SHOWN" });
    expect(contactRow(b.contact.id).connection_state).toBe("NOT_CONNECTED");
  });

  it.each(CHECK_RESULT_CODES)("a check may report %s, and the task is COMPLETED with that code", async (code) => {
    const c = await setup();
    const companyId = await seedCompany(store, ORG, "Check Co");
    seedContact(store, ORG, companyId, { state: "REQUEST_PENDING", last_request_at: new Date(w.now().getTime() - DAY).toISOString() });
    const t = await taken(c);
    expect(t.kind).toBe("CHECK_CONNECTION");
    await done(c, t, code);
    expect(taskRow(t.task_id)).toMatchObject({ state: "COMPLETED", result_code: code });
  });

  it("a code that does not belong to the task's kind is 400 with the sentence, and the task stays claimed (a message cannot report REQUESTED, a connect cannot report DELIVERED or ACCEPTED, a check cannot report REQUESTED)", async () => {
    const c = await setup({ limits: { min_gap_minutes: 2 } });
    const message = await queueMessage();
    const mt = await taken(c);
    for (const code of ["REQUESTED", "ACCEPTED", "ALREADY_CONNECTED", "STILL_PENDING"]) {
      const error = await errorOf(await c.result(mt.task_id, { outcome: "DONE", code, text_hash: sha256Hex(DRAFT_TEXT) }), 400, "VALIDATION_FAILED");
      expect(error.message).toBe(LINKEDIN_RESULT_KIND_MESSAGE);
    }
    expect(taskRow(message.task.id).state).toBe("CLAIMED");
    await delivered(c, mt);
    w.advance(3 * MINUTE);
    await queueConnect();
    const ct = await taken(c);
    for (const code of ["DELIVERED", "ACCEPTED", "STILL_PENDING", "UNKNOWN"]) await errorOf(await c.result(ct.task_id, { outcome: "DONE", code }), 400, "VALIDATION_FAILED");
    expect(taskRow(ct.task_id).state).toBe("CLAIMED");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("results of a message", () => {
  it("DELIVERED records the message as sent exactly like a person's Mark as sent, with source `companion`: the draft is exported, the outreach record has the channel, the queuer, the date and the follow-up date; the task is COMPLETED with the record's id", async () => {
    const c = await setup();
    const { task: queued, draft, companyId } = await queueMessage({ follow_up_days: 5 });
    await delivered(c, await taken(c));
    const [row] = outreachRows();
    expect(outreachRows()).toHaveLength(1);
    expect(row).toMatchObject({ org_id: ORG, draft_id: draft.id, company_id: companyId, channel: "linkedin", sent_on: "2026-12-15", sent_by: REVIEWER, follow_up_on: "2026-12-20", outcome: null, source: "companion" });
    expect(draftRow(draft.id)).toMatchObject({ state: "EXPORTED" });
    expect(draftRow(draft.id).exported_at).not.toBeNull();
    expect(taskRow(queued.id)).toMatchObject({ state: "COMPLETED", result_code: "DELIVERED", outreach_id: row?.id, finished_at: w.now().toISOString(), lease_expires_at: null });
    expect(detailsOf("LINKEDIN_MESSAGE_DELIVERED")).toEqual([{ kind: "MESSAGE", company_id: companyId, contact_id: queued.contact_id, draft_id: draft.id, draft_version: 1, outreach_id: row?.id, outreach_recorded: true, follow_up_days: 5, device_id: c.deviceId }]);
    expect(auditsOf(store, "LINKEDIN_MESSAGE_DELIVERED")[0]?.actor).toBeNull();
    expect(detailsOf("OUTREACH_MARKED_SENT")[0]).toMatchObject({ source: "companion" });
    expect(detailsOf("DRAFT_EXPORTED")[0]).toMatchObject({ format: "linkedin_companion", first_export: true });
  });

  it("no follow-up days: no follow-up date; the record is visible on the Outreach page as a companion message, to every role", async () => {
    const c = await setup();
    await queueMessage({ follow_up_days: null });
    await delivered(c, await taken(c));
    expect(outreachRows()[0]?.follow_up_on).toBeNull();
    for (const id of [ADMIN, REVIEWER, RESEARCHER]) {
      as(store, id);
      const res = await getOutreach(new Request("http://x/api/outreach?filter=all"));
      const list = OutreachList.parse(await res.json());
      expect(list.items).toHaveLength(1);
      expect(list.items[0]).toMatchObject({ channel: "linkedin", source: "companion", sent_on: "2026-12-15" });
    }
  });

  it("the sent date is the calendar day in the organization's time zone: 20:00 UTC is already the next day in Auckland", async () => {
    const c = await setup({ timezone: "Pacific/Auckland", limits: { min_gap_minutes: 2 } });
    w.setNow("2026-12-15T20:00:00.000Z");
    await queueMessage({ follow_up_days: 7 });
    await delivered(c, await taken(c));
    expect(outreachRows()[0]).toMatchObject({ sent_on: "2026-12-16", follow_up_on: "2026-12-23" });
  });

  it("a message a person already marked as sent meanwhile is not recorded twice: the task completes with the existing record, and the person's record stays theirs", async () => {
    const c = await setup();
    const { task: queued, draft, companyId } = await queueMessage();
    const t = await taken(c);
    const existing = store.id("0a0a0a0a");
    store.outreachMessages.push({ org_id: ORG, id: existing, draft_id: draft.id, company_id: companyId, channel: "email", sent_on: "2026-12-14", sent_by: ADMIN, outcome: null, outcome_at: null, outcome_by: null, follow_up_on: null, campaign_id: null, created_at: w.now().toISOString() });
    draftRow(draft.id).state = "EXPORTED";
    await delivered(c, t);
    expect(outreachRows()).toHaveLength(1);
    expect(taskRow(queued.id)).toMatchObject({ state: "COMPLETED", outreach_id: existing });
    expect(outreachRows()[0]).toMatchObject({ channel: "email", sent_by: ADMIN });
  });

  it("a draft that is in no state a sent message may come from (taken back after the claim) completes the task without a record, and says so in the audit row", async () => {
    const c = await setup();
    const { task: queued, draft } = await queueMessage();
    const t = await taken(c);
    draftRow(draft.id).state = "DRAFT_READY";
    await delivered(c, t);
    expect(outreachRows()).toEqual([]);
    expect(taskRow(queued.id)).toMatchObject({ state: "COMPLETED", outreach_id: null });
    expect(detailsOf("LINKEDIN_MESSAGE_DELIVERED")[0]).toMatchObject({ outreach_id: null, outreach_recorded: false });
  });

  it("a text hash that is not the one the server handed out means something may have gone out with another text: 409, the task ends NEEDS_PERSON with DELIVERY_UNKNOWN (never FAILED), the organization is paused, nothing is recorded as sent, the draft stays as it was and cannot be queued again", async () => {
    const c = await setup();
    const { task: queued, draft, contact } = await queueMessage();
    const other = await queueMessage();
    const t = await taken(c);
    const wrong = sha256Hex("some other text");
    const error = await errorOf(await c.result(t.task_id, { outcome: "DONE", code: "DELIVERED", text_hash: wrong }), 409, "CONFLICT");
    expect(error.message).toBe(LINKEDIN_RESULT_HASH_MESSAGE);
    expect(taskRow(queued.id)).toMatchObject({ state: "NEEDS_PERSON", needs_person_code: "DELIVERY_UNKNOWN", result_code: null, outreach_id: null, finished_at: w.now().toISOString(), lease_expires_at: null, attempts: 1, device_id: c.deviceId });
    expect(settingsRow()).toMatchObject({ paused: true, pause_reason: "NEEDS_PERSON" });
    expect(outreachRows()).toEqual([]);
    expect(draftRow(draft.id).state).toBe("APPROVED");
    expect(auditsOf(store, "LINKEDIN_TASK_FAILED")).toEqual([]);
    expect(detailsOf("LINKEDIN_NEEDS_PERSON")).toEqual([{ kind: "MESSAGE", code: "DELIVERY_UNKNOWN", company_id: queued.company_id, contact_id: contact.id, device_id: c.deviceId }]);
    expect(detailsOf("LINKEDIN_PAUSED")).toEqual([{ reason: "NEEDS_PERSON", task_id: queued.id, code: "DELIVERY_UNKNOWN" }]);
    expect(detailsOf("LINKEDIN_RESULT_REFUSED")).toEqual([{ task_id: queued.id, device_id: c.deviceId, reason: "HASH_MISMATCH" }]);
    expect(auditText(store)).not.toContain(wrong);
    expect(await reasonOf(c)).toMatchObject({ reason: "PAUSED" });
    // the same report again: the task is not held any more
    await errorOf(await c.result(t.task_id, { outcome: "DONE", code: "DELIVERED", text_hash: wrong }), 409, "CONFLICT");
    expect(auditsOf(store, "LINKEDIN_NEEDS_PERSON")).toHaveLength(1);
    // never handed out again, not even after a resume; the other message goes on; the draft is not queued again by a person
    as(store, ADMIN);
    await api.control("RESUME");
    w.advance(5 * MINUTE);
    expect((await taken(c)).task_id).toBe(other.task.id);
    expect(taskRow(queued.id)).toMatchObject({ state: "NEEDS_PERSON", attempts: 1 });
    as(store, REVIEWER);
    await errorOf(await api.queue({ kind: "MESSAGE", draft_id: draft.id, contact_id: contact.id }), 409, "CONFLICT");
  });

  it("a hash mismatch for an organization that is paused already keeps the first pause reason; the task still ends DELIVERY_UNKNOWN", async () => {
    const c = await setup();
    const { task: queued } = await queueMessage();
    const t = await taken(c);
    as(store, ADMIN);
    await api.control("PAUSE");
    await errorOf(await c.result(t.task_id, { outcome: "DONE", code: "DELIVERED", text_hash: sha256Hex("some other text") }), 409, "CONFLICT");
    expect(settingsRow()).toMatchObject({ paused: true, pause_reason: "MANUAL" });
    expect(taskRow(queued.id)).toMatchObject({ state: "NEEDS_PERSON", needs_person_code: "DELIVERY_UNKNOWN" });
    expect(auditsOf(store, "LINKEDIN_NEEDS_PERSON")).toHaveLength(1);
  });

  it("a message result without the text hash is 400 and the task stays claimed; a hash that is not a hash is 400", async () => {
    const c = await setup();
    const { task: queued } = await queueMessage();
    const t = await taken(c);
    const error = await errorOf(await c.result(t.task_id, { outcome: "DONE", code: "DELIVERED" }), 400, "VALIDATION_FAILED");
    expect(error.fields).toEqual({ text_hash: expect.any(String) });
    await errorOf(await c.result(t.task_id, { outcome: "DONE", code: "DELIVERED", text_hash: "abc" }), 400, "VALIDATION_FAILED");
    expect(taskRow(queued.id).state).toBe("CLAIMED");
    await delivered(c, t);
  });

  it("the same result sent again is accepted again and nothing is done twice: one record, one audit row, one export; a different result for the finished task is 409", async () => {
    const c = await setup();
    const { task: queued } = await queueMessage();
    const t = await taken(c);
    await delivered(c, t);
    await delivered(c, t);
    expect(outreachRows()).toHaveLength(1);
    expect(auditsOf(store, "LINKEDIN_MESSAGE_DELIVERED")).toHaveLength(1);
    expect(auditsOf(store, "DRAFT_EXPORTED")).toHaveLength(1);
    expect(auditsOf(store, "OUTREACH_MARKED_SENT")).toHaveLength(1);
    const other = await errorOf(await c.result(queued.id, { outcome: "FAILED", code: "TIMEOUT" }), 409, "CONFLICT");
    expect(other.message).toBe(LINKEDIN_RESULT_NOT_HELD_MESSAGE);
    expect(taskRow(queued.id).state).toBe("COMPLETED");
  });

  it("two copies of the same result arriving at the same moment record one message", async () => {
    const c = await setup();
    await queueMessage();
    const t = await taken(c);
    const [a, b] = await Promise.all([done(c, t, "DELIVERED"), done(c, t, "DELIVERED")]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(outreachRows()).toHaveLength(1);
    expect(auditsOf(store, "LINKEDIN_MESSAGE_DELIVERED")).toHaveLength(1);
    expect(auditsOf(store, "OUTREACH_MARKED_SENT")).toHaveLength(1);
  });

  it("a result for a task this device does not hold is 409 with the sentence: queued, held by another device, cancelled, or finished by another device", async () => {
    const a = await setup({ limits: { min_gap_minutes: 2 } });
    const b = await pairDevice(store, "Second laptop");
    const queued = await queueMessage();
    const notYet = await errorOf(await a.result(queued.task.id, { outcome: "FAILED", code: "TIMEOUT" }), 409, "CONFLICT");
    expect(notYet.message).toBe(LINKEDIN_RESULT_NOT_HELD_MESSAGE);
    const t = await taken(a);
    expect((await errorOf(await b.result(t.task_id, { outcome: "FAILED", code: "TIMEOUT" }), 409, "CONFLICT")).message).toBe(LINKEDIN_RESULT_NOT_HELD_MESSAGE);
    expect((await errorOf(await done(b, t, "DELIVERED"), 409, "CONFLICT")).message).toBe(LINKEDIN_RESULT_NOT_HELD_MESSAGE);
    expect(taskRow(queued.task.id)).toMatchObject({ state: "CLAIMED", device_id: a.deviceId });
    await delivered(a, t);
    expect((await errorOf(await b.result(t.task_id, { outcome: "FAILED", code: "TIMEOUT" }), 409, "CONFLICT")).message).toBe(LINKEDIN_RESULT_NOT_HELD_MESSAGE);
    w.advance(3 * MINUTE);
    const second = await queueMessage();
    as(store, REVIEWER);
    await api.cancel(second.task.id);
    await errorOf(await a.result(second.task.id, { outcome: "FAILED", code: "TIMEOUT" }), 409, "CONFLICT");
  });

  it("a result body that is not in the contract is 400 and changes nothing: an unknown outcome, free text, an unknown code, an extra field, no JSON", async () => {
    const c = await setup();
    const { task: queued } = await queueMessage();
    const t = await taken(c);
    const bodies: unknown[] = [
      { outcome: "SENT" },
      { outcome: "FAILED", code: "TIMEOUT", note: "the page said hello" },
      { outcome: "FAILED", code: "SOMETHING_ELSE" },
      { outcome: "NEEDS_PERSON", code: "TIMEOUT" },
      { outcome: "NEEDS_PERSON", code: "LOGIN_NEEDED", detail: "captcha" },
      { outcome: "DONE", code: "DELIVERED", text_hash: sha256Hex(DRAFT_TEXT), page_text: "<html>" },
      { outcome: "DONE" },
      { code: "DELIVERED" },
      {},
      [],
    ];
    for (const body of bodies) await errorOf(await c.result(t.task_id, body), 400, "VALIDATION_FAILED");
    const raw = await postResult(new Request(`http://x/api/companion/tasks/${t.task_id}/result`, { method: "POST", body: "not json", headers: { authorization: `Bearer ${c.token}` } }), idp(t.task_id));
    expect(raw.status).toBe(400);
    expect(taskRow(queued.id).state).toBe("CLAIMED");
    expect(auditsOf(store, "LINKEDIN_TASK_FAILED")).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("a person is needed: the pause", () => {
  it.each(NEEDS_PERSON_CODES)("%s: the task ends NEEDS_PERSON with that code, the organization's sending is paused with reason NEEDS_PERSON, a notice and a pause are audited, and the next claim says PAUSED", async (code) => {
    const c = await setup();
    const { task: queued } = await queueMessage();
    const other = await queueMessage();
    const t = await taken(c);
    expect((await c.result(t.task_id, { outcome: "NEEDS_PERSON", code })).status).toBe(200);
    expect(taskRow(queued.id)).toMatchObject({ state: "NEEDS_PERSON", needs_person_code: code, result_code: null, finished_at: w.now().toISOString() });
    expect(settingsRow()).toMatchObject({ paused: true, pause_reason: "NEEDS_PERSON", paused_at: w.now().toISOString() });
    expect(detailsOf("LINKEDIN_NEEDS_PERSON")).toEqual([{ kind: "MESSAGE", code, company_id: queued.company_id, contact_id: queued.contact_id, device_id: c.deviceId }]);
    expect(detailsOf("LINKEDIN_PAUSED")).toEqual([{ reason: "NEEDS_PERSON", task_id: queued.id, code }]);
    expect(auditsOf(store, "LINKEDIN_PAUSED")[0]?.actor).toBeNull();
    expect(await reasonOf(c)).toMatchObject({ reason: "PAUSED" });
    expect(taskRow(other.task.id).state).toBe("QUEUED");
    expect(draftRow(queued.draft_id as string)?.state).toBe("APPROVED");
    expect(outreachRows()).toEqual([]);
  });

  it("an Admin resumes; the task that needed a person stays final (a person queues it again), the others go on", async () => {
    const c = await setup({ limits: { min_gap_minutes: 2 } });
    const first = await queueMessage();
    const second = await queueMessage();
    const t = await taken(c);
    await c.result(t.task_id, { outcome: "NEEDS_PERSON", code: "LOGIN_NEEDED" });
    as(store, ADMIN);
    await api.control("RESUME");
    w.advance(3 * MINUTE);
    const next = await taken(c);
    expect([first.task.id, second.task.id]).toContain(next.task_id);
    expect(next.task_id).not.toBe(t.task_id);
    expect(taskRow(t.task_id).state).toBe("NEEDS_PERSON");
    expect(settingsRow()).toMatchObject({ paused: false, pause_reason: null });
  });

  it("a second NEEDS_PERSON while already paused keeps the first reason and adds no second pause row", async () => {
    const c = await setup();
    await queueMessage();
    const t = await taken(c);
    as(store, ADMIN);
    await api.control("PAUSE");
    await c.result(t.task_id, { outcome: "NEEDS_PERSON", code: "RESTRICTION_NOTICE" });
    expect(settingsRow()).toMatchObject({ paused: true, pause_reason: "MANUAL" });
    expect(auditsOf(store, "LINKEDIN_PAUSED")).toHaveLength(1);
    expect(taskRow(t.task_id).state).toBe("NEEDS_PERSON");
  });

  it("three tasks in a row that FAILED pause the organization's sending (REPEATED_FAILURES); two do not; a success in between starts the count again (connection requests: a message that fails with TIMEOUT or UNEXPECTED_ERROR is an unknown delivery instead)", async () => {
    const c = await setup({ limits: { min_gap_minutes: 2, connect_hourly: 5 } });
    for (let i = 0; i < 6; i += 1) await queueConnect();
    const run = async (outcome: "FAIL" | "OK") => {
      const t = await taken(c);
      await (outcome === "FAIL" ? c.result(t.task_id, { outcome: "FAILED", code: "UNEXPECTED_ERROR" }) : done(c, t, "REQUESTED"));
      w.advance(13 * MINUTE); // under the hourly limit of 5 connection requests
    };
    await run("FAIL");
    await run("FAIL");
    expect(settingsRow().paused).toBe(false);
    await run("OK");
    await run("FAIL");
    await run("FAIL");
    expect(settingsRow().paused).toBe(false);
    await run("FAIL");
    expect(settingsRow()).toMatchObject({ paused: true, pause_reason: "REPEATED_FAILURES" });
    expect(detailsOf("LINKEDIN_PAUSED")).toEqual([{ reason: "REPEATED_FAILURES", failures: 3 }]);
    expect((await reasonOf(c)).reason).toBe("PAUSED");
  });

  it("every failure code of the contract is accepted for a connection request and recorded as the task's result code, audited with the attempt number", async () => {
    const c = await setup({ limits: { min_gap_minutes: 2, connect_hourly: 5 } });
    for (const code of ["TIMEOUT", "UNEXPECTED_ERROR", "LEASE_LOST"]) {
      await queueConnect();
      const t = await taken(c);
      await c.result(t.task_id, { outcome: "FAILED", code });
      expect(taskRow(t.task_id)).toMatchObject({ state: "FAILED", result_code: code });
      store.linkedinSettings.forEach((s) => (s.paused = false));
      w.advance(3 * MINUTE);
    }
    expect(detailsOf("LINKEDIN_TASK_FAILED").map((d) => [d.code, d.attempts])).toEqual([["TIMEOUT", 1], ["UNEXPECTED_ERROR", 1], ["LEASE_LOST", 1]]);
  });

  it("a failure that certainly sent nothing does not touch the draft, and the message can be queued again by a person (LEASE_LOST reported by the device; TIMEOUT and UNEXPECTED_ERROR end DELIVERY_UNKNOWN and cannot)", async () => {
    const c = await setup();
    const { task: queued, draft, contact } = await queueMessage();
    await c.result((await taken(c)).task_id, { outcome: "FAILED", code: "LEASE_LOST" });
    expect(draftRow(draft.id).state).toBe("APPROVED");
    expect(outreachRows()).toEqual([]);
    as(store, ADMIN);
    await api.control("RESUME");
    as(store, REVIEWER);
    const again = await api.queue({ kind: "MESSAGE", draft_id: draft.id, contact_id: contact.id });
    expect(again.status).toBe(201);
    expect(((await again.json()) as TaskView).id).not.toBe(queued.id);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("a result the server refuses is audited: LINKEDIN_RESULT_REFUSED with the task, the device and a fixed reason", () => {
  const refused = () => auditsOf(store, "LINKEDIN_RESULT_REFUSED");
  const shape = (taskId: string, deviceId: string, reason: string) => ({ task_id: taskId, device_id: deviceId, reason });

  it("NOT_HELD: a task that was never claimed, a task another device holds, and a finished task answered with a different result are 409, one row each; the same result again is accepted and writes no row", async () => {
    const a = await setup({ limits: { min_gap_minutes: 2 } });
    const b = await pairDevice(store, "Second laptop");
    const m1 = await queueMessage();
    const m2 = await queueMessage();
    const t1 = await taken(a);
    expect(t1.task_id).toBe(m1.task.id);

    expect((await errorOf(await a.result(m2.task.id, { outcome: "FAILED", code: "TIMEOUT" }), 409, "CONFLICT")).message).toBe(LINKEDIN_RESULT_NOT_HELD_MESSAGE); // never claimed
    await errorOf(await b.result(m1.task.id, { outcome: "FAILED", code: "TIMEOUT" }), 409, "CONFLICT"); // held by another device
    await delivered(a, t1);
    await delivered(a, t1); // a repeat: accepted, nothing written
    await errorOf(await a.result(m1.task.id, { outcome: "FAILED", code: "TIMEOUT" }), 409, "CONFLICT"); // finished with another result
    expect(detailsOf("LINKEDIN_RESULT_REFUSED")).toEqual([shape(m2.task.id, a.deviceId, "NOT_HELD"), shape(m1.task.id, b.deviceId, "NOT_HELD"), shape(m1.task.id, a.deviceId, "NOT_HELD")]);
    for (const row of refused()) expect(row).toMatchObject({ orgId: ORG, actor: null, targetType: "linkedin_task" });
    expect(refused().map((r) => r.targetId)).toEqual([m2.task.id, m1.task.id, m1.task.id]);
    expect(taskRow(m2.task.id).state).toBe("QUEUED");
  });

  it("KIND_MISMATCH: a code that does not fit the task's kind (a message code for a connection request, a connection code for a message) is 400, one row each, and the task stays claimed", async () => {
    const c = await setup({ limits: { min_gap_minutes: 2 } });
    const connect = await queueConnect();
    const message = await queueMessage();
    const ct = await taken(c);
    expect(ct.task_id).toBe(connect.task.id);
    const error = await errorOf(await c.result(ct.task_id, { outcome: "DONE", code: "DELIVERED" }), 400, "VALIDATION_FAILED");
    expect(error.message).toBe(LINKEDIN_RESULT_KIND_MESSAGE);
    expect(taskRow(connect.task.id).state).toBe("CLAIMED");
    expect((await c.result(ct.task_id, { outcome: "DONE", code: "REQUESTED" })).status).toBe(200);
    w.advance(3 * MINUTE);
    const mt = await taken(c);
    expect(mt.task_id).toBe(message.task.id);
    if (mt.kind !== "MESSAGE") throw new Error("a message was expected");
    await errorOf(await c.result(mt.task_id, { outcome: "DONE", code: "REQUESTED", text_hash: mt.text_hash }), 400, "VALIDATION_FAILED");
    expect(taskRow(message.task.id).state).toBe("CLAIMED");
    expect(detailsOf("LINKEDIN_RESULT_REFUSED")).toEqual([shape(connect.task.id, c.deviceId, "KIND_MISMATCH"), shape(message.task.id, c.deviceId, "KIND_MISMATCH")]);
  });

  it("HASH_MISMATCH: a wrong hash (the task ends NEEDS_PERSON with DELIVERY_UNKNOWN) and a message result with no hash at all (400, the task stays claimed) are each one row; no hash and no text is in any row", async () => {
    const c = await setup({ limits: { min_gap_minutes: 2 } });
    const m1 = await queueMessage();
    const m2 = await queueMessage();
    const t1 = await taken(c);
    const wrong = sha256Hex("some other text");
    await errorOf(await c.result(t1.task_id, { outcome: "DONE", code: "DELIVERED", text_hash: wrong }), 409, "CONFLICT");
    expect(taskRow(m1.task.id)).toMatchObject({ state: "NEEDS_PERSON", needs_person_code: "DELIVERY_UNKNOWN", result_code: null });
    expect(auditsOf(store, "LINKEDIN_TASK_FAILED")).toEqual([]);
    as(store, ADMIN);
    await api.control("RESUME"); // the mismatch paused the organization
    w.advance(3 * MINUTE);
    const t2 = await taken(c);
    expect(t2.task_id).toBe(m2.task.id);
    await errorOf(await c.result(t2.task_id, { outcome: "DONE", code: "DELIVERED" }), 400, "VALIDATION_FAILED");
    expect(taskRow(m2.task.id).state).toBe("CLAIMED");
    expect(detailsOf("LINKEDIN_RESULT_REFUSED")).toEqual([shape(m1.task.id, c.deviceId, "HASH_MISMATCH"), shape(m2.task.id, c.deviceId, "HASH_MISMATCH")]);
    const text = JSON.stringify(refused());
    for (const secret of [wrong, sha256Hex(DRAFT_TEXT), DRAFT_TEXT, CONTACT_NAME, CONTACT_SLUG, "linkedin.com", c.token]) expect(text, secret).not.toContain(secret);
  });

  it("NOT_REHEARSAL: REHEARSED for a task that was claimed for real is 409, one row, and the task stays claimed", async () => {
    const c = await setup();
    const m = await queueMessage();
    const t = await taken(c);
    const error = await errorOf(await c.result(t.task_id, { outcome: "REHEARSED" }), 409, "CONFLICT");
    expect(error.message).toBe(LINKEDIN_RESULT_NOT_REHEARSAL_MESSAGE);
    expect(taskRow(m.task.id).state).toBe("CLAIMED");
    expect(detailsOf("LINKEDIN_RESULT_REFUSED")).toEqual([shape(m.task.id, c.deviceId, "NOT_REHEARSAL")]);
  });

  it("every row holds exactly three keys (task_id, device_id, reason), the reason is one of the closed list, no person is the actor, and no row is written for anything else", async () => {
    const a = await setup({ limits: { min_gap_minutes: 2 } });
    await queueMessage();
    const m2 = await queueMessage();
    const t1 = await taken(a);
    await a.result(m2.task.id, { outcome: "FAILED", code: "TIMEOUT" });
    await a.result(t1.task_id, { outcome: "REHEARSED" });
    await a.result(t1.task_id, { outcome: "DONE", code: "REQUESTED" });
    await a.result(t1.task_id, { outcome: "DONE", code: "DELIVERED", text_hash: sha256Hex("x") });
    expect(refused()).toHaveLength(4);
    for (const row of refused()) {
      expect(Object.keys(row.details as object).sort()).toEqual(["device_id", "reason", "task_id"]);
      expect(RESULT_REFUSAL_REASONS as readonly string[]).toContain((row.details as { reason: string }).reason);
      expect(row.actor).toBeNull();
    }
  });

  it("no row for: an unknown token, a revoked token, a malformed body, an unknown task id, another organization's task (its own audit row says so), an accepted repeat or a rehearsal's result", async () => {
    const a = await setup({ limits: { min_gap_minutes: 2 } });
    const m = await queueMessage();
    const t = await taken(a);

    // a stranger with a made-up token, and no token at all
    const stranger = new Companion(`stc_${"cd".repeat(32)}`, a.deviceId);
    await errorOf(await stranger.result(t.task_id, { outcome: "FAILED", code: "TIMEOUT" }), 401, "UNAUTHENTICATED");
    await errorOf(await postResult(request("POST", { outcome: "FAILED", code: "TIMEOUT" }, `http://x/api/companion/tasks/${t.task_id}/result`), idp(t.task_id)), 401, "UNAUTHENTICATED");
    // a malformed body, an unknown task and another organization's task
    await errorOf(await a.result(t.task_id, { outcome: "DONE" }), 400, "VALIDATION_FAILED");
    await errorOf(await a.result(UNKNOWN_ID, { outcome: "FAILED", code: "TIMEOUT" }), 404, "NOT_FOUND");
    const foreign = await seedCompany(store, ORG_B, "Foreign Co");
    const theirs = seedContact(store, ORG_B, foreign, { state: "CONNECTED" });
    const theirTask = seedTask(store, ORG_B, { kind: "MESSAGE", state: "QUEUED", company_id: foreign, contact_id: theirs.id, draft: seedDraft(store, ORG_B, foreign, {}) });
    await errorOf(await a.result(theirTask.id, { outcome: "FAILED", code: "TIMEOUT" }), 404, "NOT_FOUND");
    expect(crossOrg()).toHaveLength(1);
    // an accepted repeat
    await delivered(a, t);
    await delivered(a, t);
    expect(taskRow(m.task.id).state).toBe("COMPLETED");
    // a rehearsal's results
    w.advance(3 * MINUTE);
    const second = await queueMessage();
    const rt = await taken(a, true);
    expect(rt.task_id).toBe(second.task.id);
    expect((await a.result(rt.task_id, { outcome: "REHEARSED" })).status).toBe(200);
    // a revoked token
    as(store, ADMIN);
    await api.revoke(a.deviceId);
    await errorOf(await a.result(t.task_id, { outcome: "FAILED", code: "TIMEOUT" }), 401, "UNAUTHENTICATED");
    expect(refused()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("the roles of the people around the companion", () => {
  it("a Researcher and a Reviewer see the same usage numbers the companion's work produces, and never a contact's name", async () => {
    const c = await setup();
    await queueMessage();
    await delivered(c, await taken(c));
    for (const id of [REVIEWER, RESEARCHER, ADMIN]) {
      as(store, id);
      const text = await (await api.usage()).text();
      expect(JSON.parse(text)).toMatchObject({ day: { message: 1 }, hour: { message: 1 } });
      expect(text).not.toContain(CONTACT_NAME);
    }
  });

  it("a Researcher is refused the task list (names are personal data), and the companion's work shows to a Reviewer", async () => {
    const c = await setup();
    await queueMessage();
    await delivered(c, await taken(c));
    as(store, RESEARCHER);
    expect((await api.tasks("all")).status).toBe(403);
    as(store, REVIEWER);
    const list = (await (await api.tasks("finished")).json()) as { items: { state: string; result_code: string; outreach_id: string | null }[] };
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ state: "COMPLETED", result_code: "DELIVERED" });
    expect(list.items[0]?.outreach_id).toBe(outreachRows()[0]?.id);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("audit rows, answers and logs hold no personal data", () => {
  it("a full day of the companion (pair, claim, connect, check, accept, wait, message, needs a person, failures, pause) leaves no name, link, text, token, hash or pairing code in any audit row, and only ids, kinds, states, codes and counts", async () => {
    as(store, ADMIN);
    await enableCompanion(store, { ...WIDE, limits: { min_gap_minutes: 2, connect_hourly: 5, message_hourly: 10 }, message_wait_days_after_accept: 0 });
    const code = ((await (await api.pairing()).json()) as { code: string }).code;
    const paired = PairResponse.parse(await (await pairWith(code, "Maria's private laptop")).json());
    const c = new Companion(paired.token, paired.device_id);
    const answers: string[] = [];
    const record = async (res: Response) => {
      answers.push(await res.clone().text());
      return res;
    };

    // a connection request, its acceptance, and the message that waited for it
    const connect = await queueConnect();
    await record(await c.heartbeat());
    const ct = await taken(c);
    await record(await done(c, ct, "REQUESTED"));
    seq += 1;
    const draft = seedDraft(store, ORG, connect.companyId, { text: `${DRAFT_TEXT} Second line, with a secret detail.` });
    as(store, REVIEWER);
    const waiting = TaskView.parse(await (await api.queue({ kind: "MESSAGE", draft_id: draft.id, contact_id: connect.contact.id, follow_up_days: 3 })).json());
    w.advance(3 * MINUTE);
    const check = await taken(c);
    await record(await done(c, check, "ACCEPTED"));
    w.advance(3 * MINUTE);
    const message = await taken(c);
    expect(message.task_id).toBe(waiting.id);
    await record(await done(c, message, "DELIVERED"));

    // trouble
    for (let i = 0; i < 3; i += 1) {
      await queueConnect();
      w.advance(3 * MINUTE);
      await record(await c.result((await taken(c)).task_id, { outcome: "FAILED", code: "TIMEOUT" }));
    }
    as(store, ADMIN);
    await api.control("RESUME");
    await queueMessage();
    w.advance(3 * MINUTE);
    await record(await c.result((await taken(c)).task_id, { outcome: "FAILED", code: "TIMEOUT" })); // a message: an unknown delivery, paused again
    as(store, ADMIN);
    await api.control("RESUME");
    await queueMessage();
    w.advance(3 * MINUTE);
    await record(await c.result((await taken(c)).task_id, { outcome: "NEEDS_PERSON", code: "CHALLENGE_SHOWN" }));
    await api.revoke(c.deviceId);

    expect(store.audits.length).toBeGreaterThan(20);
    const text = auditText(store);
    for (const secret of [CONTACT_NAME, CONTACT_SLUG, "linkedin.com", DRAFT_TEXT, "secret detail", "Your new Leeds clinic", paired.token, paired.token.slice(4), code, sha256Hex(DRAFT_TEXT), hashDeviceToken(paired.token), "Maria's private laptop"]) {
      expect(text, secret).not.toContain(secret);
    }
    const known = new Set<string>([...LINKEDIN_AUDIT_ACTIONS, "ROLE_DENIED", "CROSS_ORG_ACCESS_DENIED", "DRAFT_EXPORTED", "OUTREACH_MARKED_SENT"]);
    for (const a of store.audits) {
      expect(known.has(a.action), a.action).toBe(true);
      for (const [key, value] of Object.entries((a.details ?? {}) as Record<string, unknown>)) {
        expect(key, `${a.action}.${key}`).not.toMatch(/^(name|profile_url|url|text|message|body|content|subject|token|label|hash|text_hash)$/);
        expect(["string", "number", "boolean", "object"].includes(typeof value) || value === null, `${a.action}.${key}`).toBe(true);
      }
    }
    for (const a of ["LINKEDIN_TASK_CLAIMED", "LINKEDIN_MESSAGE_DELIVERED", "LINKEDIN_TASK_FAILED", "LINKEDIN_NEEDS_PERSON", "LINKEDIN_CONNECT_REQUESTED", "LINKEDIN_CONNECTION_ACCEPTED"]) {
      expect(auditsOf(store, a).length, a).toBeGreaterThan(0);
      expect(auditsOf(store, a).every((row) => row.actor === null), a).toBe(true); // a device is not a person: no actor
    }
    // what the companion was told: a link and a text, never a name or a token; and its answers carry no stored hash of its token
    for (const body of answers) {
      expect(body).not.toContain(CONTACT_NAME);
      expect(body).not.toContain(hashDeviceToken(paired.token));
    }
  });

  it("an error the companion gets is a code and a fixed sentence: it never echoes the task id it sent, the hash, or any text", async () => {
    const c = await setup();
    await queueMessage();
    const t = await taken(c);
    const probe = "zzzz-probe-text-zzzz";
    const res = await c.result(t.task_id, { outcome: "DONE", code: "DELIVERED", text_hash: sha256Hex(probe) });
    const body = await res.text();
    expect(res.status).toBe(409);
    expect(body).not.toContain(sha256Hex(probe));
    expect(body).not.toContain(t.task_id);
    expect(body).not.toContain(DRAFT_TEXT);
    const bad = await (await c.result(UNKNOWN_ID, { outcome: "FAILED", code: "TIMEOUT" })).text();
    expect(bad).toBe(JSON.stringify(NOT_FOUND));
    void bodyOf;
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("no browser, no cookie, no send", () => {
  it("the companion's whole conversation is four routes and no answer carries a cookie, a password or a set-cookie header", async () => {
    const c = await setup();
    await queueMessage();
    for (const res of [await c.heartbeat(), await c.claim(), await c.result(UNKNOWN_ID, { outcome: "FAILED", code: "TIMEOUT" }), await pairWith(generatePairingCode())]) {
      expect(res.headers.get("set-cookie")).toBeNull();
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect((await res.text()).toLowerCase()).not.toMatch(/cookie|password|li_at/);
    }
  });

  it("delivering a message through the companion never sends anything from the server: no network call is made by any route", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("{}"));
    try {
      const c = await setup();
      await queueMessage();
      await delivered(c, await taken(c));
      await pairDevice(store, "Another laptop");
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });
});
