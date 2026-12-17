/**
 * Milestone 6 (WS-BE-2), cancellation and the read-only guard (FR-CAP-5, AC34). Offline: the fake store and the real route handlers; no database, no network.
 *
 * Proved here: only an Admin cancels or undoes; the typed phrase is the second confirmation; cancelling sets 30 days, pauses Autopilot, cancels the LinkedIn tasks no device holds (and no more) and writes
 * ONE audit row with counts only; EVERY write route of the app (found by scanning `app/api`) answers ORG_READ_ONLY for a cancelled organization, except the named ones; reads and the export still work; a
 * second organization is untouched; undo works until the date and not after; Autopilot and the companion stop for a cancelled organization; and nothing personal reaches an audit row or a log line.
 */
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError as ApiErrorBody } from "@/lib/contracts";
import { CANCEL_PHRASE, CANCELLATION_READ_ONLY_DAYS, CancellationView } from "@/lib/contracts/governance";
import { GET as getAudit } from "@/app/api/audit/route";
import { GET as getCancel, POST as postCancel } from "@/app/api/org/cancel/route";
import { POST as postUndo } from "@/app/api/org/cancel/undo/route";
import { GET as getAutopilotStatus } from "@/app/api/autopilot/status/route";
import { POST as postExport } from "@/app/api/drafts/export/route";
import { ADMIN, ADMIN_B, CONTACT_NAME, CONTACT_URL, DAY, DRAFT_TEXT, ORG, ORG_B, RESEARCHER, REVIEWER, UNKNOWN_ID, api, as, auditText, auditsOf, newWorld, pairDevice, request, resetWorld, seedCompany, seedContact, seedDraft, seedTask, type World } from "../../tests/support/cr016";
import { autopilotOn } from "../../tests/support/cr018";
import { resetAutopilotTickMemory, runAutopilotTick } from "./autopilot-tick-service";
import type { FakeStore } from "./fake-store";

let w: World;
let store: FakeStore;
let consoleSpies: ReturnType<typeof vi.spyOn>[] = [];
const logged = (): string => JSON.stringify(consoleSpies.flatMap((s) => s.mock.calls));

beforeEach(() => {
  w = newWorld();
  store = w.store;
  resetAutopilotTickMemory();
  consoleSpies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
});
afterEach(() => {
  consoleSpies.forEach((s) => s.mockRestore());
  resetWorld();
});

const errorOf = async (res: Response): Promise<{ code: string; message: string }> => ApiErrorBody.parse(await res.json()).error;
const cancel = (body: unknown = { confirm: CANCEL_PHRASE }) => postCancel(request("POST", body, "http://x/api/org/cancel"));
/** The real handler takes no argument in its type, but Next passes the request: pass it, as the server does, so the method is recorded. */
const undo = () => (postUndo as (r: Request) => Promise<Response>)(request("POST", undefined, "http://x/api/org/cancel/undo"));
const view = async (res: Response) => {
  expect(res.status).toBe(200);
  return CancellationView.parse(await res.json());
};

// =====================================================================================================================
describe("who may cancel, and the two confirmations", () => {
  it("every role reads ACTIVE for an organization that never cancelled", async () => {
    for (const id of [ADMIN, REVIEWER, RESEARCHER]) {
      as(store, id);
      expect(await view(await getCancel())).toEqual({ state: "ACTIVE", cancelled_at: null, delete_after: null });
    }
  });

  it("a Reviewer and a Researcher are refused (403) and nothing changes; a signed-out call is 401", async () => {
    for (const id of [REVIEWER, RESEARCHER]) {
      as(store, id);
      expect((await cancel()).status).toBe(403);
      expect((await undo()).status).toBe(403);
    }
    as(store, null);
    expect((await cancel()).status).toBe(401);
    expect(await store.getOrgCancellation(ORG)).toEqual({ cancelled_at: null, delete_after: null });
    expect(auditsOf(store, "ORG_CANCELLED")).toHaveLength(0);
  });

  it("the typed phrase is the second confirmation: a missing, wrong, lower-case or extra-field body cancels nothing", async () => {
    for (const body of [{}, { confirm: "cancel my organization" }, { confirm: "CANCEL" }, { confirm: CANCEL_PHRASE, extra: 1 }, { confirm: ` ${CANCEL_PHRASE}` }]) {
      const res = await cancel(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect((await errorOf(res)).code).toBe("VALIDATION_FAILED");
    }
    expect((await postCancel(new Request("http://x/api/org/cancel", { method: "POST", body: "not json" }))).status).toBe(400);
    expect(await store.getOrgCancellation(ORG)).toEqual({ cancelled_at: null, delete_after: null });
  });
});

// =====================================================================================================================
describe("cancelling", () => {
  it("makes the organization read-only for 30 days and writes ONE audit row with ids and counts only; pressing again changes and audits nothing", async () => {
    const v = await view(await cancel());
    expect(v.state).toBe("READ_ONLY");
    expect(Date.parse(v.delete_after!) - Date.parse(v.cancelled_at!)).toBe(CANCELLATION_READ_ONLY_DAYS * DAY);
    expect(v.cancelled_at).toBe(w.now().toISOString());
    const rows = auditsOf(store, "ORG_CANCELLED");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ orgId: ORG, actor: ADMIN, targetType: "organization", targetId: ORG, details: { delete_after: v.delete_after, autopilot_paused: false, tasks_cancelled: 0 } });
    w.advance(DAY);
    expect(await view(await cancel())).toEqual(v); // the first time stays
    expect(auditsOf(store, "ORG_CANCELLED")).toHaveLength(1);
    for (const id of [ADMIN, REVIEWER, RESEARCHER]) {
      as(store, id);
      expect(await view(await getCancel())).toEqual(v);
    }
  });

  it("pauses Autopilot (reason MANUAL), cancels the tasks no device holds, whoever queued them, and leaves a task a device holds, a finished task and the other organization alone", async () => {
    await autopilotOn(store);
    const company = await seedCompany(store, ORG);
    const contact = seedContact(store, ORG, company);
    const draft = seedDraft(store, ORG, company);
    const queued = seedTask(store, ORG, { kind: "MESSAGE", state: "QUEUED", company_id: company, contact_id: contact.id, draft, queued_by: REVIEWER });
    const bySystem = seedTask(store, ORG, { kind: "MESSAGE", state: "QUEUED", company_id: company, contact_id: contact.id, draft, queued_by: null });
    const waiting = seedTask(store, ORG, { kind: "MESSAGE", state: "WAITING_FOR_CONNECTION", company_id: company, contact_id: contact.id, draft, queued_by: ADMIN });
    const search = seedTask(store, ORG, { kind: "FIND_CONTACTS", state: "QUEUED", company_id: company, contact_id: null, queued_by: null });
    const held = seedTask(store, ORG, { kind: "MESSAGE", state: "CLAIMED", company_id: company, contact_id: contact.id, draft, device_id: "d1", claimed_at: w.now().toISOString(), lease_expires_at: new Date(w.now().getTime() + 60_000).toISOString() });
    const done = seedTask(store, ORG, { kind: "MESSAGE", state: "COMPLETED", company_id: company, contact_id: contact.id, draft });
    const companyB = await seedCompany(store, ORG_B);
    const contactB = seedContact(store, ORG_B, companyB);
    const otherOrg = seedTask(store, ORG_B, { kind: "MESSAGE", state: "QUEUED", company_id: companyB, contact_id: contactB.id, draft: seedDraft(store, ORG_B, companyB), queued_by: ADMIN_B });

    await view(await cancel());

    const state = (t: { id: string }) => store.linkedinTasks.find((x) => x.id === t.id)!;
    for (const t of [queued, bySystem, waiting, search]) expect(state(t), t.id).toMatchObject({ state: "CANCELLED", result_code: "ORG_CANCELLED" });
    expect(state(held).state).toBe("CLAIMED");
    expect(state(done).state).toBe("COMPLETED");
    expect(state(otherOrg).state).toBe("QUEUED");
    expect(await store.getAutopilotSettings(ORG)).toMatchObject({ enabled: true, paused: true, pause_reason: "MANUAL" });
    expect(auditsOf(store, "ORG_CANCELLED")[0]!.details).toMatchObject({ autopilot_paused: true, tasks_cancelled: 4 });
  });

  it("an organization with no Autopilot settings gets none created", async () => {
    await view(await cancel());
    expect(await store.getAutopilotSettings(ORG)).toBeNull();
  });

  it("a sweep that fails leaves the organization cancelled, says so in plain words, logs the error KIND only, and pressing again finishes it", async () => {
    const company = await seedCompany(store, ORG);
    const contact = seedContact(store, ORG, company);
    const t = seedTask(store, ORG, { kind: "MESSAGE", state: "QUEUED", company_id: company, contact_id: contact.id, draft: seedDraft(store, ORG, company) });
    const real = store.listUnclaimedTasks;
    store.listUnclaimedTasks = async () => {
      throw new Error(`boom ${CONTACT_NAME}`);
    };
    const res = await cancel();
    expect(res.status).toBe(409);
    expect((await errorOf(res)).message).not.toContain(CONTACT_NAME);
    expect((await store.getOrgCancellation(ORG)).cancelled_at).not.toBeNull();
    expect(logged()).not.toContain(CONTACT_NAME);
    expect(logged()).toContain("Error");
    store.listUnclaimedTasks = real;
    await view(await cancel());
    expect(store.linkedinTasks.find((x) => x.id === t.id)!.state).toBe("CANCELLED");
    expect(auditsOf(store, "ORG_CANCELLED")).toHaveLength(1); // written by the first call, which cancelled
  });
});

// =====================================================================================================================
describe("the read-only guard: every write is refused, reads and exports work", () => {
  /** The routes that must NOT answer ORG_READ_ONLY, and why. Anything else that is not a GET must. */
  const EXEMPT: Record<string, string> = {
    "org/cancel": "the cancellation itself (idempotent, allowed while cancelled)",
    "org/cancel/undo": "the way back",
    "drafts/export": "exports still work",
    org: "creating a first organization works before any organization exists",
    "autopilot/tick": "secret-protected; Autopilot skips a cancelled organization inside the tick",
    "privacy/retention": "secret-protected; the retention job deletes a cancelled organization after its date",
    "companion/pair": "the pairing code is the credential; the paired device is refused on its next call",
    "companion/claim": "a device token, no session (refused through requireDevice: see the companion test below)",
    "companion/heartbeat": "a device token, no session",
    "companion/tasks/[id]/result": "a device token, no session",
  };
  const API_ROOT = join(process.cwd(), "app", "api");
  const routeFiles = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? routeFiles(p) : n === "route.ts" ? [p] : [];
    });
  const routes = routeFiles(API_ROOT).map((file) => ({ key: file.slice(API_ROOT.length + 1).replace(/\\/g, "/").replace(/\/route\.ts$/, ""), file }));

  it("the scan finds the routes (so an empty list can never pass)", () => {
    expect(routes.length).toBeGreaterThan(40);
    expect(routes.map((r) => r.key)).toEqual(expect.arrayContaining(["audit", "org/cancel", "org/cancel/undo", "drafts/export", "linkedin/settings"]));
  });

  it("every other write route (POST, PUT, PATCH, DELETE under app/api) answers 409 ORG_READ_ONLY for a cancelled organization, found by scanning the folder", async () => {
    await view(await cancel());
    as(store, ADMIN);
    const params = Promise.resolve({ id: UNKNOWN_ID, userId: UNKNOWN_ID, companyId: UNKNOWN_ID, candidateId: UNKNOWN_ID });
    const refused: string[] = [];
    for (const r of routes) {
      const mod = (await import(/* @vite-ignore */ `../../app/api/${r.key}/route`)) as Record<string, unknown>;
      for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
        const fn = mod[method];
        if (typeof fn !== "function") continue;
        const id = `${method} ${r.key}`;
        if (r.key in EXEMPT) continue;
        const res = await (fn as (q: Request, c: unknown) => Promise<Response>)(request(method, {}, `http://x/api/${r.key}`), { params });
        const body = (await res.json().catch(() => ({}))) as { error?: { code?: string } };
        expect(body.error?.code, id).toBe("ORG_READ_ONLY");
        expect(res.status, id).toBe(409);
        refused.push(id);
      }
    }
    expect(refused.length).toBeGreaterThan(40);
  });

  it("the same routes are not refused while the organization is active (the guard is the cancellation, nothing else)", async () => {
    as(store, ADMIN);
    const res = await api.saveSettings({});
    expect((await errorOf(res)).code).toBe("VALIDATION_FAILED"); // reaches the route's own check
    await cancel();
    expect((await errorOf(await api.saveSettings({}))).code).toBe("ORG_READ_ONLY");
  });

  it("the message holds one date and says exports still work", async () => {
    const v = await view(await cancel());
    const err = await errorOf(await api.saveSettings({}));
    expect(err.code).toBe("ORG_READ_ONLY");
    expect(err.message).toMatch(/^This organization is cancelled and read-only until \d{1,2} [A-Z][a-z]+ \d{4}\. You can still export\.$/);
    expect(err.message).toContain(String(new Date(v.delete_after!).getUTCFullYear()));
  });

  it("every role is refused (a Reviewer's write is 403 by role first or ORG_READ_ONLY by the guard; never a success)", async () => {
    await cancel();
    for (const id of [REVIEWER, RESEARCHER]) {
      as(store, id);
      const res = await api.queue({});
      expect([403, 409]).toContain(res.status);
    }
  });

  it("reads still work: the cancellation view, the audit log, Autopilot status and the LinkedIn lists", async () => {
    await cancel();
    as(store, ADMIN);
    expect((await getCancel()).status).toBe(200);
    expect((await getAudit(request("GET", undefined, "http://x/api/audit"))).status).toBe(200);
    expect((await getAutopilotStatus()).status).toBe(200);
    expect((await api.settings()).status).toBe(200);
    expect((await api.devices()).status).toBe(200);
    expect((await api.tasks()).status).toBe(200);
  });

  it("an export still works for a cancelled organization", async () => {
    const company = await seedCompany(store, ORG);
    const draft = seedDraft(store, ORG, company, { state: "APPROVED" });
    await cancel();
    as(store, REVIEWER);
    const res = await postExport(request("POST", { draft_ids: [draft.id] }, "http://x/api/drafts/export"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(await res.text()).not.toContain(CONTACT_NAME);
  });

  it("a second organization is not affected: its Admin still writes and reads its own state", async () => {
    await cancel();
    as(store, ADMIN_B);
    expect(await view(await getCancel())).toEqual({ state: "ACTIVE", cancelled_at: null, delete_after: null });
    as(store, ADMIN_B);
    const res = await api.saveSettings({ enabled: false });
    expect((await errorOf(res)).code).not.toBe("ORG_READ_ONLY");
    expect((await api.pairing()).status).toBe(201);
  });
});

// =====================================================================================================================
describe("undo", () => {
  it("ends the read-only time inside the 30 days: writes work again, ONE audit row, Autopilot stays paused, cancelled tasks stay cancelled", async () => {
    await autopilotOn(store);
    const company = await seedCompany(store, ORG);
    const t = seedTask(store, ORG, { kind: "MESSAGE", state: "QUEUED", company_id: company, contact_id: seedContact(store, ORG, company).id, draft: seedDraft(store, ORG, company) });
    await cancel();
    w.advance(29 * DAY);
    expect(await view(await undo())).toEqual({ state: "ACTIVE", cancelled_at: null, delete_after: null });
    expect(auditsOf(store, "ORG_CANCEL_UNDONE")).toHaveLength(1);
    expect(auditsOf(store, "ORG_CANCEL_UNDONE")[0]).toMatchObject({ orgId: ORG, actor: ADMIN, targetType: "organization", targetId: ORG });
    expect((await errorOf(await api.saveSettings({}))).code).toBe("VALIDATION_FAILED"); // not read-only any more
    expect(await store.getAutopilotSettings(ORG)).toMatchObject({ paused: true });
    expect(store.linkedinTasks.find((x) => x.id === t.id)!.state).toBe("CANCELLED");
  });

  it("is refused when the organization is not cancelled (409), and after the 30 days (409, still read-only)", async () => {
    expect((await errorOf(await undo())).code).toBe("CONFLICT");
    await cancel();
    w.advance(CANCELLATION_READ_ONLY_DAYS * DAY);
    const res = await undo();
    expect(res.status).toBe(409);
    expect((await errorOf(res)).message).toContain("30 days");
    expect((await store.getOrgCancellation(ORG)).cancelled_at).not.toBeNull();
    expect(auditsOf(store, "ORG_CANCEL_UNDONE")).toHaveLength(0);
  });

  it("a cancellation can be made again after an undo (a fresh 30 days)", async () => {
    const first = await view(await cancel());
    await undo();
    w.advance(3 * DAY);
    const second = await view(await cancel());
    expect(Date.parse(second.cancelled_at!)).toBeGreaterThan(Date.parse(first.cancelled_at!));
    expect(auditsOf(store, "ORG_CANCELLED")).toHaveLength(2);
  });
});

// =====================================================================================================================
describe("Autopilot and the companion stop for a cancelled organization", () => {
  it("the tick skips a cancelled organization even when its Autopilot is still on and not paused, and still ticks the other one", async () => {
    await autopilotOn(store); // organization A
    await store.saveAutopilotSettings(ORG_B, { enabled: true, min_band: "HIGH", discovery_runs_per_day: 1, companies_per_day: 3, follow_up_after_days: 5 }, ADMIN_B, "2026-12-15T09:00:00.000Z");
    await store.markOrgCancelled(ORG, w.now().toISOString(), new Date(w.now().getTime() + 30 * DAY).toISOString()); // no pause: the check inside the tick must stop it
    const before = store.audits.length;
    const total = await runAutopilotTick();
    expect(total.organizations).toBe(1); // only B
    expect((await store.getAutopilotSettings(ORG))!.last_tick_at).not.toBeNull(); // looked at and released, nothing done
    expect(store.audits.slice(before).filter((a) => a.orgId === ORG)).toHaveLength(0);
  });

  it("a paired companion of a cancelled organization gets 409 ORG_READ_ONLY on claim, heartbeat and result; another organization's companion is not affected", async () => {
    const dev = await pairDevice(store, "Laptop", ADMIN);
    const devB = await pairDevice(store, "Laptop B", ADMIN_B);
    as(store, ADMIN);
    await cancel();
    for (const res of [await dev.claim(), await dev.heartbeat(), await dev.result(UNKNOWN_ID, { outcome: "DONE" })]) {
      expect(res.status).toBe(409);
      expect((await errorOf(res)).code).toBe("ORG_READ_ONLY");
    }
    expect((await devB.heartbeat()).status).toBe(200);
    expect(store.linkedinTasks.every((t) => t.state !== "CLAIMED")).toBe(true);
  });
});

// =====================================================================================================================
describe("privacy", () => {
  it("no audit row, view, error or log line holds a name, a profile link or a message text", async () => {
    const company = await seedCompany(store, ORG);
    const contact = seedContact(store, ORG, company, { name: CONTACT_NAME });
    seedTask(store, ORG, { kind: "MESSAGE", state: "QUEUED", company_id: company, contact_id: contact.id, draft: seedDraft(store, ORG, company, { text: DRAFT_TEXT }) });
    const body = JSON.stringify([await (await cancel()).json(), await (await undo()).json(), await (await cancel()).json()]);
    for (const text of [body, auditText(store), logged()]) {
      expect(text).not.toContain(CONTACT_NAME);
      expect(text).not.toContain(CONTACT_URL);
      expect(text).not.toContain(DRAFT_TEXT);
    }
  });
});
