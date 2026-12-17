/**
 * CR016-E01 (LIVE, route level): the LinkedIn companion protocol end to end, phase E1 (project-docs/cr016-kickoff.md E1.1 to E1.6; lib/contracts/linkedin.ts; NFR-SEC-1/2/4, NFR-PRIV-1).
 * WS-QA. WRITTEN, NOT RUN: the CR-016 migrations are not applied yet; the coordinator runs this after the owner's yes (evidence stub: project-docs/milestone-05b-outreach/evidence/phase-e1-live-2026-12-15.md).
 *
 * A fake companion speaks to the REAL companion routes over HTTP with a device token and nothing else, while the people (Admin, Reviewer, Researcher) use the real dashboard routes. Nothing talks to
 * LinkedIn or any other host; every name and link is a marker string, never a real person. The approved draft is a seeded one (the same rows the approval screen produces; the AI is not part of this
 * phase): what the queue and the claim read is the draft's state, version and sentences.
 *
 * GROUP A, one organization, the whole story in order:
 *   A1 the feature is off by default; an Admin creates a pairing code (kept only as a hash), the device pairs (the token is shown once and kept only as a hash, a used code is refused), heartbeat and
 *      claim say DISABLED until the Admin switches it on and sets the limits;
 *   A2 a Reviewer adds a contact from a pasted link (normalised); a Researcher cannot;
 *   A3 a Reviewer queues a connection request; the device claims it (it is sent the profile link and never the name), reports REQUESTED; the contact is REQUEST_PENDING;
 *   A4 nothing is claimed within the minimum gap; a request looked at an hour ago is not checked again; one looked at 21 hours ago is: the SERVER makes the CHECK task at claim time (no person queued it);
 *      ACCEPTED makes the contact CONNECTED;
 *   A5 a Reviewer queues the approved draft as a MESSAGE (follow-up in 5 days); the device claims it (text and hash equal the ones computed here), reports DELIVERED with that hash: ONE view of the sent
 *      message everywhere (task COMPLETED with its outreach id, draft EXPORTED, one outreach row: channel linkedin, source companion, sent by the person who queued it, the sent date in the
 *      organization's time zone, the follow-up date, the campaign); a repeated result records nothing twice; the draft cannot be queued again;
 *   A6 not one audit row, usage figure or answer other than a person's own screen holds the name, the link, the text, the hash, a code or a token.
 * GROUP B, the waiting message (an organization of its own each): a pending contact's message is queued as WAITING_FOR_CONNECTION; after acceptance it becomes QUEUED at once with a wait of 0 days,
 *   and only after the wait with 1 day (the acceptance time is moved back by editing the test's own row); a request that expires (21 days) becomes NOT_ACCEPTED and cancels the waiting message.
 *
 * TIME: the server reads the real clock. The minimum gap (2 minutes at least) after a REAL claim is waited for twice in group A (about four minutes in all); everything else is time-travelled by
 * editing this file's own rows through the service role (a contact's check time, change time and request time).
 *
 * Skips cleanly (printed reason) without the Supabase variables, APP_BASE_URL (a build with the mock AI) or M5_READY=1. Every organization is a `test_` organization; the harness removes all of it, and
 * the rows of the six CR-016 tables are counted before and after.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ClaimResponse, ContactView, DeviceList, HeartbeatResponse, LINKEDIN_NOT_APPROVED_MESSAGE, LINKEDIN_NOT_CONNECTED_MESSAGE, LINKEDIN_PAIRING_INVALID_MESSAGE, LinkedinSettingsView, LinkedinUsage, PairResponse,
  PairingCreated, TaskView,
} from "../../lib/contracts/linkedin";
import { announceSkip, appBase, live } from "../support/env";
import { createHarness, type Harness } from "../support/supabase";
import { addDaysIso, addToCampaign, createCampaign, expectNoStore, listOutreach } from "../support/cr015";
import {
  DAY, FakeCompanion, HOUR, MINUTE, allAuditRows, body, cr016SkipReason, dbContact, dbContacts, dbDevices, dbDraft, dbOutreach, dbPairings, dbTask, dbTasks, deletePairingFailures, draftTextOf, enable, expectError, isoAgo,
  leakCounts, leaksIn, localParts, lk, makeLight, marker, messageText, newCompany, pairDevice, patchContactRow, runZone, seedContact, seedDraftOn, sha256, waitForGap, type Leaks, type M5World, type Marker,
} from "../support/cr016-live";

const skip = cr016SkipReason(true);
announceSkip("CR016-E01 (LinkedIn companion, end to end)", skip);

const T = 300_000;
const BASE = appBase ?? "";
const LIMITS = { message_daily: 10, message_hourly: 3, min_gap_minutes: 2, connect_daily: 8, connect_hourly: 2, connect_weekly: 30, check_daily: 20 };
const CLAIMED_KEYS = ["kind", "lease_expires_at", "profile_url", "task_id"];

describe.skipIf(!!skip)("CR016-E01: the LinkedIn companion protocol end to end (live, real routes, fake companion)", () => {
  let h: Harness;
  let zone = "";
  let before: Leaks;
  const org = (w: M5World): string => w.org.id;
  const audit = (w: M5World, action: string) => h.auditEvents(org(w), action);

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    zone = runZone();
    before = await leakCounts(h);
  }, 600_000);
  afterAll(async () => {
    await deletePairingFailures().catch(() => undefined);
    await h?.cleanup();
    if (h && before) expect(await leakCounts(h), "a run leaves no CR-016 row behind (the lock-out table is emptied)").toEqual({ ...before, failures: 0 });
  }, 300_000);

  // ===================================================================================================================
  // GROUP A: the whole story, in order (each step needs the one before)
  // ===================================================================================================================
  describe("A. one organization, the whole protocol", () => {
    let w: M5World;
    let campaignId = "";
    let device: FakeCompanion;
    let token = "";
    let code = "";
    let company: { id: string };
    let m: Marker;
    let contact: ContactView;
    let connectId = "";
    let checkId = "";
    let messageId = "";
    let draftId = "";
    let text = "";
    let hash = "";

    it("A1. switched off by default; an Admin creates a pairing code, the device pairs (the token is shown once), and the companion is told DISABLED until the Admin switches it on", async () => {
      w = await makeLight(h, "c16e1a");
      const initial = body(await lk(w.researcher).settings(), 200, LinkedinSettingsView);
      expect(initial, "a new organization starts switched off").toMatchObject({ enabled: false, paused: false, kill_switch: false, devices: 0 });

      const res = await lk(w.admin).pairing();
      const created = body(res, 201, PairingCreated);
      expectNoStore(res, "the pairing code");
      code = created.code;
      expect(Date.parse(created.expires_at) - Date.now(), "a code lasts ten minutes").toBeGreaterThan(9 * MINUTE);
      const pairings = await dbPairings(h, org(w));
      expect(pairings.length).toBe(1);
      expect(pairings[0].code_hash, "only the hash of the code is kept").toBe(sha256(code));
      expect(JSON.stringify(pairings)).not.toContain(code);
      expect(pairings[0].used_at).toBeNull();

      const paired = await FakeCompanion.pairRaw(BASE, code, "QA companion E01");
      const pair = body(paired, 200, PairResponse);
      expectNoStore(paired, "the device token must never be cached");
      token = pair.token;
      device = new FakeCompanion(BASE, token, pair.device_id);
      const rows = await dbDevices(h, org(w));
      expect(rows.length).toBe(1);
      expect(rows[0]).toMatchObject({ id: pair.device_id, label: "QA companion E01", paired_by: w.admin.user.id, revoked_at: null });
      expect(rows[0].token_hash, "only the hash of the token is kept").toBe(sha256(token));
      expect(JSON.stringify(rows), "the token is stored nowhere").not.toContain(token);
      expect((await dbPairings(h, org(w)))[0].used_at, "the code is used").not.toBeNull();
      expectError(await FakeCompanion.pairRaw(BASE, code, "QA again"), 400, "VALIDATION_FAILED", LINKEDIN_PAIRING_INVALID_MESSAGE); // a used code

      // switched off: told so
      const beat = await device.heartbeat();
      expectNoStore(beat, "heartbeat");
      expect(body(beat, 200, HeartbeatResponse)).toMatchObject({ state: "DISABLED", api_version: 1 });
      const none = await device.claimRaw();
      expectNoStore(none, "claim");
      expect(body(none, 200, ClaimResponse)).toMatchObject({ task: null, reason: "DISABLED" });

      // the Admin switches it on and sets the limits
      const saved = await enable(w.admin, zone, { limits: LIMITS, message_wait_days_after_accept: 1 });
      expect(saved).toMatchObject({ enabled: true, limits: LIMITS, timezone: zone, devices: 1 });
      expect(body(await device.heartbeat(), 200, HeartbeatResponse).state).toBe("ACTIVE");
      expect(body(await device.claimRaw(), 200, ClaimResponse)).toMatchObject({ task: null, reason: "NOTHING_QUEUED" });
      const list = body(await lk(w.admin).devices(), 200, DeviceList);
      expect(list.devices.length).toBe(1);
      expect(list.devices[0]).toMatchObject({ id: pair.device_id, label: "QA companion E01", paired_by: w.admin.user.id, revoked_at: null });
      expect(list.devices[0].last_seen_at, "the heartbeat stamped the device").not.toBeNull();
      expect(JSON.stringify(list), "a device list never shows a token or a hash").not.toMatch(/stc_|[0-9a-f]{64}/);

      expect((await audit(w, "LINKEDIN_PAIRING_CREATED")).map((r) => Object.keys(r.details as object))).toEqual([["expires_at"]]);
      const pairedRows = await audit(w, "LINKEDIN_DEVICE_PAIRED");
      expect(pairedRows.map((r) => r.details)).toEqual([{ device_id: pair.device_id }]);
      expect(pairedRows[0].actor, "the person who made the code").toBe(w.admin.user.id);
      expect((await audit(w, "LINKEDIN_SETTINGS_SAVED")).map((r) => r.details)).toEqual([{ changed: ["created"], enabled: true }]);
      expect(leaksIn(await allAuditRows(h, org(w)), [code, token, sha256(token), sha256(code)]), "no code, token or hash in an audit row").toEqual([]);

      // a company in a LinkedIn campaign and an approved draft: what the sent message will belong to
      company = await newCompany(w);
      const campaign = await createCampaign(w.admin, `LinkedIn E01 ${h.runId}`, "linkedin");
      campaignId = campaign.id;
      await addToCampaign(w.admin, campaignId, [company.id]);
      draftId = await seedDraftOn(w, company.id, { state: "APPROVED" });
      text = await draftTextOf(h, org(w), draftId);
      hash = sha256(text);
      expect(text, "the draft has text of its own").toBe(messageText((await dbDraft(h, org(w), draftId)).segments));
      expect(text.length).toBeGreaterThan(20);
    }, T);

    it("A2. a Reviewer adds a contact from a pasted link (normalised, name trimmed); a Researcher cannot", async () => {
      m = marker(h, "e01");
      expectError(await lk(w.researcher).addContact(company.id, { name: m.name, profile_url: m.url }), 403, "FORBIDDEN");
      expect(await dbContacts(h, org(w)), "a refused request saved nothing").toEqual([]);
      const messy = `  HTTP://LinkedIn.com/in/${m.slug.toUpperCase()}/?utm_source=x#frag  `;
      contact = body(await lk(w.reviewer).addContact(company.id, { name: `  ${m.name}  `, profile_url: messy }), 201, ContactView);
      expect(contact).toMatchObject({ name: m.name, profile_url: m.url, connection_state: "NOT_CONNECTED", connection_changed_at: null, connection_checked_at: null, last_request_at: null, added_by: w.reviewer.user.id, company_id: company.id });
      const row = await dbContact(h, org(w), contact.id);
      expect(row.profile_url, "stored in the one normal form").toBe(m.url);
      expect((await audit(w, "LINKEDIN_CONTACT_ADDED")).map((r) => r.details)).toEqual([{ company_id: company.id }]);
    }, T);

    it("A3. the connection request: queued by a Reviewer, claimed by the device (the profile link, never the name), reported REQUESTED: the contact is REQUEST_PENDING", async () => {
      const queued = body(await lk(w.reviewer).queue({ kind: "CONNECT", contact_id: contact.id }), 201, TaskView);
      connectId = queued.id;
      expect(queued).toMatchObject({ kind: "CONNECT", state: "QUEUED", queued_by: w.reviewer.user.id, company_id: company.id, contact_id: contact.id });
      expect((await dbContact(h, org(w), contact.id)).connection_state, "the contact waits for the companion").toBe("REQUEST_QUEUED");

      const raw = await device.claimRaw();
      const claim = body(raw, 200, ClaimResponse).task;
      expect(claim).toMatchObject({ kind: "CONNECT", task_id: connectId, profile_url: m.url });
      expect(Object.keys((raw.json as { task: object }).task).sort(), "the link and the task, nothing else").toEqual(CLAIMED_KEYS);
      expect(leaksIn(raw.text, [m.name, `${m.name} `, "Zqmark"]), "the companion is never sent the name").toEqual([]);
      const held = await dbTask(h, org(w), connectId);
      expect(held).toMatchObject({ state: "CLAIMED", attempts: 1, device_id: device.deviceId, rehearsed_at: null });
      expect(Math.abs(Date.parse(held.claimed_at as string) - Date.now())).toBeLessThan(2 * MINUTE);
      expect(body(await device.claimRaw(), 200, ClaimResponse).reason, "a device holds one task at a time").toBe("DEVICE_BUSY");

      const done = await device.done(connectId, "REQUESTED");
      expectNoStore(done, "result");
      expect(done.status).toBe(200);
      expect(done.json).toEqual({ accepted: true });
      expect(await dbTask(h, org(w), connectId)).toMatchObject({ state: "COMPLETED", result_code: "REQUESTED", outreach_id: null });
      const pending = await dbContact(h, org(w), contact.id);
      expect(pending.connection_state).toBe("REQUEST_PENDING");
      expect(Math.abs(Date.parse(pending.last_request_at as string) - Date.now()), "the request date is now").toBeLessThan(2 * MINUTE);
      expect(pending.connection_changed_at).not.toBeNull();

      const queuedRows = (await audit(w, "LINKEDIN_TASK_QUEUED")).filter((r) => r.target_id === connectId);
      expect(queuedRows.map((r) => r.details)).toEqual([{ kind: "CONNECT", state: "QUEUED", company_id: company.id, contact_id: contact.id }]);
      expect(queuedRows[0].actor).toBe(w.reviewer.user.id);
      const claimedRows = (await audit(w, "LINKEDIN_TASK_CLAIMED")).filter((r) => r.target_id === connectId);
      expect(claimedRows.map((r) => r.details)).toEqual([{ kind: "CONNECT", device_id: device.deviceId, attempt: 1, company_id: company.id, contact_id: contact.id }]);
      expect(claimedRows[0].actor, "the server, not a person").toBeNull();
      const requested = (await audit(w, "LINKEDIN_CONNECT_REQUESTED")).filter((r) => r.target_id === connectId);
      expect(requested.map((r) => r.details)).toEqual([{ kind: "CONNECT", company_id: company.id, contact_id: contact.id, code: "REQUESTED", device_id: device.deviceId }]);
      // a repeated result is accepted again and writes nothing
      const rowsBefore = (await allAuditRows(h, org(w))).length;
      expect((await device.done(connectId, "REQUESTED")).status).toBe(200);
      expect((await allAuditRows(h, org(w))).length).toBe(rowsBefore);
      const usage = body(await lk(w.reviewer).usage(), 200, LinkedinUsage);
      expect([usage.day.connect, usage.hour.connect, usage.week.connect, usage.day.message, usage.day.check]).toEqual([1, 1, 1, 0, 0]);
      expect(usage.contacts).toMatchObject({ total: 1, pending: 1, connected: 0 });
    }, T);

    it("A4. the check: nothing within the minimum gap; a request looked at an hour ago is not checked again; one looked at 21 hours ago is, by a task the SERVER makes at claim time; ACCEPTED makes the contact CONNECTED", async () => {
      expect(body(await device.claimRaw(), 200, ClaimResponse), "right after a claim").toMatchObject({ task: null, reason: "NOTHING_QUEUED" });
      expect(await dbTasks(h, org(w), "&kind=eq.CHECK_CONNECTION"), "no check inside the minimum gap").toEqual([]);
      await patchContactRow(h, org(w), contact.id, { connection_checked_at: isoAgo(HOUR) });
      await waitForGap(h, org(w), 2);
      expect(body(await device.claimRaw(), 200, ClaimResponse), "looked at an hour ago").toMatchObject({ task: null, reason: "NOTHING_QUEUED" });
      expect(await dbTasks(h, org(w), "&kind=eq.CHECK_CONNECTION"), "not due: no check task").toEqual([]);

      await patchContactRow(h, org(w), contact.id, { connection_checked_at: isoAgo(21 * HOUR) });
      const raw = await device.claimRaw();
      const claim = body(raw, 200, ClaimResponse).task;
      expect(claim).toMatchObject({ kind: "CHECK_CONNECTION", profile_url: m.url });
      expect(Object.keys((raw.json as { task: object }).task).sort()).toEqual(CLAIMED_KEYS);
      checkId = claim!.task_id;
      const check = await dbTask(h, org(w), checkId);
      expect(check, "made by the server at claim time: nobody queued it").toMatchObject({ kind: "CHECK_CONNECTION", state: "CLAIMED", queued_by: null, contact_id: contact.id, device_id: device.deviceId, attempts: 1 });
      const claimedRow = (await audit(w, "LINKEDIN_TASK_CLAIMED")).filter((r) => r.target_id === checkId);
      expect(claimedRow.map((r) => r.details)).toEqual([{ kind: "CHECK_CONNECTION", device_id: device.deviceId, attempt: 1, company_id: company.id, contact_id: contact.id, by: "server" }]);

      expect((await device.done(checkId, "ACCEPTED")).status).toBe(200);
      const connected = await dbContact(h, org(w), contact.id);
      expect(connected.connection_state).toBe("CONNECTED");
      expect(Math.abs(Date.parse(connected.connection_checked_at as string) - Date.now()), "the check time is now").toBeLessThan(2 * MINUTE);
      expect(Math.abs(Date.parse(connected.connection_changed_at as string) - Date.now())).toBeLessThan(2 * MINUTE);
      expect(await dbTask(h, org(w), checkId)).toMatchObject({ state: "COMPLETED", result_code: "ACCEPTED" });
      const accepted = (await audit(w, "LINKEDIN_CONNECTION_ACCEPTED")).filter((r) => r.target_id === checkId);
      expect(accepted.map((r) => r.details)).toEqual([{ kind: "CHECK_CONNECTION", company_id: company.id, contact_id: contact.id, code: "ACCEPTED", contact_state: "CONNECTED", device_id: device.deviceId }]);
      expect((await dbTasks(h, org(w), "&kind=eq.CHECK_CONNECTION")).length, "exactly one check").toBe(1);
    }, T);

    it("A5. the message: queued by a Reviewer, claimed with the right text and hash, reported DELIVERED: ONE view of it everywhere (task, draft, outreach row, lists, audit); a repeat records nothing twice", async () => {
      const queued = body(await lk(w.reviewer).queue({ kind: "MESSAGE", contact_id: contact.id, draft_id: draftId, follow_up_days: 5 }), 201, TaskView);
      messageId = queued.id;
      expect(queued).toMatchObject({ kind: "MESSAGE", state: "QUEUED", draft_id: draftId, draft_version: 1, queued_by: w.reviewer.user.id });
      expect((await dbTask(h, org(w), messageId)).text_hash, "queued with the hash of the approved text").toBe(hash);
      await waitForGap(h, org(w), 2);

      const raw = await device.claimRaw();
      const claim = body(raw, 200, ClaimResponse).task;
      expect(claim?.kind).toBe("MESSAGE");
      expect(claim).toMatchObject({ task_id: messageId, profile_url: m.url, text, text_hash: hash });
      expect(Object.keys((raw.json as { task: object }).task).sort(), "the link, the text and its hash").toEqual([...CLAIMED_KEYS, "text", "text_hash"].sort());
      expect(leaksIn(raw.text, [m.name, "Zqmark"]), "the companion is never sent the name").toEqual([]);
      expect(await dbTask(h, org(w), messageId)).toMatchObject({ state: "CLAIMED", attempts: 1, device_id: device.deviceId });

      const done = await device.done(messageId, "DELIVERED", hash);
      expect(done.status, done.text).toBe(200);
      expect(done.json).toEqual({ accepted: true });

      // one view: the task ...
      const task = await dbTask(h, org(w), messageId);
      const outreach = await dbOutreach(h, org(w));
      expect(outreach.length, "exactly one sent message").toBe(1);
      expect(task).toMatchObject({ state: "COMPLETED", result_code: "DELIVERED", outreach_id: outreach[0].id, lease_expires_at: null });
      expect(task.finished_at).not.toBeNull();
      // ... the draft ...
      expect((await dbDraft(h, org(w), draftId)).state, "the draft left the product as when copied").toBe("EXPORTED");
      // ... the outreach row ...
      const sentOn = localParts(zone, new Date(task.finished_at as string)).date;
      expect(outreach[0]).toMatchObject({
        draft_id: draftId, company_id: company.id, channel: "linkedin", source: "companion", sent_by: w.reviewer.user.id, sent_on: sentOn, follow_up_on: addDaysIso(sentOn, 5), campaign_id: campaignId,
      });
      // ... the screens ...
      const mine = (await listOutreach(w.reviewer)).items.filter((i) => i.draft_id === draftId);
      expect(mine.length).toBe(1);
      expect(mine[0]).toMatchObject({ id: outreach[0].id, channel: "linkedin", source: "companion", sent_by_you: true, sent_on: sentOn, follow_up_on: addDaysIso(sentOn, 5), company_id: company.id });
      expect(mine[0].campaign?.id, "the campaign the company was in").toBe(campaignId);
      expect((await listOutreach(w.admin)).items.find((i) => i.draft_id === draftId)?.sent_by_you, "another person did not queue it").toBe(false);
      // ... and the audit trail
      const delivered = (await audit(w, "LINKEDIN_MESSAGE_DELIVERED")).filter((r) => r.target_id === messageId);
      expect(delivered.map((r) => r.details)).toEqual([
        { kind: "MESSAGE", company_id: company.id, contact_id: contact.id, draft_id: draftId, draft_version: 1, outreach_id: outreach[0].id, outreach_recorded: true, follow_up_days: 5, device_id: device.deviceId },
      ]);
      const marked = (await audit(w, "OUTREACH_MARKED_SENT")).filter((r) => r.target_id === outreach[0].id);
      expect(marked.length, "recorded once").toBe(1);
      expect(marked[0].details).toMatchObject({ channel: "linkedin", source: "companion", task_id: messageId });
      expect(marked[0].actor, "the person who queued it").toBe(w.reviewer.user.id);
      expect((await audit(w, "DRAFT_EXPORTED")).filter((r) => r.target_id === draftId).map((r) => r.details), "exported once, as the companion").toEqual([{ company_id: company.id, version: 1, format: "linkedin_companion", first_export: true }]);

      // a repeated result records nothing twice
      const rowsBefore = (await allAuditRows(h, org(w))).length;
      expect((await device.done(messageId, "DELIVERED", hash)).status).toBe(200);
      expect((await dbOutreach(h, org(w))).length).toBe(1);
      expect((await allAuditRows(h, org(w))).length, "a repeat writes nothing").toBe(rowsBefore);
      // the same draft cannot go out again
      expectError(await lk(w.reviewer).queue({ kind: "MESSAGE", contact_id: contact.id, draft_id: draftId }), 409, "CONFLICT", LINKEDIN_NOT_APPROVED_MESSAGE);
      const usage = body(await lk(w.reviewer).usage(), 200, LinkedinUsage);
      expect([usage.day.connect, usage.day.message, usage.day.check]).toEqual([1, 1, 1]);
      expect(usage.contacts).toMatchObject({ total: 1, connected: 1, pending: 0 });
      expect((await dbContact(h, org(w), contact.id)).connection_state).toBe("CONNECTED");
    }, T);

    it("A6. nothing personal in the log: no name, link, text, hash, code or token in any audit row, the usage or the settings; no address in any detail", async () => {
      const rows = await allAuditRows(h, org(w));
      expect(rows.length, "the story left a trail").toBeGreaterThan(10);
      expect(leaksIn(rows, [m.name, m.slug, m.url, "Zqmark", text, text.slice(0, 40), hash, code, token, sha256(token)]), "audit rows").toEqual([]);
      for (const r of rows) for (const s of JSON.stringify(r.details ?? {}).match(/"[^"]*"/g) ?? []) expect(s, `audit ${r.action}: no address in a detail`).not.toMatch(/linkedin\.com|https?:/i);
      for (const c of [w.researcher, w.reviewer, w.admin]) {
        expect(leaksIn([(await lk(c).usage()).text, (await lk(c).settings()).text], [m.name, m.slug, text.slice(0, 40), hash, token])).toEqual([]);
      }
      expect(leaksIn((await lk(w.admin).devices()).text, [token, sha256(token)])).toEqual([]);
      const tasks = (await lk(w.reviewer).tasks("all")).text;
      expect(leaksIn(tasks, [text.slice(0, 40), hash]), "the task list shows names to a Reviewer but never the text or the hash").toEqual([]);
    }, T);

  });

  // ===================================================================================================================
  // GROUP B: a message that waits for the connection (one organization each; a real claim makes the check, nothing is waited for)
  // ===================================================================================================================
  describe("B. a message that waits for the connection", () => {
    /** A pending contact (the request went out `requestAgoMs` ago, never looked at), an approved draft, and its message queued: it waits. A paired device. */
    async function pendingWorld(prefix: string, over: { message_wait_days_after_accept?: number }, requestAgoMs = DAY) {
      const world = await makeLight(h, prefix);
      await enable(world.admin, zone, { limits: LIMITS, ...over });
      const dev = await pairDevice(world.admin, BASE, "QA waiting");
      const company = await newCompany(world);
      const contact = await seedContact(world, company.id, `w${prefix}`, { state: "REQUEST_PENDING", requestAgoMs });
      const draft = await seedDraftOn(world, company.id, { state: "APPROVED" });
      const task = body(await lk(world.reviewer).queue({ kind: "MESSAGE", contact_id: contact.id, draft_id: draft }), 201, TaskView);
      expect(task.state, "a message for a pending contact waits").toBe("WAITING_FOR_CONNECTION");
      return { w: world, dev, company, contact, draft, task };
    }

    it("B1. with a wait of 0 days the message is QUEUED the moment the check says ACCEPTED", async () => {
      const s = await pendingWorld("c16e1b", { message_wait_days_after_accept: 0 });
      const raw = await s.dev.claimRaw(); // nothing is queued, a pending request was never looked at: the server makes the check
      const claim = body(raw, 200, ClaimResponse).task;
      expect(claim).toMatchObject({ kind: "CHECK_CONNECTION", profile_url: s.contact.url });
      const check = await dbTask(h, org(s.w), claim!.task_id);
      expect(check.queued_by, "made by the server").toBeNull();
      expect((await s.dev.done(check.id, "ACCEPTED")).status).toBe(200);
      const connected = await dbContact(h, org(s.w), s.contact.id);
      expect(connected.connection_state).toBe("CONNECTED");
      const t = await dbTask(h, org(s.w), s.task.id);
      expect(t.state, "no wait: queued at once").toBe("QUEUED");
      expect(Date.parse(t.run_after as string), "the earliest run time is the acceptance time").toBeLessThanOrEqual(Date.now() + MINUTE);
      expect((await audit(s.w, "LINKEDIN_CONNECTION_ACCEPTED")).map((r) => r.details)).toEqual([
        { kind: "CHECK_CONNECTION", company_id: s.company.id, contact_id: s.contact.id, code: "ACCEPTED", contact_state: "CONNECTED", device_id: s.dev.deviceId },
      ]);
    }, T);

    it("B2. with a wait of 1 day the message stays WAITING after the acceptance and becomes QUEUED on the next claim after the day has passed (the acceptance time moved back by editing the row)", async () => {
      const s = await pendingWorld("c16e1c", { message_wait_days_after_accept: 1 });
      const claim = body(await s.dev.claimRaw(), 200, ClaimResponse).task;
      expect(claim?.kind).toBe("CHECK_CONNECTION");
      expect((await s.dev.done(claim!.task_id, "ACCEPTED")).status).toBe(200);
      const connected = await dbContact(h, org(s.w), s.contact.id);
      expect(connected.connection_state).toBe("CONNECTED");
      const waiting = await dbTask(h, org(s.w), s.task.id);
      expect(waiting.state, "the wait has not passed").toBe("WAITING_FOR_CONNECTION");
      expect(Math.abs(Date.parse(waiting.run_after as string) - (Date.parse(connected.connection_changed_at as string) + DAY)), "earliest run time: the acceptance plus a day").toBeLessThan(MINUTE);
      expect(body(await s.dev.claimRaw(), 200, ClaimResponse), "a claim now changes nothing").toMatchObject({ task: null, reason: "NOTHING_QUEUED" });
      expect((await dbTask(h, org(s.w), s.task.id)).state).toBe("WAITING_FOR_CONNECTION");

      await patchContactRow(h, org(s.w), s.contact.id, { connection_changed_at: isoAgo(2 * DAY) }); // accepted two days ago
      const next = body(await s.dev.claimRaw(), 200, ClaimResponse);
      expect(next.task, "the minimum gap after the check still holds the message back").toBeNull();
      expect(next.reason).toBe("MIN_GAP");
      const queued = await dbTask(h, org(s.w), s.task.id);
      expect(queued.state, "the wait has passed: queued by the sweep of that claim").toBe("QUEUED");
      expect(Math.abs(Date.parse(queued.run_after as string) - (Date.now() - DAY)), "earliest run time: a day after the (moved) acceptance").toBeLessThan(2 * MINUTE);
    }, T);

    it("B3. a request pending longer than the expiry (21 days) becomes NOT_ACCEPTED on the next claim and cancels the waiting message; the message cannot be queued again for that contact", async () => {
      const s = await pendingWorld("c16e1d", {}, 30 * DAY);
      const r = body(await s.dev.claimRaw(), 200, ClaimResponse);
      expect(r.task, "nothing to do for the companion").toBeNull();
      expect((await dbContact(h, org(s.w), s.contact.id)).connection_state).toBe("NOT_ACCEPTED");
      expect(await dbTask(h, org(s.w), s.task.id)).toMatchObject({ state: "CANCELLED", result_code: "NOT_ACCEPTED" });
      expect((await dbTask(h, org(s.w), s.task.id)).finished_at).not.toBeNull();
      const expired = await audit(s.w, "LINKEDIN_CONNECTION_EXPIRED");
      expect(expired.map((r2) => r2.details)).toEqual([{ company_id: s.company.id, contact_id: s.contact.id }]);
      expect(expired[0].actor, "the server").toBeNull();
      const cancelled = (await audit(s.w, "LINKEDIN_TASK_CANCELLED")).filter((r2) => r2.target_id === s.task.id);
      expect(cancelled.map((r2) => r2.details)).toEqual([{ kind: "MESSAGE", code: "NOT_ACCEPTED", company_id: s.company.id, contact_id: s.contact.id, by: "server" }]);
      expect(await dbTasks(h, org(s.w), "&kind=eq.CHECK_CONNECTION"), "an expired request is not checked").toEqual([]);
      expectError(await lk(s.w.reviewer).queue({ kind: "MESSAGE", contact_id: s.contact.id, draft_id: s.draft }), 409, "CONFLICT", LINKEDIN_NOT_CONNECTED_MESSAGE);
      expect((await dbDraft(h, org(s.w), s.draft)).state, "the draft is untouched").toBe("APPROVED");
    }, T);
  });
});
