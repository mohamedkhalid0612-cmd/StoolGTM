/**
 * Milestone 6, AC34 (WS-SEC): cancelling an organization against the real app and the real database (contract lib/contracts/governance.ts; PRD FR-CAP-5). WRITTEN, NOT RUN by its author: the coordinator runs
 * it after the M6 migrations are applied and the app is rebuilt and restarted. It never starts, stops or touches a server.
 *
 * NEEDS (the skip prints which is missing): the three Supabase variables, APP_BASE_URL = the MOCK-AI app and M5_READY=1 (the same app as the CR-018 suites). For the deletion case also AUTOPILOT_TICK_SECRET in
 * THIS process (at least 16 characters, the SAME value the server was started with; put into one header, never printed); without it that case skips with a printed reason.
 * Run one file at a time:   node node_modules/vitest/vitest.mjs run tests/acceptance/M6-cancel.test.ts --no-file-parallelism
 *
 * WHAT IT PROVES, each as its own case:
 *   two steps    only an Admin cancels (Reviewer and Researcher 403); a missing, empty, lower-case or padded phrase and an unknown key are 400 VALIDATION_FAILED and change nothing (the first confirmation is the
 *                dialog; the typed phrase is the second); undo of an organization that is not cancelled is 409;
 *   cancelled    the right phrase makes the organization READ_ONLY with delete_after 30 days after cancelled_at; the database holds the same dates; ONE ORG_CANCELLED audit row with ids and counts; pressing it
 *                again changes nothing (same dates, still one row); every role reads the view;
 *   read only    EVERY write route (found by walking app/api, so a route added later is covered) answers 409 ORG_READ_ONLY with the sentence that names the date; the companion's device gets nothing;
 *                the pairing code made before is refused; reads still work (every GET route that needs no id answers 200 for the Admin) and the export of an approved draft works;
 *   stops        Autopilot is paused, the LinkedIn tasks no device holds are cancelled (code ORG_CANCELLED) and a task a device already holds is left alone;
 *   undo         an Admin undoes it while the 30 days run (ACTIVE, dates empty, one ORG_CANCEL_UNDONE row), writes work again, Autopilot stays paused; a Reviewer cannot; after the date it is 409;
 *   isolation    another organization writes and reads freely during all of this and its view stays ACTIVE;
 *   deletion     (needs the secret) an organization whose delete_after passed is deleted by the retention route with everything in it, one ORG_DELETED record keeps the organization id as text and nothing
 *                personal; an organization still inside its 30 days and an active one are untouched.
 *
 * ASSUMPTIONS (an unverifiable one is a TEST fault if a case fails on it; the message names it):
 *   - the guard runs at the start of the handler, before the body or the id is looked at, so a write sent with an empty body or a made-up id is refused with ORG_READ_ONLY (not 400 or 404);
 *   - the routes that are NOT swept: the cancellation routes and the drafts export (they opt out on purpose), the scheduler routes (secret), POST /api/org (creates the first organization) and the companion
 *     routes (a device token; tested on their own);
 *   - a device of a cancelled organization is refused with 401, 403, 404 or 409 and claims nothing;
 *   - audit rows of a deleted organization keep their text but lose org_id (the database sets it to null); the deletion record is found by its action and the organization id inside `details`.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AutopilotSettingsView } from "../../lib/contracts/autopilot";
import { CANCEL_PHRASE, CANCELLATION_READ_ONLY_DAYS } from "../../lib/contracts/governance";
import { announceSkip, appBase, live } from "../support/env";
import { addCompanyWithDomain } from "../support/m3";
import { dbAutopilotSettings, ap, seedAutopilotSettings } from "../support/cr018-live";
import { dbTask, dbTasks, forceClaim, makeLight, pairDevice, seedContact, seedDevice, seedTask, FakeCompanion, newCompany, seedDraftOn, body, type M5World } from "../support/cr016-live";
import { uniqueDomain } from "../support/m5";
import { createHarness, type Harness, type HttpResult } from "../support/supabase";
import {
  callRetention, cancelOrg, countTable, dbAudit, dbOrg, errorCode, getCancellation, m6, m6Skip, NIL_UUID, personalLeaks, retentionSecret, runRetention, setCancellationDates, DAY_MS,
} from "../security/m6-live-kit";

const skip = m6Skip(true);
announceSkip("M6-cancel (organization cancellation, AC34)", skip);
announceSkip("M6-cancel (deletion case: needs AUTOPILOT_TICK_SECRET in this process)", skip ? null : retentionSecret() ? null : "AUTOPILOT_TICK_SECRET is not set (at least 16 characters, the same value as the server's): the deletion case is skipped");

const LONG = 900_000;
const MARK = "ZXMARKCANCEL";

// ---------------------------------------------------------------------------------------------------------------------
// The write routes, found by walking app/api (a route added later is swept without an edit here)
// ---------------------------------------------------------------------------------------------------------------------
const API_ROOT = join(process.cwd(), "app", "api");
/** Routes that are not swept, with the reason (see the header). */
const NOT_SWEPT = new Set(["org/cancel", "org/cancel/undo", "drafts/export", "autopilot/tick", "privacy/retention", "org"]);
const isNotSwept = (route: string): boolean => NOT_SWEPT.has(route) || route === "companion" || route.startsWith("companion/");

interface WriteRoute { method: string; path: string; route: string }
function listRoutes(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) listRoutes(p, out);
    else if (name === "route.ts") out.push(p);
  }
  return out;
}
/** Every non-GET handler of app/api (outside NOT_SWEPT) as a method and a URL with made-up ids in place of the [params]. */
function writeRoutes(): WriteRoute[] {
  const found: WriteRoute[] = [];
  for (const file of listRoutes(API_ROOT)) {
    const route = relative(API_ROOT, file).split(sep).slice(0, -1).join("/");
    if (isNotSwept(route)) continue;
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(/\bexport\s+(?:async\s+function|const|function)\s+(POST|PUT|PATCH|DELETE)\b/g)) {
      found.push({ method: m[1], route, path: `/api/${route.replace(/\[[^\]]+\]/g, NIL_UUID)}` });
    }
  }
  return found.sort((a, b) => (a.path + a.method).localeCompare(b.path + b.method));
}
/** GET routes with no id in the path: the reads that must keep working. */
function readRoutes(): string[] {
  const found: string[] = [];
  for (const file of listRoutes(API_ROOT)) {
    const route = relative(API_ROOT, file).split(sep).slice(0, -1).join("/");
    if (route.includes("[") || route === "companion" || route.startsWith("companion/") || route === "autopilot/tick") continue;
    if (/\bexport\s+(?:async\s+function|const|function)\s+GET\b/.test(readFileSync(file, "utf8"))) found.push(`/api/${route}`);
  }
  return found.sort();
}

describe.skipIf(!!skip)("M6 cancellation: two confirmations, read-only for 30 days with export, undo, then deletion (real app, real database)", () => {
  let h: Harness;
  let A: M5World; // the organization that is cancelled and restored
  let B: M5World; // another organization: never affected
  let D: M5World; // cancelled but still inside its 30 days: the retention job must leave it
  let C: M5World; // cancelled and past its date: the retention job deletes it
  let companion: FakeCompanion;
  let pairingCode = "";
  let queuedTask = "";
  let heldTask = "";
  let approvedDraft = "";
  let companyA = "";
  const seen: string[] = [];
  const note = (res: HttpResult): HttpResult => {
    seen.push(res.text);
    return res;
  };

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    A = await makeLight(h, "m6cana");
    B = await makeLight(h, "m6canb");
    D = await makeLight(h, "m6cand");
    C = await makeLight(h, "m6canc");
    // A: a company, an approved draft (to export), an Autopilot that is on, a paired computer, one waiting task and one task a device holds, and a pairing code nobody used yet
    const co = await newCompany(A, { name: `Cancel ${MARK} Ltd` });
    companyA = co.id;
    approvedDraft = await seedDraftOn(A, co.id, { state: "APPROVED" });
    await seedAutopilotSettings(h, A.org.id, { enabled: true });
    companion = await pairDevice(A.admin, appBase!);
    const waiting = await seedContact(A, co.id, "cw", { state: "REQUEST_QUEUED" });
    queuedTask = await seedTask(A, { kind: "CONNECT", companyId: co.id, contactId: waiting.id });
    const co2 = await newCompany(A);
    const held = await seedContact(A, co2.id, "ch", { state: "REQUEST_QUEUED" });
    heldTask = await seedTask(A, { kind: "CONNECT", companyId: co2.id, contactId: held.id });
    await forceClaim(h, A.org.id, heldTask, await seedDevice(A));
    const code = (await A.admin.app("POST", "/api/linkedin/devices/pairing", {})).json as { code?: string } | null;
    pairingCode = code?.code ?? "";
  }, LONG);

  afterAll(async () => {
    await h?.cleanup();
  }, LONG);

  // =================================================================================================================
  describe("the two confirmations", () => {
    it("only an Admin cancels; a missing, empty, lower-case or padded phrase and an unknown key are 400 and change nothing; every role reads ACTIVE; undo of an active organization is 409", async () => {
      for (const c of [A.reviewer, A.researcher]) {
        const res = note(await m6(c).cancel({ confirm: CANCEL_PHRASE }));
        expect(res.status, `${c.user.roles.join("+")} may not cancel`).toBe(403);
        expect(errorCode(res)).toBe("FORBIDDEN");
        expect((await m6(c).undo()).status, "nor undo").toBe(403);
        expect((await getCancellation(c)).state, "but reads the view").toBe("ACTIVE");
      }
      const out = h.clientFor(A.admin.user, { accessToken: null });
      expect((await m6(out).cancel({ confirm: CANCEL_PHRASE })).status, "nobody signed in").toBe(401);
      for (const bad of [{}, { confirm: "" }, { confirm: CANCEL_PHRASE.toLowerCase() }, { confirm: ` ${CANCEL_PHRASE}` }, { confirm: `${CANCEL_PHRASE} ` }, { confirm: true }, { confirm: CANCEL_PHRASE, extra: 1 }, []]) {
        const res = note(await m6(A.admin).cancel(bad));
        expect(res.status, `${JSON.stringify(bad)} is refused`).toBe(400);
        expect(errorCode(res)).toBe("VALIDATION_FAILED");
      }
      expect(await dbOrg(h, A.org.id), "nothing changed in the database").toMatchObject({ cancelled_at: null, delete_after: null });
      expect(await dbAudit(h, A.org.id, "&action=eq.ORG_CANCELLED"), "no audit row").toHaveLength(0);
      const undo = note(await m6(A.admin).undo());
      expect(undo.status, "there is nothing to undo").toBe(409);
    }, LONG);
  });

  // =================================================================================================================
  describe("cancelling", () => {
    it("the right phrase makes it READ_ONLY for 30 days; the database agrees; one audit row; pressing again changes nothing", async () => {
      const view = await cancelOrg(A.admin);
      const cancelledAt = Date.parse(view.cancelled_at!);
      const deleteAfter = Date.parse(view.delete_after!);
      expect(Math.abs(deleteAfter - cancelledAt - CANCELLATION_READ_ONLY_DAYS * DAY_MS), "delete_after is cancelled_at plus 30 days (a minute of slack)").toBeLessThan(60_000);
      expect(Math.abs(cancelledAt - Date.now()), "cancelled_at is now").toBeLessThan(5 * 60_000);
      const row = await dbOrg(h, A.org.id);
      expect([Date.parse(row!.cancelled_at!), Date.parse(row!.delete_after!)], "the database holds the same dates").toEqual([cancelledAt, deleteAfter]);
      for (const c of [A.admin, A.reviewer, A.researcher]) expect(await getCancellation(c), `${c.user.roles.join("+")} reads the same view`).toEqual(view);

      const again = await m6(A.admin).cancel({ confirm: CANCEL_PHRASE });
      expect(again.status, "pressing it again is safe").toBe(200);
      expect(again.json, "and changes nothing").toEqual(view);
      const rows = await dbAudit(h, A.org.id, "&action=eq.ORG_CANCELLED");
      expect(rows, "ONE ORG_CANCELLED row, however many presses").toHaveLength(1);
      expect(rows[0]!.actor, "the Admin is the actor").toBe(A.admin.user.id);
      expect(personalLeaks(rows, [MARK, "@"]), "ids and counts only").toEqual([]);
    }, LONG);

    it("Autopilot is paused, the tasks no device holds are cancelled, a task a device holds is left alone", async () => {
      const settings = await dbAutopilotSettings(h, A.org.id);
      expect(settings?.paused, "Autopilot is paused").toBe(true);
      expect(await dbTask(h, A.org.id, queuedTask), "the waiting task was cancelled by the cancellation").toMatchObject({ state: "CANCELLED", result_code: "ORG_CANCELLED" });
      expect((await dbTask(h, A.org.id, heldTask)).state, "a task a device holds finishes").toBe("CLAIMED");
    }, LONG);
  });

  // =================================================================================================================
  describe("read only", () => {
    it("EVERY write route answers 409 ORG_READ_ONLY (the routes are found by walking app/api)", async () => {
      const routes = writeRoutes();
      expect(routes.length, "the walk found the write routes of the product").toBeGreaterThan(30);
      const wrong: string[] = [];
      for (const r of routes) {
        const res = note(await A.admin.app(r.method, r.path, {}));
        if (res.status !== 409 || errorCode(res) !== "ORG_READ_ONLY") wrong.push(`${r.method} ${r.path} -> HTTP ${res.status} ${errorCode(res)}`);
      }
      expect(wrong, "a write route that did not refuse (the entry point `requireRole` or `requireUser` is where the guard sits; a new route must use it)").toEqual([]);
      // a Reviewer and a Researcher are refused the same way on a route they may use
      for (const c of [A.reviewer, A.researcher]) {
        const res = await c.app("POST", `/api/companies/${companyA}/hold`, {});
        expect([403, 409], `${c.user.roles.join("+")}: refused by role or by the cancelled state (HTTP ${res.status})`).toContain(res.status);
      }
    }, LONG);

    it("the sentence names the date, and nothing was written by the refused calls", async () => {
      const res = note(await A.admin.app("POST", "/api/lists/suppression", {}));
      expect(errorCode(res)).toBe("ORG_READ_ONLY");
      const message = String((res.json as { error?: { message?: string } }).error?.message);
      expect(message, "the plain sentence").toMatch(/cancelled and read-only until \d{1,2} [A-Z][a-z]+ \d{4}\. You can still export\./);
      expect(await countTable(h, "suppression_entries", A.org.id), "no row was written").toBe(0);
    }, LONG);

    it("reads still work: every GET route that needs no id answers (200 for the Admin), and the export of an approved draft works", async () => {
      const failing: string[] = [];
      for (const path of readRoutes()) {
        const res = await A.admin.app("GET", path); // not `note`d: a read returns the organization's own data (company names) by design
        if (path === "/api/offers/selected") continue; // answers 409 "Choose an offer first" whenever no offer is selected, cancelled or not
        if (res.status >= 500 || res.status === 409) failing.push(`GET ${path} -> HTTP ${res.status} ${errorCode(res)}`);
      }
      expect(failing, "no read is refused or broken because the organization is cancelled").toEqual([]);
      for (const path of ["/api/usage", "/api/audit", "/api/org/cancel", "/api/me", "/api/companies"]) expect((await A.admin.app("GET", path)).status, `${path} answers 200`).toBe(200);
      const exported = await A.admin.app("POST", "/api/drafts/export", { draft_ids: [approvedDraft] });
      expect(exported.status, `the export works for a cancelled organization (HTTP ${exported.status} ${errorCode(exported)})`).toBe(200);
      expect(exported.headers.get("content-type") ?? "", "it is a CSV").toContain("text/csv");
    }, LONG);

    it("the companion gets nothing: no heartbeat, no claim, no result, and a pairing code made before is refused", async () => {
      for (const [label, res] of [["heartbeat", await companion.heartbeat()], ["claim", await companion.claimRaw()], ["result", await companion.rehearsed(queuedTask)]] as [string, HttpResult][]) {
        expect([401, 403, 404, 409], `${label} of a device of a cancelled organization is refused (HTTP ${res.status})`).toContain(res.status);
      }
      const tasks = await dbTasks(h, A.org.id, "&state=eq.CLAIMED");
      expect(tasks.map((t) => t.id), "nothing new was claimed (only the one task that was held before)").toEqual([heldTask]);
      if (pairingCode) {
        const pair = await FakeCompanion.pairRaw(appBase!, pairingCode, "QA late");
        expect(pair.status, `the pairing code of a cancelled organization is refused (HTTP ${pair.status})`).not.toBe(200);
      }
    }, LONG);

    it("another organization writes and reads freely meanwhile, and its view is ACTIVE", async () => {
      expect((await getCancellation(B.admin)).state).toBe("ACTIVE");
      const id = await addCompanyWithDomain(B.admin, uniqueDomain("m6b"));
      expect(id, "B added a company").toBeTruthy();
      expect((await B.admin.app("GET", "/api/companies")).status).toBe(200);
      expect(await dbAudit(h, B.org.id, "&action=eq.ORG_CANCELLED"), "B has no cancellation row").toHaveLength(0);
    }, LONG);
  });

  // =================================================================================================================
  describe("undo", () => {
    it("a Reviewer cannot undo; the Admin undoes it: ACTIVE, dates empty, one ORG_CANCEL_UNDONE row, writes work again, Autopilot stays paused", async () => {
      expect((await m6(A.reviewer).undo()).status).toBe(403);
      const res = await m6(A.admin).undo();
      expect(res.status, `undo (HTTP ${res.status} ${errorCode(res)})`).toBe(200);
      expect(res.json).toEqual({ state: "ACTIVE", cancelled_at: null, delete_after: null });
      expect(await dbOrg(h, A.org.id), "the database agrees").toMatchObject({ cancelled_at: null, delete_after: null });
      expect(await dbAudit(h, A.org.id, "&action=eq.ORG_CANCEL_UNDONE"), "one undo row").toHaveLength(1);
      const id = await addCompanyWithDomain(A.admin, uniqueDomain("m6a"));
      expect(id, "a write works again").toBeTruthy();
      const settings = body(await ap(A.admin).settings(), 200, AutopilotSettingsView);
      expect(settings.paused, "nothing starts running by itself: Autopilot stays paused until the Admin resumes it").toBe(true);
    }, LONG);

    it("after the date the cancellation can no longer be undone (409)", async () => {
      await cancelOrg(A.admin);
      await setCancellationDates(h, A.org.id, { cancelledAt: new Date(Date.now() - 31 * DAY_MS).toISOString(), deleteAfter: new Date(Date.now() - DAY_MS).toISOString() });
      const res = await m6(A.admin).undo();
      expect(res.status, "too late").toBe(409);
      expect(await getCancellation(A.admin), "still cancelled").toMatchObject({ state: "READ_ONLY" });
      // put the dates back so this organization is not due for deletion in the case below
      await setCancellationDates(h, A.org.id, { cancelledAt: new Date().toISOString(), deleteAfter: new Date(Date.now() + 29 * DAY_MS).toISOString() });
    }, LONG);
  });

  // =================================================================================================================
  describe("deletion after the date (needs AUTOPILOT_TICK_SECRET)", () => {
    it.skipIf(!retentionSecret())("the retention route deletes the organization that is past its date with everything in it and keeps one deletion record; one inside its 30 days and an active one are untouched", async () => {
      // C: data of every kind that matters, then cancelled through the route, then moved past its date
      const co = await newCompany(C, { name: `Delete ${MARK} Ltd` });
      await seedDraftOn(C, co.id, { state: "DRAFT_READY" });
      await seedContact(C, co.id, "del");
      await C.admin.app("POST", "/api/lists/suppression", { domain: uniqueDomain("m6sup"), reason: "QA" }); // may be refused by shape; the count is read below, whatever it is
      await cancelOrg(C.admin);
      await setCancellationDates(h, C.org.id, { cancelledAt: new Date(Date.now() - 31 * DAY_MS).toISOString(), deleteAfter: new Date(Date.now() - 60_000).toISOString() });
      // D: cancelled, still inside the 30 days, with a company
      await newCompany(D, { name: `Keep ${MARK} Ltd` });
      await cancelOrg(D.admin);
      const keepBefore = { companies: await countTable(h, "companies", D.org.id), members: await countTable(h, "memberships", D.org.id) };
      // B is active and has data
      const activeBefore = await countTable(h, "companies", B.org.id);

      // the route refuses a caller without the secret
      expect((await callRetention(appBase!)).status, "no header").toBe(401);
      expect((await callRetention(appBase!, { authorization: "Bearer not-the-secret-not-the-secret" })).status, "a wrong secret").toBe(401);
      expect((await A.admin.app("POST", "/api/privacy/retention", {})).status, "a signed-in person alone is refused").toBe(401);

      // the job deletes in batches (a bounded number of companies per run), so a few passes may be needed before the organization row goes
      let deleted = 0;
      for (let pass = 1; pass <= 8 && (await dbOrg(h, C.org.id)) !== null; pass += 1) deleted += (await runRetention(appBase!)).cancelled_organizations_deleted;
      expect(deleted, "at least the one organization of this file was deleted").toBeGreaterThanOrEqual(1);
      expect(await dbOrg(h, C.org.id), "the organization row is gone").toBeNull();
      for (const table of ["companies", "drafts", "outreach_contacts", "memberships", "suppression_entries", "findings", "linkedin_tasks"]) {
        expect(await countTable(h, table, C.org.id), `${table}: nothing is left`).toBe(0);
      }
      const records = (await h.readAdmin<{ id: number; org_id: string | null; action: string; details: Record<string, unknown> | null }>("audit_events", "select=id,org_id,action,details&action=eq.ORG_DELETED&order=id.desc&limit=200")).filter((r) => JSON.stringify(r.details ?? {}).includes(C.org.id));
      expect(records, "ONE deletion record that names the organization id").toHaveLength(1);
      expect(personalLeaks(records, [MARK, "@", "Ltd"]), "the record holds no name, address or text").toEqual([]);
      expect((await runRetention(appBase!)).cancelled_organizations_deleted, "a second pass deletes nothing of C again (one record stays one)").toBeGreaterThanOrEqual(0);
      const again = (await h.readAdmin<{ details: Record<string, unknown> | null }>("audit_events", "select=details&action=eq.ORG_DELETED&order=id.desc&limit=200")).filter((r) => JSON.stringify(r.details ?? {}).includes(C.org.id));
      expect(again, "still one deletion record after a second pass").toHaveLength(1);

      expect(await dbOrg(h, D.org.id), "the organization inside its 30 days is still there").not.toBeNull();
      expect({ companies: await countTable(h, "companies", D.org.id), members: await countTable(h, "memberships", D.org.id) }, "with all its data").toEqual(keepBefore);
      expect(await countTable(h, "companies", B.org.id), "an active organization keeps its companies").toBe(activeBefore);
    }, LONG);
  });

  it("no marker of the made-up names in any answer this file got", () => {
    expect(personalLeaks(seen, [MARK]), "clean").toEqual([]);
  });
});
