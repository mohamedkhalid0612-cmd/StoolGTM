/**
 * CR016-E03 (LIVE, route level): the dashboard half of the LinkedIn companion, phase E1 (project-docs/cr016-kickoff.md E1.2 to E1.6; lib/contracts/linkedin.ts; NFR-SEC-1/2/4, NFR-PRIV-1, ERR-CO-025).
 * WS-QA. WRITTEN, NOT RUN: the CR-016 migrations are not applied yet; the coordinator runs this after the owner's yes (evidence stub: project-docs/milestone-05b-outreach/evidence/phase-e1-live-2026-12-15.md).
 *
 * What is proved here (nothing talks to LinkedIn or any other host; every name is a marker string, never a real person):
 *   1. the role matrix: every dashboard route against anonymous, Researcher, Reviewer and Admin (401 / 403 with a ROLE_DENIED audit row / the route's own answer); a refusal changes nothing;
 *   2. cross-organization ids: every route, every kind of id (company, contact, draft, task, device) answers 404 with the SAME body as an id that exists nowhere, is audited once as CROSS_ORG_ACCESS_DENIED in
 *      the caller's own log (never in the other organization's), and writes nothing;
 *   3. contact rules: link normalisation, every refused link and name, duplicates, the cap of 10, a new name versus a new link (the link resets the connection and cancels the contact's tasks), BUSY and
 *      WORKING refusals, the person's connection corrections, delete with its tasks;
 *   4. queue rules: every refusal sentence (switches in their order are in 7), the company gate, the 90-day rule, the draft rules (approved, newest, 2000 characters), the contact state, a duplicate, the
 *      follow-up choice, a message that may already be in someone's inbox; the stored hash is the one an independent SHA-256 gives;
 *   5. cancel rules; 6. the usage numbers (from claims that were fabricated at known times); 7. settings validation, the control actions and their order, devices (a Researcher reads settings; nothing else);
 *   8. no personal data: a unique marker in a contact's name and in a link never reaches an audit row, the usage, the settings, a device list, an error, or what the companion is sent as a name.
 *
 * Skips cleanly (printed reason) without the Supabase variables, APP_BASE_URL (a build with the mock AI) or M5_READY=1. Time: a few minutes. Every organization is a `test_` organization; the harness
 * removes all of it; the rows in the six tables are counted before and after.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ContactList, ContactView, DeviceList, LINKEDIN_ALREADY_QUEUED_MESSAGE, LINKEDIN_COMPANY_BLOCKED_MESSAGE, LINKEDIN_CONNECT_NOT_NEEDED_MESSAGE, LINKEDIN_CONNECTION_BUSY_MESSAGE, LINKEDIN_CONTACT_EXISTS_MESSAGE,
  LINKEDIN_CONTACT_LIMIT_MESSAGE, LINKEDIN_DISABLED_MESSAGE, LINKEDIN_KILLED_MESSAGE, LINKEDIN_LIMIT_CEILINGS, LINKEDIN_MESSAGE_MAX_CHARS, LINKEDIN_NOT_APPROVED_MESSAGE, LINKEDIN_NOT_CONNECTED_MESSAGE,
  LINKEDIN_PAUSED_MESSAGE, LINKEDIN_PROFILE_URL_MESSAGE, LINKEDIN_REREQUEST_BLOCKED_MESSAGE, LINKEDIN_SETTINGS_DEFAULTS, LINKEDIN_TASK_FINAL_MESSAGE, LINKEDIN_TEXT_TOO_LONG_MESSAGE, LINKEDIN_TIMEZONE_MESSAGE,
  LinkedinSettingsView, LinkedinUsage, PairingCreated, TaskList, TaskView,
} from "../../lib/contracts/linkedin";
import { NEWER_VERSION_MESSAGE } from "../../lib/domain/draft-states";
import { LINKEDIN_CONTACT_COMPANY_MESSAGE, LINKEDIN_CONTACT_WORKING_MESSAGE, LINKEDIN_DELIVERY_UNKNOWN_MESSAGE } from "../../lib/domain/linkedin-codes";
import { expectCrossOrgDenied } from "../support/assertions";
import { announceSkip, appBase, live } from "../support/env";
import { createHarness, type Harness, type HttpResult, type TestClient } from "../support/supabase";
import { expectNoStore } from "../support/cr015";
import {
  DAY, FakeCompanion, HOUR, MINUTE, NO_SUCH_UUID, allAuditRows, body, cr016SkipReason, dbContact, dbContacts, dbSettings, dbTask, dbTasks, enable, expectError, forceClaim, forceEnd, lk, makeLight,
  marker, newCompany, pairDevice, seedContact, seedDevice, seedDraftOn, seedLongDraft, seedTask, setCompanyStatus, sha256, messageText, dbDraft, draftTextOf, leakCounts, leaksIn, runZone,
  type DbTask, type Leaks, type M5World,
} from "../support/cr016-live";

const skip = cr016SkipReason(true);
announceSkip("CR016-E03 (LinkedIn companion, dashboard rules)", skip);

const T = 300_000;
/** The address of the app under test (the file is skipped without it). */
const BASE = appBase ?? "";
const GENERIC_ROLE_MESSAGE = "Your role does not allow this action.";
const SIGN_IN_MESSAGE = "Please sign in to continue.";
const INVALID_MESSAGE = "Some fields are missing or invalid.";

describe.skipIf(!!skip)("CR016-E03: the dashboard half of the LinkedIn companion (live, route level)", () => {
  let h: Harness;
  /** A: the organization the rules are tested in. B: another organization (cross-organization ids, and the personal-data sweep). C: the numbers, settings and switches. */
  let A: M5World;
  let B: M5World;
  let C: M5World;
  let zone = "";
  let before: Leaks;

  const org = (w: M5World): string => w.org.id;
  const tasksOf = (w: M5World, extra = ""): Promise<DbTask[]> => dbTasks(h, org(w), extra);
  const audit = (w: M5World, action: string) => h.auditEvents(org(w), action);
  const idsOf = (rows: { target_id: string | null }[]): string[] => rows.map((r) => String(r.target_id));
  const queueMessage = (c: TestClient, contactId: string, draftId: string, followUpDays?: unknown): Promise<HttpResult> =>
    lk(c).queue({ kind: "MESSAGE", contact_id: contactId, draft_id: draftId, ...(followUpDays === undefined ? {} : { follow_up_days: followUpDays }) });
  /** A company with a contact in `state` and an APPROVED draft. */
  const kit = async (w: M5World, tag: string, state: "CONNECTED" | "REQUEST_PENDING" | "REQUEST_QUEUED" | "NOT_CONNECTED" = "CONNECTED", companyStatus?: string) => {
    const company = await newCompany(w, { status: companyStatus });
    const contact = await seedContact(w, company.id, tag, { state });
    const draftId = await seedDraftOn(w, company.id, { state: "APPROVED" });
    return { companyId: company.id, contact, draftId };
  };
  /** A refused queue request: the status, the code and the sentence; no task row, no audit row (the queue state is as before). */
  const refusedQueue = async (w: M5World, res: HttpResult, status: number, code: string, message: string | undefined, label: string, tasksBefore: number, queuedBefore: number): Promise<void> => {
    expectError(res, status, code, message);
    expectNoStore(res, label);
    expect((await tasksOf(w)).length, `${label}: no task was written`).toBe(tasksBefore);
    expect((await audit(w, "LINKEDIN_TASK_QUEUED")).length, `${label}: nothing was audited`).toBe(queuedBefore);
  };

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    before = await leakCounts(h); // before this file makes anything
    A = await makeLight(h, "c16e3a");
    B = await makeLight(h, "c16e3b");
    C = await makeLight(h, "c16e3c");
    zone = runZone();
    await enable(A.admin, zone);
  }, 600_000);
  afterAll(async () => {
    await h?.cleanup();
    if (h && before) expect({ ...(await leakCounts(h)), failures: 0 }, "a run leaves no CR-016 row behind (this file writes no wrong pairing code)").toEqual({ ...before, failures: 0 });
  }, 300_000);

  // ===================================================================================================================
  // 1. The role matrix
  // ===================================================================================================================
  it("1. every dashboard route against every role: anonymous 401, a role that is not enough 403 (audited as ROLE_DENIED, nothing changes), a role that is enough gets the route's own answer", async () => {
    const co = await newCompany(A);
    type Who = "anonymous" | "researcher" | "reviewer" | "admin";
    const clients: Record<Exclude<Who, "anonymous">, TestClient> = { researcher: A.researcher, reviewer: A.reviewer, admin: A.admin };
    const anon = new FakeCompanion(BASE);
    /** One harmless request per route (a refused body or an id that exists nowhere, so that an allowed role writes nothing), and the status an allowed role gets. */
    const routes: { name: string; min: "any" | "reviewer" | "admin"; ok: number; call: (who: Who) => Promise<HttpResult> }[] = [
      { name: "GET /api/linkedin/settings", min: "any", ok: 200, call: (w) => (w === "anonymous" ? anon.send("GET", "/api/linkedin/settings") : lk(clients[w]).settings()) },
      { name: "PUT /api/linkedin/settings", min: "admin", ok: 400, call: (w) => (w === "anonymous" ? anon.send("PUT", "/api/linkedin/settings", {}) : lk(clients[w]).saveSettings({})) },
      { name: "POST /api/linkedin/control", min: "admin", ok: 400, call: (w) => (w === "anonymous" ? anon.send("POST", "/api/linkedin/control", { action: "BOGUS" }) : lk(clients[w]).control("BOGUS")) },
      { name: "POST /api/linkedin/devices/pairing", min: "admin", ok: 201, call: (w) => (w === "anonymous" ? anon.send("POST", "/api/linkedin/devices/pairing", {}) : lk(clients[w]).pairing()) },
      { name: "GET /api/linkedin/devices", min: "admin", ok: 200, call: (w) => (w === "anonymous" ? anon.send("GET", "/api/linkedin/devices") : lk(clients[w]).devices()) },
      { name: "DELETE /api/linkedin/devices/[id]", min: "admin", ok: 404, call: (w) => (w === "anonymous" ? anon.send("DELETE", `/api/linkedin/devices/${NO_SUCH_UUID}`) : lk(clients[w]).revoke(NO_SUCH_UUID)) },
      { name: "GET /api/companies/[id]/contacts", min: "reviewer", ok: 200, call: (w) => (w === "anonymous" ? anon.send("GET", `/api/companies/${co.id}/contacts`) : lk(clients[w]).contacts(co.id)) },
      { name: "POST /api/companies/[id]/contacts", min: "reviewer", ok: 400, call: (w) => (w === "anonymous" ? anon.send("POST", `/api/companies/${co.id}/contacts`, {}) : lk(clients[w]).addContact(co.id, {})) },
      { name: "PATCH /api/linkedin/contacts/[id]", min: "reviewer", ok: 404, call: (w) => (w === "anonymous" ? anon.send("PATCH", `/api/linkedin/contacts/${NO_SUCH_UUID}`, { name: "x" }) : lk(clients[w]).patchContact(NO_SUCH_UUID, { name: "x" })) },
      { name: "DELETE /api/linkedin/contacts/[id]", min: "reviewer", ok: 404, call: (w) => (w === "anonymous" ? anon.send("DELETE", `/api/linkedin/contacts/${NO_SUCH_UUID}`) : lk(clients[w]).removeContact(NO_SUCH_UUID)) },
      { name: "PUT /api/linkedin/contacts/[id]/connection", min: "reviewer", ok: 404, call: (w) => (w === "anonymous" ? anon.send("PUT", `/api/linkedin/contacts/${NO_SUCH_UUID}/connection`, { state: "CONNECTED" }) : lk(clients[w]).setConnection(NO_SUCH_UUID, "CONNECTED")) },
      { name: "POST /api/linkedin/tasks", min: "reviewer", ok: 400, call: (w) => (w === "anonymous" ? anon.send("POST", "/api/linkedin/tasks", {}) : lk(clients[w]).queue({})) },
      { name: "GET /api/linkedin/tasks", min: "reviewer", ok: 200, call: (w) => (w === "anonymous" ? anon.send("GET", "/api/linkedin/tasks") : lk(clients[w]).tasks()) },
      { name: "POST /api/linkedin/tasks/[id]/cancel", min: "reviewer", ok: 404, call: (w) => (w === "anonymous" ? anon.send("POST", `/api/linkedin/tasks/${NO_SUCH_UUID}/cancel`, {}) : lk(clients[w]).cancel(NO_SUCH_UUID)) },
      { name: "GET /api/linkedin/usage", min: "any", ok: 200, call: (w) => (w === "anonymous" ? anon.send("GET", "/api/linkedin/usage") : lk(clients[w]).usage()) },
    ];
    const rank: Record<string, number> = { any: 0, researcher: 0, reviewer: 1, admin: 2 };
    const worldBefore = JSON.stringify([await dbSettings(h, org(A)), await tasksOf(A), await dbContacts(h, org(A))]);
    const pairingsBefore = (await h.readAdmin("companion_pairings", `select=id&org_id=eq.${org(A)}`)).length;
    const deniedBefore = (await audit(A, "ROLE_DENIED")).length;
    let expectedDenied = 0;
    let allowedPairings = 0;
    for (const r of routes) {
      for (const who of ["anonymous", "researcher", "reviewer", "admin"] as const) {
        const res = await r.call(who);
        const label = `${r.name} as ${who}`;
        if (who === "anonymous") expectError(res, 401, "UNAUTHENTICATED", SIGN_IN_MESSAGE);
        else if (rank[who] < rank[r.min]) {
          expectError(res, 403, "FORBIDDEN", GENERIC_ROLE_MESSAGE);
          expectedDenied += 1;
        } else {
          expect(res.status, `${label}: ${res.text.slice(0, 200)}`).toBe(r.ok);
          if (r.ok === 201) allowedPairings += 1;
        }
        expectNoStore(res, label);
      }
    }
    const denied = await audit(A, "ROLE_DENIED");
    expect(denied.length - deniedBefore, "one ROLE_DENIED row per refused role").toBe(expectedDenied);
    for (const row of denied.slice(deniedBefore)) expect(JSON.stringify(row.details), "a role-denied row holds the roles only").toMatch(/required/);
    expect(JSON.stringify([await dbSettings(h, org(A)), await tasksOf(A), await dbContacts(h, org(A))]), "a refusal and a refused body changed nothing").toBe(worldBefore);
    expect((await h.readAdmin("companion_pairings", `select=id&org_id=eq.${org(A)}`)).length - pairingsBefore, "only the Admin's own pairing code was made").toBe(allowedPairings);
  }, T);

  // ===================================================================================================================
  // 2. Cross-organization ids
  // ===================================================================================================================
  it("2. every id of another organization (company, contact, draft, task, device) is 404 with the very same body as an id that exists nowhere, audited once in the caller's log only, and nothing is written", async () => {
    const coB = await newCompany(B);
    const kB = await seedContact(B, coB.id, "xo-b", { state: "REQUEST_QUEUED" });
    const tB = await seedTask(B, { kind: "CONNECT", companyId: coB.id, contactId: kB.id });
    const draftB = await seedDraftOn(B, coB.id, { state: "APPROVED" });
    const deviceB = await seedDevice(B);
    const coA = await newCompany(A);
    const kA = await seedContact(A, coA.id, "xo-a", { state: "CONNECTED" });
    const pairs: { label: string; foreign: string; target: string; call: (id: string) => Promise<HttpResult> }[] = [
      { label: "list the contacts of a company", foreign: coB.id, target: "company", call: (id) => lk(A.reviewer).contacts(id) },
      { label: "add a contact to a company", foreign: coB.id, target: "company", call: (id) => lk(A.reviewer).addContact(id, { name: "Zqmark cross", profile_url: "linkedin.com/in/zq-cross-org" }) },
      { label: "change a contact", foreign: kB.id, target: "linkedin_contact", call: (id) => lk(A.reviewer).patchContact(id, { name: "Zqmark changed" }) },
      { label: "remove a contact", foreign: kB.id, target: "linkedin_contact", call: (id) => lk(A.reviewer).removeContact(id) },
      { label: "set the connection of a contact", foreign: kB.id, target: "linkedin_contact", call: (id) => lk(A.reviewer).setConnection(id, "CONNECTED") },
      { label: "queue a connection request for a contact", foreign: kB.id, target: "linkedin_contact", call: (id) => lk(A.reviewer).queue({ kind: "CONNECT", contact_id: id }) },
      { label: "queue a message for a draft", foreign: draftB, target: "draft", call: (id) => lk(A.reviewer).queue({ kind: "MESSAGE", contact_id: kA.id, draft_id: id }) },
      { label: "cancel a task", foreign: tB, target: "linkedin_task", call: (id) => lk(A.reviewer).cancel(id) },
      { label: "revoke a device", foreign: deviceB, target: "companion_device", call: (id) => lk(A.admin).revoke(id) },
    ];
    const snapshot = async (): Promise<string> =>
      JSON.stringify([await dbContacts(h, org(B)), await tasksOf(B), await h.readAdmin("companion_devices", `select=*&org_id=eq.${org(B)}`), await h.readAdmin("drafts", `select=id,state,version&org_id=eq.${org(B)}`), await dbContacts(h, org(A)), await tasksOf(A)]);
    const snapshotBefore = await snapshot();
    const deniedBefore = (await audit(A, "CROSS_ORG_ACCESS_DENIED")).length;
    const deniedBeforeB = (await audit(B, "CROSS_ORG_ACCESS_DENIED")).length;
    const baselines: HttpResult[] = [];
    for (const p of pairs) baselines.push(await p.call(NO_SUCH_UUID));
    expect((await audit(A, "CROSS_ORG_ACCESS_DENIED")).length, "an id that exists nowhere is not audited").toBe(deniedBefore);
    for (const [i, p] of pairs.entries()) {
      const res = await p.call(p.foreign);
      expectCrossOrgDenied(res, baselines[i]);
      expect(res.text, `${p.label}: the answer does not carry the other organization's id`).not.toContain(p.foreign);
    }
    const rows = (await audit(A, "CROSS_ORG_ACCESS_DENIED")).slice(deniedBefore);
    expect(rows.length, "one audit row per cross-organization attempt").toBe(pairs.length);
    for (const p of pairs) {
      const row = rows.find((r) => r.target_id === p.foreign);
      expect(row, `${p.label}: audited with the foreign id`).toBeDefined();
      expect(row!.target_type, `${p.label}: the kind of the id`).toBe(p.target);
      expect(row!.actor === A.reviewer.user.id || row!.actor === A.admin.user.id, `${p.label}: the actor is the caller`).toBe(true);
    }
    expect(idsOf(rows).sort(), "no row names an id twice or an unknown id").toEqual(pairs.map((p) => p.foreign).sort());
    expect((await audit(B, "CROSS_ORG_ACCESS_DENIED")).length, "the other organization's own log has none of it").toBe(deniedBeforeB);
    expect(await snapshot(), "nothing was written in either organization").toBe(snapshotBefore);
  }, T);

  // ===================================================================================================================
  // 3. Contacts
  // ===================================================================================================================
  describe("3. contacts", () => {
    const add = (c: TestClient, companyId: string, name: string, url: string) => lk(c).addContact(companyId, { name, profile_url: url });
    const viewOf = (r: HttpResult, status = 200) => body(r, status, ContactView);

    it("a pasted link is normalised to one stored form, every other form of the same link is a duplicate, a name is trimmed; the answer has the person's id as added_by; the audit row holds ids only", async () => {
      const co = await newCompany(A);
      const m = marker(h, "n1");
      const first = viewOf(await add(A.reviewer, co.id, `  ${m.name}  `, `  HTTP://LinkedIn.com/in/${m.slug.toUpperCase()}/?utm_source=x#y  `), 201);
      expect(first).toMatchObject({ name: m.name, profile_url: m.url, connection_state: "NOT_CONNECTED", connection_changed_at: null, connection_checked_at: null, last_request_at: null, added_by: A.reviewer.user.id, company_id: co.id });
      for (const again of [`www.linkedin.com/in/${m.slug}`, `https://linkedin.com/in/${m.slug}/`, `https://www.linkedin.com/in/${m.slug.toUpperCase()}?trk=abc`, m.url]) {
        expectError(await add(A.reviewer, co.id, "Zqmark again", again), 409, "CONFLICT", LINKEDIN_CONTACT_EXISTS_MESSAGE);
      }
      const other = await newCompany(A);
      viewOf(await add(A.admin, other.id, m.name, m.url), 201); // the same person for another company, saved by an Admin
      const list = body(await lk(A.reviewer).contacts(co.id), 200, ContactList);
      expect(list).toMatchObject({ company_id: co.id, max: 10 });
      expect(list.contacts.map((c) => c.id)).toEqual([first.id]);
      const added = (await audit(A, "LINKEDIN_CONTACT_ADDED")).filter((r) => r.target_id === first.id);
      expect(added.length).toBe(1);
      expect(added[0].details).toEqual({ company_id: co.id });
      expect(added[0].actor).toBe(A.reviewer.user.id);
    }, T);

    it("a link that is not a personal profile and a name that is not a name are refused with 400 and a field message; nothing is saved", async () => {
      const co = await newCompany(A);
      const m = marker(h, "n2");
      const badLinks = [
        "https://www.linkedin.com/company/acme-ltd", "https://www.linkedin.com/in/ab", "https://example.com/in/someone", "https://user:pw@www.linkedin.com/in/someone", "https://www.linkedin.com:8443/in/someone",
        "https://www.linkedin.com/in/someone/details/experience/", "https://www.linkedin.com/pub/someone/1/2/3", "https://uk.linkedin.com/in/someone", "https://www.linkedin.com/feed/", "ftp://www.linkedin.com/in/someone",
        "", "   ", `https://www.linkedin.com/in/${"a".repeat(101)}`, `https://www.linkedin.com/in/someone/${"x".repeat(300)}`,
      ];
      for (const bad of badLinks) {
        const e = expectError(await add(A.reviewer, co.id, m.name, bad), 400, "VALIDATION_FAILED", INVALID_MESSAGE);
        expect(e.fields?.profile_url, `link ${JSON.stringify(bad.slice(0, 50))}`).toBe(LINKEDIN_PROFILE_URL_MESSAGE);
      }
      for (const bad of ["", "   ", "x".repeat(121)]) {
        const e = expectError(await add(A.reviewer, co.id, bad, m.url), 400, "VALIDATION_FAILED", INVALID_MESSAGE);
        expect(Object.keys(e.fields ?? {}), `name ${JSON.stringify(bad.slice(0, 10))}`).toContain("name");
      }
      expectError(await lk(A.reviewer).addContact(co.id, { name: m.name, profile_url: m.url, note: "x" }), 400, "VALIDATION_FAILED");
      expectError(await lk(A.reviewer).addContact(co.id, { name: m.name }), 400, "VALIDATION_FAILED");
      expectError(await lk(A.reviewer).addContact(co.id, { profile_url: m.url }), 400, "VALIDATION_FAILED");
      expectError(await lk(A.reviewer).addContact(co.id, { name: 7, profile_url: m.url }), 400, "VALIDATION_FAILED");
      expect(await dbContacts(h, org(A), `&company_id=eq.${co.id}`), "nothing was saved").toEqual([]);
      viewOf(await add(A.reviewer, co.id, "x".repeat(120), m.url), 201); // exactly 120 characters is fine
    }, T);

    it("a company has at most 10 contacts (the 11th is 409 with the fixed sentence, a removed one frees a place)", async () => {
      const co = await newCompany(A);
      const ids: string[] = [];
      for (let i = 0; i < 10; i += 1) ids.push(viewOf(await add(A.reviewer, co.id, `Zqmark cap ${i}`, `https://www.linkedin.com/in/zq-${h.runId}-cap${i}`), 201).id);
      expectError(await add(A.reviewer, co.id, "Zqmark cap 10", `https://www.linkedin.com/in/zq-${h.runId}-cap10`), 409, "CONFLICT", LINKEDIN_CONTACT_LIMIT_MESSAGE);
      expect((await dbContacts(h, org(A), `&company_id=eq.${co.id}`)).length).toBe(10);
      const del = await lk(A.reviewer).removeContact(ids[3]);
      expect(del.status).toBe(200);
      expect(del.json).toEqual({ removed: true });
      viewOf(await add(A.reviewer, co.id, "Zqmark cap again", `https://www.linkedin.com/in/zq-${h.runId}-cap10`), 201);
      const list = body(await lk(A.admin).contacts(co.id), 200, ContactList);
      expect(list.contacts.length).toBe(10);
      expect(list.contacts.map((c) => c.created_at), "oldest first").toEqual([...list.contacts.map((c) => c.created_at)].sort());
    }, T);

    it("a new NAME keeps the state and the tasks; a new LINK is another person: queued and waiting tasks are cancelled (CONTACT_CHANGED), the connection starts again, the request date is forgotten; nothing changes when nothing differs", async () => {
      const { companyId, contact, draftId } = await kit(A, "p1");
      const queued = body(await queueMessage(A.reviewer, contact.id, draftId, 5), 201, TaskView);
      expect(queued.state).toBe("QUEUED");
      const patched = (b: unknown, status = 200) => lk(A.reviewer).patchContact(contact.id, b).then((r) => (status === 200 ? viewOf(r) : r));
      expectError(await lk(A.reviewer).patchContact(contact.id, {}), 400, "VALIDATION_FAILED");
      expectError(await lk(A.reviewer).patchContact(contact.id, { name: "Zqmark x", extra: 1 }), 400, "VALIDATION_FAILED");
      expectError(await lk(A.reviewer).patchContact(contact.id, { profile_url: "https://www.linkedin.com/company/x" }), 400, "VALIDATION_FAILED");
      const auditBefore = (await audit(A, "LINKEDIN_CONTACT_UPDATED")).length;
      await patched({ name: contact.name, profile_url: contact.url }); // the same name and link: nothing differs
      expect((await audit(A, "LINKEDIN_CONTACT_UPDATED")).length, "no change, no audit row").toBe(auditBefore);
      const renamed = (await patched({ name: `${contact.name} renamed` })) as ContactView;
      expect(renamed).toMatchObject({ name: `${contact.name} renamed`, connection_state: "CONNECTED" });
      expect((await dbTask(h, org(A), queued.id)).state, "a new name leaves the task alone").toBe("QUEUED");
      const upd = (await audit(A, "LINKEDIN_CONTACT_UPDATED")).slice(auditBefore);
      expect(upd.map((r) => r.details)).toEqual([{ company_id: companyId, changed: ["name"], connection_reset: false, cancelled_tasks: 0 }]);

      // the link of a CONNECTED contact: another person
      const slug2 = `zq-${h.runId}-p1-new`;
      const moved = (await patched({ profile_url: `linkedin.com/in/${slug2}` })) as ContactView;
      expect(moved).toMatchObject({ profile_url: `https://www.linkedin.com/in/${slug2}`, connection_state: "NOT_CONNECTED", last_request_at: null });
      expect(moved.connection_changed_at, "the reset is stamped").not.toBeNull();
      const task = await dbTask(h, org(A), queued.id);
      expect(task).toMatchObject({ state: "CANCELLED", result_code: "CONTACT_CHANGED" });
      const upd2 = (await audit(A, "LINKEDIN_CONTACT_UPDATED")).slice(auditBefore + 1);
      expect(upd2.map((r) => r.details)).toEqual([{ company_id: companyId, changed: ["profile_url"], connection_reset: true, cancelled_tasks: 1 }]);
      // a link another contact of the company already has: refused before anything is cancelled
      const second = await seedContact(A, companyId, "p1b", {});
      expectError(await lk(A.reviewer).patchContact(second.id, { profile_url: moved.profile_url }), 409, "CONFLICT", LINKEDIN_CONTACT_EXISTS_MESSAGE);
      expect((await dbContact(h, org(A), second.id)).profile_url, "unchanged").toBe(second.url);
    }, T);

    it("a new link is refused while a connection request waits for the companion (BUSY) and while a device holds a task of the contact (WORKING); a new name is not refused; removing the contact is refused while a device holds a task", async () => {
      const company = await newCompany(A);
      const waiting = await seedContact(A, company.id, "bz1", {});
      const queuedConnect = body(await lk(A.reviewer).queue({ kind: "CONNECT", contact_id: waiting.id }), 201, TaskView);
      expect((await dbContact(h, org(A), waiting.id)).connection_state, "the contact waits for the companion").toBe("REQUEST_QUEUED");
      expectError(await lk(A.reviewer).patchContact(waiting.id, { profile_url: "linkedin.com/in/zq-busy-new-link" }), 409, "CONFLICT", LINKEDIN_CONNECTION_BUSY_MESSAGE);
      expect(viewOf(await lk(A.reviewer).patchContact(waiting.id, { name: "Zqmark busy renamed" })).name, "a name is fine").toBe("Zqmark busy renamed");
      expectError(await lk(A.reviewer).setConnection(waiting.id, "CONNECTED"), 409, "CONFLICT", LINKEDIN_CONNECTION_BUSY_MESSAGE);
      expect((await dbContact(h, org(A), waiting.id)).connection_state).toBe("REQUEST_QUEUED");

      // a device holds a task of a contact
      const device = await seedDevice(A);
      const k = await seedContact(A, company.id, "bz2", { state: "CONNECTED" });
      const draftId = await seedDraftOn(A, company.id, { state: "APPROVED" });
      const t = await seedTask(A, { kind: "MESSAGE", companyId: company.id, contactId: k.id, draftId, textHash: sha256("x") });
      await forceClaim(h, org(A), t, device, { claimedAgoMs: 30 * MINUTE });
      expectError(await lk(A.reviewer).patchContact(k.id, { profile_url: "linkedin.com/in/zq-working-new-link" }), 409, "CONFLICT", LINKEDIN_CONTACT_WORKING_MESSAGE);
      expectError(await lk(A.reviewer).removeContact(k.id), 409, "CONFLICT", LINKEDIN_CONTACT_WORKING_MESSAGE);
      expect((await dbContact(h, org(A), k.id)).profile_url, "unchanged").toBe(k.url);
      expect((await dbTask(h, org(A), t)).state, "the claimed task is still claimed").toBe("CLAIMED");
      expect(viewOf(await lk(A.reviewer).patchContact(k.id, { name: "Zqmark working renamed" })).name).toBe("Zqmark working renamed");
      await forceEnd(h, org(A), t, "NEEDS_PERSON", "LOGIN_NEEDED");
      expect(queuedConnect.state).toBe("QUEUED");
    }, T);

    it("the person's corrections: NOT_CONNECTED to CONNECTED and back (waiting messages run after the wait, queued ones are cancelled), the same state changes nothing, other states are 400, a pending request can be corrected", async () => {
      const k = await kit(A, "pc1", "NOT_CONNECTED");
      const m = viewOf(await lk(A.reviewer).setConnection(k.contact.id, "CONNECTED"));
      expect(m.connection_state).toBe("CONNECTED");
      expect(Date.now() - Date.parse(m.connection_changed_at!), "stamped now").toBeLessThan(2 * MINUTE);
      const setBefore = (await audit(A, "LINKEDIN_CONNECTION_SET")).length;
      expect(viewOf(await lk(A.reviewer).setConnection(k.contact.id, "CONNECTED")).connection_state, "the same state again").toBe("CONNECTED");
      expect((await audit(A, "LINKEDIN_CONNECTION_SET")).length, "no change, no audit row").toBe(setBefore);
      const queued = body(await queueMessage(A.reviewer, k.contact.id, k.draftId), 201, TaskView);
      expect(viewOf(await lk(A.admin).setConnection(k.contact.id, "NOT_CONNECTED")).connection_state).toBe("NOT_CONNECTED");
      expect(await dbTask(h, org(A), queued.id), "a queued message is cancelled when the person says the contact is not connected").toMatchObject({ state: "CANCELLED", result_code: "NOT_CONNECTED" });
      const sets = (await audit(A, "LINKEDIN_CONNECTION_SET")).slice(setBefore);
      expect(sets.map((r) => r.details)).toEqual([{ company_id: k.companyId, from: "CONNECTED", to: "NOT_CONNECTED", released_tasks: 0, cancelled_tasks: 1 }]);

      for (const bad of ["UNKNOWN", "NOT_ACCEPTED", "REQUEST_PENDING", "REQUEST_QUEUED", "", "connected", null, 7]) {
        expectError(await lk(A.reviewer).setConnection(k.contact.id, bad), 400, "VALIDATION_FAILED");
      }
      expectError(await A.reviewer.app("PUT", `/api/linkedin/contacts/${k.contact.id}/connection`, { state: "CONNECTED", extra: 1 }), 400, "VALIDATION_FAILED");

      // a pending request the person says is accepted: the waiting message gets its earliest run time (one day after, with the default wait)
      const pend = await kit(A, "pc2", "REQUEST_PENDING");
      const waitingTask = body(await queueMessage(A.reviewer, pend.contact.id, pend.draftId), 201, TaskView);
      expect(waitingTask.state).toBe("WAITING_FOR_CONNECTION");
      viewOf(await lk(A.reviewer).setConnection(pend.contact.id, "CONNECTED"));
      const after = await dbTask(h, org(A), waitingTask.id);
      expect(after.state, "one day of waiting after the acceptance").toBe("WAITING_FOR_CONNECTION");
      expect(Math.abs(Date.parse(after.run_after!) - (Date.now() + DAY)), "run_after is about a day from now").toBeLessThan(10 * MINUTE);
      // with a wait of 0 days the message is QUEUED at once
      await enable(A.admin, zone, { message_wait_days_after_accept: 0 });
      const pend0 = await kit(A, "pc3", "REQUEST_PENDING");
      const waiting0 = body(await queueMessage(A.reviewer, pend0.contact.id, pend0.draftId), 201, TaskView);
      viewOf(await lk(A.reviewer).setConnection(pend0.contact.id, "CONNECTED"));
      expect((await dbTask(h, org(A), waiting0.id)).state, "no wait: queued at once").toBe("QUEUED");
      await enable(A.admin, zone);
      // a request that was not accepted in time can be corrected too
      const na = await seedContact(A, pend0.companyId, "pc4", { state: "NOT_ACCEPTED" });
      expect(viewOf(await lk(A.reviewer).setConnection(na.id, "CONNECTED")).connection_state).toBe("CONNECTED");
    }, T);

    it("removing a contact removes its tasks, a second removal is 404, an id that is not a UUID is 404 (not a 500)", async () => {
      const k = await kit(A, "rm1", "CONNECTED");
      const t = body(await queueMessage(A.reviewer, k.contact.id, k.draftId), 201, TaskView);
      const open = await seedContact(A, k.companyId, "rm2", { state: "REQUEST_PENDING" });
      const draft2 = await seedDraftOn(A, k.companyId, { state: "APPROVED", version: 2 });
      const waiting = body(await queueMessage(A.reviewer, open.id, draft2), 201, TaskView);
      const removed = (await audit(A, "LINKEDIN_CONTACT_REMOVED")).length;
      const res = await lk(A.reviewer).removeContact(k.contact.id);
      expect(res.status).toBe(200);
      expect(res.json).toEqual({ removed: true });
      expect(await tasksOf(A, `&id=eq.${t.id}`), "its task is gone with it").toEqual([]);
      expect((await dbTask(h, org(A), waiting.id)).state, "another contact's task is untouched").toBe("WAITING_FOR_CONNECTION");
      const rows = (await audit(A, "LINKEDIN_CONTACT_REMOVED")).slice(removed);
      expect(rows.map((r) => r.details)).toEqual([{ company_id: k.companyId, removed_tasks: 1 }]);
      expectError(await lk(A.reviewer).removeContact(k.contact.id), 404, "NOT_FOUND");
      expect((body(await lk(A.reviewer).contacts(k.companyId), 200, ContactList)).contacts.map((c) => c.id)).toEqual([open.id]);
      expectError(await lk(A.reviewer).removeContact("not-a-uuid"), 404, "NOT_FOUND");
      expectError(await lk(A.reviewer).patchContact("not-a-uuid", { name: "x" }), 404, "NOT_FOUND");
      expectError(await lk(A.reviewer).contacts("not-a-uuid"), 404, "NOT_FOUND");
    }, T);
  });

  // ===================================================================================================================
  // 4. The queue
  // ===================================================================================================================
  describe("4. queueing", () => {
    it("a connection request: queued for a contact that can be asked; every other state and the 90-day rule are 409 with a fixed sentence; the contact waits as REQUEST_QUEUED", async () => {
      const company = await newCompany(A);
      const queuedBefore = (await audit(A, "LINKEDIN_TASK_QUEUED")).length;
      const fresh = await seedContact(A, company.id, "qc1", {});
      const view = body(await lk(A.reviewer).queue({ kind: "CONNECT", contact_id: fresh.id }), 201, TaskView);
      expect(view).toMatchObject({ kind: "CONNECT", state: "QUEUED", company_id: company.id, company_name: company.name, contact_id: fresh.id, contact_name: fresh.name, draft_id: null, draft_version: null, queued_by: A.reviewer.user.id, attempts: 0, claimed_at: null, finished_at: null, result_code: null, needs_person_code: null, outreach_id: null });
      expect((await dbContact(h, org(A), fresh.id)).connection_state).toBe("REQUEST_QUEUED");
      const queued = (await audit(A, "LINKEDIN_TASK_QUEUED")).slice(queuedBefore);
      expect(queued.map((r) => r.details)).toEqual([{ kind: "CONNECT", state: "QUEUED", company_id: company.id, contact_id: fresh.id }]);
      for (const state of ["REQUEST_QUEUED", "REQUEST_PENDING", "CONNECTED"] as const) {
        const k = await seedContact(A, company.id, `qc-${state.toLowerCase()}`, { state });
        const n = (await tasksOf(A)).length;
        const q = (await audit(A, "LINKEDIN_TASK_QUEUED")).length;
        await refusedQueue(A, await lk(A.reviewer).queue({ kind: "CONNECT", contact_id: k.id }), 409, "CONFLICT", LINKEDIN_CONNECT_NOT_NEEDED_MESSAGE, `a ${state} contact`, n, q);
      }
      // the 90-day rule: a request less than 90 days ago blocks; a request 100 days ago does not
      for (const [state, agoDays, ok] of [["NOT_CONNECTED", 10, false], ["NOT_CONNECTED", 100, true], ["NOT_ACCEPTED", 10, false], ["NOT_ACCEPTED", 100, true], ["UNKNOWN", 1, false], ["UNKNOWN", 100, true]] as const) {
        const k = await seedContact(A, company.id, `qr-${state.toLowerCase()}${agoDays}`, { state, requestAgoMs: agoDays * DAY, changedAgoMs: 2 * HOUR });
        const n = (await tasksOf(A)).length;
        const q = (await audit(A, "LINKEDIN_TASK_QUEUED")).length;
        const res = await lk(A.reviewer).queue({ kind: "CONNECT", contact_id: k.id });
        if (ok) {
          expect(body(res, 201, TaskView).state, `${state} asked ${agoDays} days ago`).toBe("QUEUED");
          expect((await dbContact(h, org(A), k.id)).connection_state).toBe("REQUEST_QUEUED");
        } else {
          await refusedQueue(A, res, 409, "CONFLICT", LINKEDIN_REREQUEST_BLOCKED_MESSAGE, `${state} asked ${agoDays} days ago`, n, q);
          expect((await dbContact(h, org(A), k.id)).connection_state, "the contact is not touched by a refusal").toBe(state);
        }
      }
    }, T);

    it("a company that is on hold, suppressed, an existing client or a duplicate takes nothing (CONNECT or MESSAGE: 409 with the fixed sentence)", async () => {
      for (const status of ["ON_HOLD", "SUPPRESSED", "BLOCKED_EXISTING_CLIENT", "DUPLICATE"]) {
        const k = await kit(A, `bl-${status.toLowerCase().slice(0, 5)}`, "CONNECTED");
        const fresh = await seedContact(A, k.companyId, `bl2-${status.toLowerCase().slice(0, 5)}`, {});
        await setCompanyStatus(A, k.companyId, status);
        const n = (await tasksOf(A)).length;
        const q = (await audit(A, "LINKEDIN_TASK_QUEUED")).length;
        await refusedQueue(A, await lk(A.reviewer).queue({ kind: "CONNECT", contact_id: fresh.id }), 409, "CONFLICT", LINKEDIN_COMPANY_BLOCKED_MESSAGE, `CONNECT for ${status}`, n, q);
        await refusedQueue(A, await queueMessage(A.reviewer, k.contact.id, k.draftId), 409, "CONFLICT", LINKEDIN_COMPANY_BLOCKED_MESSAGE, `MESSAGE for ${status}`, n, q);
        expect((await dbContact(h, org(A), fresh.id)).connection_state, "the contact is not touched").toBe("NOT_CONNECTED");
      }
    }, T);

    it("a message: the approved draft is queued with the SHA-256 of its text, the follow-up choice and the person; a repeat is 409; a draft that is not approved, not the newest, empty-of-room or too long is refused; exactly 2000 characters is accepted", async () => {
      const k = await kit(A, "qm1", "CONNECTED");
      const text = await draftTextOf(h, org(A), k.draftId);
      const draft = await dbDraft(h, org(A), k.draftId);
      expect(text).toBe(messageText(draft.segments));
      const queued = body(await queueMessage(A.reviewer, k.contact.id, k.draftId, 5), 201, TaskView);
      expect(queued).toMatchObject({ kind: "MESSAGE", state: "QUEUED", draft_id: k.draftId, draft_version: 1, contact_id: k.contact.id, queued_by: A.reviewer.user.id, company_id: k.companyId });
      const row = await dbTask(h, org(A), queued.id);
      expect(row.text_hash, "the stored hash is the independent SHA-256 of the text; the text itself is stored nowhere").toBe(sha256(text));
      expect(row.follow_up_days).toBe(5);
      expect(JSON.stringify(row), "the task row never holds the text").not.toContain(text.slice(0, 30));
      const audits = (await audit(A, "LINKEDIN_TASK_QUEUED")).filter((r) => r.target_id === queued.id);
      expect(audits.map((r) => r.details)).toEqual([{ kind: "MESSAGE", state: "QUEUED", company_id: k.companyId, contact_id: k.contact.id, draft_id: k.draftId, draft_version: 1, follow_up_days: 5 }]);
      expect(JSON.stringify(audits), "no text and no hash in the audit row").not.toContain(text.slice(0, 30));
      expect(JSON.stringify(audits)).not.toContain(row.text_hash!);

      const n = (await tasksOf(A)).length;
      const q = (await audit(A, "LINKEDIN_TASK_QUEUED")).length;
      await refusedQueue(A, await queueMessage(A.reviewer, k.contact.id, k.draftId), 409, "CONFLICT", LINKEDIN_ALREADY_QUEUED_MESSAGE, "the same draft again", n, q);

      // states of a draft
      for (const state of ["DRAFT_READY", "REJECTED", "EXPORTED"] as const) {
        const company = await newCompany(A);
        const c = await seedContact(A, company.id, `qm-${state.toLowerCase().slice(0, 5)}`, { state: "CONNECTED" });
        const d = await seedDraftOn(A, company.id, { state });
        await refusedQueue(A, await queueMessage(A.reviewer, c.id, d), 409, "CONFLICT", LINKEDIN_NOT_APPROVED_MESSAGE, `a ${state} draft`, (await tasksOf(A)).length, (await audit(A, "LINKEDIN_TASK_QUEUED")).length);
      }
      // not the newest
      const old = await kit(A, "qm2", "CONNECTED");
      await seedDraftOn(A, old.companyId, { state: "DRAFT_READY", version: 2 });
      await refusedQueue(A, await queueMessage(A.reviewer, old.contact.id, old.draftId), 409, "CONFLICT", NEWER_VERSION_MESSAGE, "an older version", (await tasksOf(A)).length, (await audit(A, "LINKEDIN_TASK_QUEUED")).length);
      // the length: 2000 is the most
      const lenCompany = await newCompany(A);
      const lenContact = await seedContact(A, lenCompany.id, "qm3", { state: "CONNECTED" });
      const longDraft = await seedLongDraft(A, lenCompany.id, LINKEDIN_MESSAGE_MAX_CHARS + 1, { version: 1 });
      await refusedQueue(A, await queueMessage(A.reviewer, lenContact.id, longDraft), 409, "CONFLICT", LINKEDIN_TEXT_TOO_LONG_MESSAGE, "2001 characters", (await tasksOf(A)).length, (await audit(A, "LINKEDIN_TASK_QUEUED")).length);
      const exactCompany = await newCompany(A);
      const exactContact = await seedContact(A, exactCompany.id, "qm4", { state: "CONNECTED" });
      const exactDraft = await seedLongDraft(A, exactCompany.id, LINKEDIN_MESSAGE_MAX_CHARS);
      expect(body(await queueMessage(A.reviewer, exactContact.id, exactDraft), 201, TaskView).state, "exactly 2000 characters").toBe("QUEUED");
      // a contact of another company than the draft's
      const stranger = await seedContact(A, lenCompany.id, "qm5", { state: "CONNECTED" });
      const e = expectError(await queueMessage(A.reviewer, stranger.id, exactDraft), 400, "VALIDATION_FAILED", INVALID_MESSAGE);
      expect(e.fields?.contact_id).toBe(LINKEDIN_CONTACT_COMPANY_MESSAGE);
    }, T);

    it("a message for each connection state: CONNECTED is queued, a request that is queued or pending makes it wait, every other state is 409 NOT_CONNECTED", async () => {
      for (const [state, expected] of [["CONNECTED", "QUEUED"], ["REQUEST_PENDING", "WAITING_FOR_CONNECTION"], ["REQUEST_QUEUED", "WAITING_FOR_CONNECTION"], ["NOT_CONNECTED", null], ["NOT_ACCEPTED", null], ["UNKNOWN", null]] as const) {
        const company = await newCompany(A);
        const c = await seedContact(A, company.id, `qs-${state.toLowerCase().slice(0, 6)}`, { state });
        const d = await seedDraftOn(A, company.id, { state: "APPROVED" });
        const n = (await tasksOf(A)).length;
        const q = (await audit(A, "LINKEDIN_TASK_QUEUED")).length;
        const res = await queueMessage(A.reviewer, c.id, d);
        if (expected) expect(body(res, 201, TaskView).state, `a ${state} contact`).toBe(expected);
        else await refusedQueue(A, res, 409, "CONFLICT", LINKEDIN_NOT_CONNECTED_MESSAGE, `a ${state} contact`, n, q);
      }
    }, T);

    it("the follow-up choice: 3, 5, 7, none or left out are accepted and stored; anything else is 400 and queues nothing", async () => {
      for (const [choice, stored] of [[3, 3], [7, 7], [null, null], [undefined, null]] as const) {
        const k = await kit(A, `qf${String(choice)}`.slice(0, 12), "CONNECTED");
        const v = body(await queueMessage(A.reviewer, k.contact.id, k.draftId, choice), 201, TaskView);
        expect((await dbTask(h, org(A), v.id)).follow_up_days, `follow_up_days ${String(choice)}`).toBe(stored);
      }
      const k = await kit(A, "qf-bad", "CONNECTED");
      const n = (await tasksOf(A)).length;
      for (const bad of [4, 0, 1, 14, "5", true, [5]]) {
        const e = expectError(await queueMessage(A.reviewer, k.contact.id, k.draftId, bad), 400, "VALIDATION_FAILED", INVALID_MESSAGE);
        expect(Object.keys(e.fields ?? {}).join(","), `follow_up_days ${JSON.stringify(bad)}`).toContain("follow_up_days");
      }
      expectError(await lk(A.reviewer).queue({ kind: "MESSAGE", contact_id: k.contact.id }), 400, "VALIDATION_FAILED");
      expectError(await lk(A.reviewer).queue({ kind: "MESSAGE", draft_id: k.draftId }), 400, "VALIDATION_FAILED");
      expectError(await lk(A.reviewer).queue({ kind: "CONNECT", contact_id: "not-a-uuid" }), 400, "VALIDATION_FAILED");
      expectError(await lk(A.reviewer).queue({ kind: "CONNECT", contact_id: k.contact.id, draft_id: k.draftId }), 400, "VALIDATION_FAILED");
      expectError(await lk(A.reviewer).queue({ kind: "SHOUT", contact_id: k.contact.id }), 400, "VALIDATION_FAILED");
      expect((await tasksOf(A)).length, "nothing was queued").toBe(n);
    }, T);

    it("a message that may already be in someone's inbox (an earlier task of the draft ended DELIVERY_UNKNOWN) is never queued again; a cancelled or a needs-person task of another kind does not block", async () => {
      const k = await kit(A, "qu1", "CONNECTED");
      const device = await seedDevice(A);
      const first = body(await queueMessage(A.reviewer, k.contact.id, k.draftId), 201, TaskView);
      await forceClaim(h, org(A), first.id, device, { claimedAgoMs: 30 * MINUTE });
      await forceEnd(h, org(A), first.id, "NEEDS_PERSON", "DELIVERY_UNKNOWN");
      const n = (await tasksOf(A)).length;
      const q = (await audit(A, "LINKEDIN_TASK_QUEUED")).length;
      await refusedQueue(A, await queueMessage(A.reviewer, k.contact.id, k.draftId), 409, "CONFLICT", LINKEDIN_DELIVERY_UNKNOWN_MESSAGE, "a delivery of unknown outcome", n, q);
      // another needs-person code does not block (nothing may have been sent)
      const k2 = await kit(A, "qu2", "CONNECTED");
      const second = body(await queueMessage(A.reviewer, k2.contact.id, k2.draftId), 201, TaskView);
      await forceClaim(h, org(A), second.id, device, { claimedAgoMs: 20 * MINUTE });
      await forceEnd(h, org(A), second.id, "NEEDS_PERSON", "LOGIN_NEEDED");
      expect(body(await queueMessage(A.reviewer, k2.contact.id, k2.draftId), 201, TaskView).state, "queued again after LOGIN_NEEDED").toBe("QUEUED");
    }, T);

    it("the task list: active (oldest first), finished and all (newest first) with names for Reviewer and Admin; a bad filter is 400", async () => {
      const active = body(await lk(A.reviewer).tasks("active"), 200, TaskList);
      expect(active.items.length).toBeGreaterThan(0);
      for (const t of active.items) expect(["QUEUED", "WAITING_FOR_CONNECTION", "CLAIMED"]).toContain(t.state);
      expect(active.items.map((t) => t.queued_at), "oldest first").toEqual([...active.items.map((t) => t.queued_at)].sort());
      expect(active.total).toBeGreaterThanOrEqual(active.items.length);
      expect(active.items.every((t) => (t.contact_name ?? "").length > 0 && t.company_name.length > 0), "names for a Reviewer").toBe(true);
      const finished = body(await lk(A.admin).tasks("finished"), 200, TaskList);
      for (const t of finished.items) expect(["COMPLETED", "FAILED", "CANCELLED", "NEEDS_PERSON"]).toContain(t.state);
      expect(finished.items.length, "tasks were cancelled and ended above").toBeGreaterThan(0);
      const all = body(await lk(A.reviewer).tasks("all"), 200, TaskList);
      expect(all.total).toBe(active.total + finished.total);
      expect(body(await lk(A.reviewer).tasks(), 200, TaskList).total, "no filter means active").toBe(active.total);
      expectError(await lk(A.reviewer).tasks("bogus"), 400, "VALIDATION_FAILED");
      expectError(await A.reviewer.app("GET", "/api/linkedin/tasks?state=active&x=1"), 400, "VALIDATION_FAILED");
    }, T);
  });

  // ===================================================================================================================
  // 5. Cancel
  // ===================================================================================================================
  it("5. cancel: a queued or waiting task is cancelled by a person (code CANCELLED_BY_PERSON, a connection request puts its contact back to NOT_CONNECTED); a claimed or finished task is 409; unknown and malformed ids are 404", async () => {
    const company = await newCompany(A);
    const device = await seedDevice(A);
    // a queued connection request
    const k1 = await seedContact(A, company.id, "cn1", {});
    const connect = body(await lk(A.reviewer).queue({ kind: "CONNECT", contact_id: k1.id }), 201, TaskView);
    const cancelled = body(await lk(A.reviewer).cancel(connect.id), 200, TaskView);
    expect(cancelled).toMatchObject({ id: connect.id, state: "CANCELLED", result_code: "CANCELLED_BY_PERSON" });
    expect(cancelled.finished_at).not.toBeNull();
    expect((await dbContact(h, org(A), k1.id)).connection_state, "the contact is free again").toBe("NOT_CONNECTED");
    const rows = (await audit(A, "LINKEDIN_TASK_CANCELLED")).filter((r) => r.target_id === connect.id);
    expect(rows.map((r) => r.details)).toEqual([{ kind: "CONNECT", code: "CANCELLED_BY_PERSON", company_id: company.id, contact_id: k1.id }]);
    expect(rows[0].actor).toBe(A.reviewer.user.id);
    expectError(await lk(A.reviewer).cancel(connect.id), 409, "CONFLICT", LINKEDIN_TASK_FINAL_MESSAGE);
    expect((await audit(A, "LINKEDIN_TASK_CANCELLED")).filter((r) => r.target_id === connect.id).length, "a refusal writes nothing").toBe(1);
    // a waiting message, and the draft can be queued again afterwards
    const pend = await kit(A, "cn2", "REQUEST_PENDING");
    const waiting = body(await queueMessage(A.reviewer, pend.contact.id, pend.draftId), 201, TaskView);
    expect(body(await lk(A.admin).cancel(waiting.id), 200, TaskView).state).toBe("CANCELLED");
    expect(body(await queueMessage(A.reviewer, pend.contact.id, pend.draftId), 201, TaskView).state, "the draft is free again after a cancel").toBe("WAITING_FOR_CONNECTION");
    // claimed and finished tasks
    const conn = await kit(A, "cn3", "CONNECTED");
    const claimed = body(await queueMessage(A.reviewer, conn.contact.id, conn.draftId), 201, TaskView);
    await forceClaim(h, org(A), claimed.id, device, { claimedAgoMs: 30 * MINUTE });
    expectError(await lk(A.reviewer).cancel(claimed.id), 409, "CONFLICT", LINKEDIN_TASK_FINAL_MESSAGE);
    expect((await dbTask(h, org(A), claimed.id)).state, "still claimed").toBe("CLAIMED");
    await forceEnd(h, org(A), claimed.id, "COMPLETED", "DELIVERED");
    expectError(await lk(A.reviewer).cancel(claimed.id), 409, "CONFLICT", LINKEDIN_TASK_FINAL_MESSAGE);
    expectError(await lk(A.reviewer).cancel(NO_SUCH_UUID), 404, "NOT_FOUND");
    expectError(await lk(A.reviewer).cancel("not-a-uuid"), 404, "NOT_FOUND");
  }, T);

  // ===================================================================================================================
  // 6. Usage
  // ===================================================================================================================
  it("6. usage: what the companion did today, this hour and this week (fabricated claims at known times; a task that is only held counts nothing), the limits, the queue and the contacts; every role reads it; no name", async () => {
    const limits = { connect_daily: 7, connect_hourly: 3, connect_weekly: 30, message_daily: 11, message_hourly: 4, check_daily: 9, min_gap_minutes: 3 };
    await enable(C.admin, zone, { limits });
    const device = await seedDevice(C);
    /** A task of its own company (a company holds at most 10 contacts) that was claimed `agoMs` ago and ended. */
    const claim = async (kind: "CONNECT" | "MESSAGE" | "CHECK_CONNECTION", agoMs: number, tag: string) => {
      const company = await newCompany(C);
      let id: string;
      if (kind === "CONNECT") id = await seedTask(C, { kind, companyId: company.id, contactId: (await seedContact(C, company.id, tag, { state: "REQUEST_QUEUED" })).id });
      else if (kind === "CHECK_CONNECTION") id = await seedTask(C, { kind, companyId: company.id, contactId: (await seedContact(C, company.id, tag, { state: "REQUEST_PENDING" })).id });
      else {
        const c = await seedContact(C, company.id, tag, { state: "CONNECTED" });
        const d = await seedDraftOn(C, company.id, { state: "APPROVED" });
        id = await seedTask(C, { kind, companyId: company.id, contactId: c.id, draftId: d, textHash: sha256(tag) });
      }
      await forceClaim(h, org(C), id, device, { claimedAgoMs: agoMs });
      await forceEnd(h, org(C), id, "COMPLETED", kind === "CONNECT" ? "REQUESTED" : kind === "MESSAGE" ? "DELIVERED" : "STILL_PENDING");
    };
    await claim("CONNECT", 10 * MINUTE, "u1"); // today, this hour, this week
    await claim("CONNECT", 80 * MINUTE, "u2"); // today and this week (the zone is far from its midnight: 80 minutes ago is still today)
    await claim("CONNECT", 3 * DAY, "u3"); // this week only
    await claim("MESSAGE", 20 * MINUTE, "u4"); // today and this hour
    await claim("CHECK_CONNECTION", 5 * MINUTE, "u5"); // today (checks have no hourly or weekly count)
    // open tasks by state: one held by a device (no claim time), one queued, one waiting, one that needs a person (claimed 40 hours ago: this week, not today)
    const company = await newCompany(C);
    const heldContact = await seedContact(C, company.id, "u6", { state: "REQUEST_QUEUED" });
    await forceClaim(h, org(C), await seedTask(C, { kind: "CONNECT", companyId: company.id, contactId: heldContact.id }), await seedDevice(C));
    const queuedContact = await seedContact(C, company.id, "u7", { state: "REQUEST_QUEUED" });
    await seedTask(C, { kind: "CONNECT", companyId: company.id, contactId: queuedContact.id });
    const waitContact = await seedContact(C, company.id, "u8", { state: "REQUEST_PENDING" });
    await seedTask(C, { kind: "MESSAGE", state: "WAITING_FOR_CONNECTION", companyId: company.id, contactId: waitContact.id, draftId: await seedDraftOn(C, company.id, { state: "APPROVED" }), textHash: sha256("w") });
    const needsContact = await seedContact(C, company.id, "u9", { state: "REQUEST_QUEUED" });
    const needs = await seedTask(C, { kind: "CONNECT", companyId: company.id, contactId: needsContact.id });
    await forceClaim(h, org(C), needs, await seedDevice(C), { claimedAgoMs: 40 * HOUR });
    await forceEnd(h, org(C), needs, "NEEDS_PERSON", "LOGIN_NEEDED");

    const seen: string[] = [];
    for (const [who, c] of [["researcher", C.researcher], ["reviewer", C.reviewer], ["admin", C.admin]] as const) {
      const res = await lk(c).usage();
      seen.push(res.text);
      const u = body(res, 200, LinkedinUsage);
      // CR-018 F2/F3 added `search` and `reply_check` counters (zero here: this case fabricates only the CR-016 kinds), so the numbers are compared without their zeros
      const nonZero = (o: Record<string, number>): Record<string, number> => Object.fromEntries(Object.entries(o).filter(([, n]) => n !== 0));
      expect(nonZero(u.day), `${who}: today`).toEqual({ connect: 2, message: 1, check: 1 });
      expect(u.day.search + u.day.reply_check, `${who}: nothing searched or read today`).toBe(0);
      expect(nonZero(u.hour), `${who}: this hour`).toEqual({ connect: 1, message: 1 });
      expect(nonZero(u.week), `${who}: this week`).toEqual({ connect: 4 });
      // the seven CR-016 limits are exactly the saved ones; the three CR-018 limits are optional and read as their defaults
      expect(u.limits, `${who}: the limits`).toMatchObject(limits);
      expect(u.tasks, `${who}: open tasks`).toEqual({ queued: 1, waiting: 1, claimed: 1, needs_person: 1 });
      expect(u.contacts, `${who}: contacts`).toEqual({ total: 9, connected: 1, pending: 2 });
      if (u.next_allowed_at !== null) expect(Date.parse(u.next_allowed_at), `${who}: the next time is not in the past`).toBeGreaterThan(Date.now() - 2 * MINUTE);
    }
    expect(leaksIn(seen, ["Zqmark"]), "the numbers carry no name").toEqual([]);
  }, T);

  // ===================================================================================================================
  // 7. Settings, control, devices
  // ===================================================================================================================
  describe("7. settings, switches and devices", () => {
    it("an organization that never saved settings reads the defaults, switched off, with its ceilings; every role reads them; an Admin's save is read back exactly", async () => {
      const fresh = await makeLight(h, "c16e3d");
      for (const [who, c] of [["researcher", fresh.researcher], ["reviewer", fresh.reviewer], ["admin", fresh.admin]] as const) {
        const res = await lk(c).settings();
        const v = body(res, 200, LinkedinSettingsView);
        expectNoStore(res, `settings for ${who}`);
        expect(v, `${who}`).toMatchObject({ ...LINKEDIN_SETTINGS_DEFAULTS, paused: false, pause_reason: null, paused_at: null, kill_switch: false, devices: 0, updated_at: null });
        expect(v.ceilings).toEqual({ ...LINKEDIN_LIMIT_CEILINGS, min_gap_floor: 2 });
      }
      expect(await dbSettings(h, org(fresh)), "reading creates no row").toBeNull();
      const input = { enabled: true, limits: { message_daily: 13, message_hourly: 4, min_gap_minutes: 7, connect_daily: 9, connect_hourly: 3, connect_weekly: 44, check_daily: 21 }, window_start: "09:30", window_end: "17:45", weekdays_only: false, timezone: "Asia/Tokyo", request_expiry_days: 30, message_wait_days_after_accept: 3 };
      const saved = body(await lk(fresh.admin).saveSettings(input), 200, LinkedinSettingsView);
      expect(saved).toMatchObject({ ...input, paused: false, kill_switch: false });
      expect(saved.updated_at).not.toBeNull();
      expect(body(await lk(fresh.researcher).settings(), 200, LinkedinSettingsView)).toMatchObject(input);
      const row = await dbSettings(h, org(fresh));
      expect(row).toMatchObject({ enabled: true, message_daily: 13, min_gap_minutes: 7, connect_weekly: 44, timezone: "Asia/Tokyo", request_expiry_days: 30, message_wait_days_after_accept: 3, updated_by: fresh.admin.user.id });
      const saves = await audit(fresh, "LINKEDIN_SETTINGS_SAVED");
      expect(saves.length).toBe(1);
      expect(saves[0].details).toEqual({ changed: ["created"], enabled: true });
      const second = await lk(fresh.admin).saveSettings({ ...input, limits: { ...input.limits, message_daily: 14 } });
      expect(second.status).toBe(200);
      expect((await audit(fresh, "LINKEDIN_SETTINGS_SAVED"))[1].details).toEqual({ changed: ["limits.message_daily"], enabled: true });
      // the ceilings themselves are accepted
      const top = { ...input, limits: { message_daily: 40, message_hourly: 10, min_gap_minutes: 60, connect_daily: 25, connect_hourly: 5, connect_weekly: 100, check_daily: 100 }, request_expiry_days: 60, message_wait_days_after_accept: 14 };
      expect((await lk(fresh.admin).saveSettings(top)).status, "every ceiling exactly").toBe(200);
      const bottom = { ...input, limits: { message_daily: 0, message_hourly: 0, min_gap_minutes: 2, connect_daily: 0, connect_hourly: 0, connect_weekly: 0, check_daily: 0 }, request_expiry_days: 7, message_wait_days_after_accept: 0 };
      expect((await lk(fresh.admin).saveSettings(bottom)).status, "every floor exactly").toBe(200);
    }, T);

    it("an invalid save is 400 and changes nothing: every ceiling and floor, the window, the time format, the zone, the expiry, the wait, unknown and missing keys, wrong types", async () => {
      const good = { enabled: true, limits: { message_daily: 10, message_hourly: 3, min_gap_minutes: 5, connect_daily: 8, connect_hourly: 2, connect_weekly: 40, check_daily: 30 }, window_start: "08:00", window_end: "18:00", weekdays_only: true, timezone: "Europe/London", request_expiry_days: 21, message_wait_days_after_accept: 1 };
      body(await lk(C.admin).saveSettings(good), 200, LinkedinSettingsView);
      const before = JSON.stringify(await dbSettings(h, org(C)));
      const savesBefore = (await audit(C, "LINKEDIN_SETTINGS_SAVED")).length;
      const limit = (k: string, v: unknown) => ({ ...good, limits: { ...good.limits, [k]: v } });
      const cases: [string, unknown][] = [
        ["message_daily 41", limit("message_daily", 41)], ["message_hourly 11", limit("message_hourly", 11)], ["min_gap 61", limit("min_gap_minutes", 61)], ["min_gap 1", limit("min_gap_minutes", 1)], ["connect_daily 26", limit("connect_daily", 26)],
        ["connect_hourly 6", limit("connect_hourly", 6)], ["connect_weekly 101", limit("connect_weekly", 101)], ["check_daily 101", limit("check_daily", 101)], ["a negative limit", limit("message_daily", -1)], ["a fractional limit", limit("message_daily", 2.5)],
        ["a string limit", limit("message_daily", "5")], ["an unknown limit", limit("surprise", 1)], ["a missing limit", { ...good, limits: { message_daily: 1 } }], ["no limits", without(good, "limits")],
        ["a window that ends before it starts", { ...good, window_start: "18:00", window_end: "08:00" }], ["an empty window", { ...good, window_start: "08:00", window_end: "08:00" }], ["a time without its leading zero", { ...good, window_start: "8:00" }],
        ["a time of 24:00", { ...good, window_end: "24:00" }], ["a time with seconds", { ...good, window_end: "18:00:00" }], ["an unknown time zone", { ...good, timezone: "Mars/Olympus" }], ["an empty time zone", { ...good, timezone: "" }],
        ["an expiry of 6 days", { ...good, request_expiry_days: 6 }], ["an expiry of 61 days", { ...good, request_expiry_days: 61 }], ["a wait of 15 days", { ...good, message_wait_days_after_accept: 15 }], ["a negative wait", { ...good, message_wait_days_after_accept: -1 }],
        ["an unknown key", { ...good, surprise: true }], ["enabled as a word", { ...good, enabled: "yes" }], ["weekdays_only missing", without(good, "weekdays_only")], ["an empty body", {}], ["null", null], ["an array", []],
      ];
      for (const [label, input] of cases) {
        const res = await lk(C.admin).saveSettings(input);
        expectError(res, 400, "VALIDATION_FAILED");
        expect(JSON.stringify(await dbSettings(h, org(C))), `${label}: the row is as it was`).toBe(before);
      }
      const tz = expectError(await lk(C.admin).saveSettings({ ...good, timezone: "Mars/Olympus" }), 400, "VALIDATION_FAILED");
      expect(tz.fields?.timezone).toBe(LINKEDIN_TIMEZONE_MESSAGE);
      expect(expectError(await lk(C.admin).saveSettings({ ...good, window_start: "18:00", window_end: "08:00" }), 400, "VALIDATION_FAILED").fields?.window_end, "the window message is on window_end").toBeTruthy();
      expect((await audit(C, "LINKEDIN_SETTINGS_SAVED")).length, "refused saves are not audited").toBe(savesBefore);
    }, T);

    it("the switches in their order (DISABLED, then KILL_SWITCH, then PAUSED), each idempotent with one audit row; KILL cancels every queued and waiting task and leaves a claimed one; the contact of a cancelled request is free again", async () => {
      const w = await makeLight(h, "c16e3e");
      await enable(w.admin, zone);
      const device = await seedDevice(w);
      const k = await kit(w, "sw1", "CONNECTED");
      const k2 = await kit(w, "sw2", "REQUEST_PENDING");
      const q1 = body(await queueMessage(w.reviewer, k.contact.id, k.draftId), 201, TaskView);
      const q2 = body(await queueMessage(w.reviewer, k2.contact.id, k2.draftId), 201, TaskView);
      const free = await seedContact(w, k.companyId, "sw3", {});
      const q3 = body(await lk(w.reviewer).queue({ kind: "CONNECT", contact_id: free.id }), 201, TaskView);
      const held = await kit(w, "sw4", "CONNECTED");
      const q4 = body(await queueMessage(w.reviewer, held.contact.id, held.draftId), 201, TaskView);
      await forceClaim(h, org(w), q4.id, device, { claimedAgoMs: 30 * MINUTE });

      // idempotence: pause twice, resume twice
      expect(body(await lk(w.admin).control("PAUSE"), 200, LinkedinSettingsView)).toMatchObject({ paused: true, pause_reason: "MANUAL" });
      await lk(w.admin).control("PAUSE");
      expect((await audit(w, "LINKEDIN_PAUSED")).length, "pause twice, one row").toBe(1);
      expect((await audit(w, "LINKEDIN_PAUSED"))[0].details).toEqual({ reason: "MANUAL" });
      expectError(await queueMessage(w.reviewer, held.contact.id, held.draftId), 409, "CONFLICT", LINKEDIN_PAUSED_MESSAGE);
      expect(body(await lk(w.admin).control("RESUME"), 200, LinkedinSettingsView)).toMatchObject({ paused: false, pause_reason: null, paused_at: null });
      await lk(w.admin).control("RESUME");
      expect((await audit(w, "LINKEDIN_RESUMED")).length, "resume twice, one row").toBe(1);
      expect((await audit(w, "LINKEDIN_RESUMED"))[0].details).toEqual({ previous_reason: "MANUAL" });

      // kill: every queued and waiting task is cancelled, the claimed one is left
      const killed = body(await lk(w.admin).control("KILL"), 200, LinkedinSettingsView);
      expect(killed.kill_switch).toBe(true);
      for (const id of [q1.id, q2.id, q3.id]) expect(await dbTask(h, org(w), id), `task ${id}`).toMatchObject({ state: "CANCELLED", result_code: "KILL_SWITCH" });
      expect((await dbTask(h, org(w), q4.id)).state, "a claimed task finishes").toBe("CLAIMED");
      expect((await dbContact(h, org(w), free.id)).connection_state, "the cancelled request freed its contact").toBe("NOT_CONNECTED");
      await lk(w.admin).control("KILL");
      const kills = await audit(w, "LINKEDIN_KILL_SWITCH_SET");
      expect(kills.length, "kill twice, one row").toBe(1);
      expect(kills[0].details).toEqual({ cancelled: 3 });
      // the order of the refusals: switched off, then killed, then paused
      await lk(w.admin).control("PAUSE");
      const off = await lk(w.admin).saveSettings({ ...settingsOf(await lk(w.admin).settings()), enabled: false });
      expect(off.status).toBe(200);
      expectError(await queueMessage(w.reviewer, k.contact.id, k.draftId), 409, "CONFLICT", LINKEDIN_DISABLED_MESSAGE);
      expectError(await lk(w.reviewer).queue({ kind: "CONNECT", contact_id: free.id }), 409, "CONFLICT", LINKEDIN_DISABLED_MESSAGE);
      await enable(w.admin, zone);
      expectError(await queueMessage(w.reviewer, k.contact.id, k.draftId), 409, "CONFLICT", LINKEDIN_KILLED_MESSAGE);
      await lk(w.admin).control("CLEAR_KILL");
      await lk(w.admin).control("CLEAR_KILL");
      expect((await audit(w, "LINKEDIN_KILL_SWITCH_CLEARED")).length, "clear twice, one row").toBe(1);
      expectError(await queueMessage(w.reviewer, k.contact.id, k.draftId), 409, "CONFLICT", LINKEDIN_PAUSED_MESSAGE);
      await lk(w.admin).control("RESUME");
      expect(body(await queueMessage(w.reviewer, k.contact.id, k.draftId), 201, TaskView).state, "everything is clear: queued").toBe("QUEUED");
      expectError(await lk(w.admin).control("BOGUS"), 400, "VALIDATION_FAILED");
      expectError(await w.admin.app("POST", "/api/linkedin/control", { action: "PAUSE", extra: 1 }), 400, "VALIDATION_FAILED");
      expectError(await w.admin.app("POST", "/api/linkedin/control", {}), 400, "VALIDATION_FAILED");
    }, T);

    it("devices: an Admin creates a pairing code (a code and its expiry, never cached; the database keeps only its hash), lists devices without any token, and revokes; the settings count the active ones", async () => {
      const w = await makeLight(h, "c16e3f");
      expect(body(await lk(w.admin).settings(), 200, LinkedinSettingsView).devices).toBe(0);
      const res = await lk(w.admin).pairing();
      const created = body(res, 201, PairingCreated);
      expectNoStore(res, "the pairing code");
      expect(Date.parse(created.expires_at) - Date.now(), "a code lasts 10 minutes").toBeGreaterThan(9 * MINUTE);
      expect(Date.parse(created.expires_at) - Date.now()).toBeLessThanOrEqual(10 * MINUTE + 5000);
      const rows = await h.readAdmin<Record<string, unknown>>("companion_pairings", `select=*&org_id=eq.${org(w)}`);
      expect(rows.length).toBe(1);
      expect(rows[0].code_hash, "the hash of the code, not the code").toBe(sha256(created.code));
      expect(JSON.stringify(rows)).not.toContain(created.code);
      const device = await pairDevice(w.admin, BASE, "Zq laptop");
      expect(body(await lk(w.admin).settings(), 200, LinkedinSettingsView).devices, "one active device").toBe(1);
      const list = body(await lk(w.admin).devices(), 200, DeviceList);
      expect(list.devices.length).toBe(1);
      expect(list.devices[0]).toMatchObject({ id: device.deviceId, label: "Zq laptop", paired_by: w.admin.user.id, revoked_at: null });
      expect(JSON.stringify(list), "no token, no hash in a device list").not.toMatch(/token|stc_|[0-9a-f]{64}/);
      expect(JSON.stringify(await audit(w, "LINKEDIN_DEVICE_PAIRED"))).not.toContain(device.token!);
      const revoked = await lk(w.admin).revoke(device.deviceId!);
      expect(revoked.status).toBe(200);
      expect(body(await lk(w.admin).settings(), 200, LinkedinSettingsView).devices, "none active after the revoke").toBe(0);
      expect(body(await lk(w.admin).devices(), 200, DeviceList).devices[0].revoked_at).not.toBeNull();
    }, T);
  });

  // ===================================================================================================================
  // 8. No personal data
  // ===================================================================================================================
  it("8. a unique marker in a contact's name and in a link never reaches an audit row, the usage, the settings, the devices, an error, a Researcher's answers or the name the companion is sent (the link is sent, because the companion must open it)", async () => {
    const P = await makeLight(h, "c16e3p"); // a world of its own: nothing else is queued in it, so the first task handed out is the one of this test
    await enable(P.admin, zone);
    const device = await pairDevice(P.admin, BASE, "Zq sweep device");
    const company = await newCompany(P);
    const nameM = marker(h, "pii-a");
    const renamedM = marker(h, "pii-b");
    const linkM = marker(h, "pii-c");
    const answers: string[] = [];
    const keep = (r: HttpResult): HttpResult => { answers.push(r.text); return r; };
    // a person's own screens (a Reviewer's and an Admin's contact and task views) DO carry the name: they are the positive control
    const viewed: string[] = [];
    const contact = body(await lk(P.reviewer).addContact(company.id, { name: nameM.name, profile_url: nameM.url }), 201, ContactView);
    viewed.push(JSON.stringify(contact));
    keep(await lk(P.reviewer).addContact(company.id, { name: renamedM.name, profile_url: nameM.url })); // 409: a link twice
    keep(await lk(P.reviewer).addContact(company.id, { name: renamedM.name, profile_url: "https://www.linkedin.com/company/zqmark-company" })); // 400
    viewed.push((await lk(P.reviewer).patchContact(contact.id, { name: renamedM.name })).text);
    viewed.push((await lk(P.reviewer).patchContact(contact.id, { profile_url: linkM.url })).text);
    const queued = body(await lk(P.reviewer).queue({ kind: "CONNECT", contact_id: contact.id }), 201, TaskView);
    viewed.push(JSON.stringify(queued));
    keep(await lk(P.reviewer).queue({ kind: "CONNECT", contact_id: contact.id })); // 409
    keep(await lk(P.reviewer).patchContact(contact.id, { profile_url: "linkedin.com/in/zq-other-link-nobody" })); // 409 busy
    keep(await lk(P.reviewer).setConnection(contact.id, "CONNECTED")); // 409 busy
    expect(JSON.stringify(viewed), "positive control: a Reviewer's own screens do carry the name").toContain(renamedM.name);
    const taskList = (await lk(P.reviewer).tasks("all")).text;
    expect(taskList, "positive control: the task list names the contact").toContain(renamedM.name);

    // the companion is sent the link and never the name
    const claimRes = await device.claimRaw();
    expect(claimRes.status).toBe(200);
    expect(claimRes.text, "positive control: the companion is sent the link").toContain(linkM.slug);
    expect(leaksIn(claimRes.text, [nameM.name, renamedM.name, nameM.slug, "Zqmark"]), "the companion is never sent a name").toEqual([]);
    const claimed = (claimRes.json as { task: { task_id: string } | null }).task;
    expect(claimed).not.toBeNull();
    keep(await device.done(claimed!.task_id, "REQUESTED"));
    keep(await device.heartbeat());

    // everything else a person or a device can read, as every role
    for (const c of [P.researcher, P.reviewer, P.admin]) {
      keep(await lk(c).settings());
      keep(await lk(c).usage());
    }
    keep(await lk(P.admin).devices());
    keep(await lk(P.researcher).tasks("all")); // 403
    keep(await lk(P.researcher).contacts(company.id)); // 403
    keep(await lk(P.researcher).patchContact(contact.id, { name: "x" })); // 403
    keep(await lk(P.reviewer).removeContact(NO_SUCH_UUID)); // 404
    keep(await lk(P.reviewer).cancel(queued.id)); // 409 (finished)

    const needles = [nameM.name, renamedM.name, nameM.slug, linkM.slug, nameM.url, linkM.url, "Zqmark"];
    expect(leaksIn(answers, needles), "no answer other than a contact or task view carries the name or the link").toEqual([]);
    const rows = await allAuditRows(h, org(P));
    expect(rows.length, "the sweep has audit rows to read").toBeGreaterThan(5);
    expect(leaksIn(rows, needles), "no audit row carries the name or the link").toEqual([]);
    for (const r of rows) {
      const strings = JSON.stringify(r.details ?? {}).match(/"[^"]*"/g) ?? [];
      for (const s of strings) expect(s, `audit ${r.action}: no address in a detail`).not.toMatch(/linkedin\.com|https?:/i);
    }
    expect((await audit(P, "LINKEDIN_CONNECT_REQUESTED")).length, "the delivery of the request was audited").toBe(1);
    // a settings view and a usage view for the Researcher carry numbers only
    expect(leaksIn((await lk(P.researcher).usage()).text, needles)).toEqual([]);
  }, T);
});

/** A copy of an object without one key. */
function without(o: Record<string, unknown>, key: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(o).filter(([k]) => k !== key));
}

/** The settings view as the input a save takes (the Admin's PUT body), so a test can change one field. */
function settingsOf(res: HttpResult): Record<string, unknown> {
  const v = body(res, 200, LinkedinSettingsView);
  return { enabled: v.enabled, limits: v.limits, window_start: v.window_start, window_end: v.window_end, weekdays_only: v.weekdays_only, timezone: v.timezone, request_expiry_days: v.request_expiry_days, message_wait_days_after_accept: v.message_wait_days_after_accept };
}
