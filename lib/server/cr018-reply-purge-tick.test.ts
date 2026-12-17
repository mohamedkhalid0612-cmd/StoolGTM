/**
 * CR-018 phase F3, review fix 4: THE PURGE OF REPLY TEXTS RUNS IN EVERY TICK, BEFORE THE ORGANIZATIONS (lib/server/autopilot-tick-service.ts `runAutopilotTick`). Offline: the fake store, the real tick
 * called directly, the three AI doubles of tests/support/cr018.ts, no database, no network. A spy on `fetch` proves nothing else is called.
 *
 * Proved here: the texts AND the hashes of expired replies are removed while no organization has Autopilot on, while one is paused and another is off, and when the run is for one organization; the
 * audit row holds the count only (no organization, no id, no text); one run removes at most one batch; a purge that fails never stops the run (the organizations are still ticked, the log holds the
 * kind of error only); nothing private reaches an audit row or a log line; a reply that has not expired keeps its text and its hash.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN_B, DAY, ORG, ORG_B, auditsOf, auditText, newWorld, resetWorld, type World } from "../../tests/support/cr016";
import { autopilotOn, installDoubles, removeDoubles } from "../../tests/support/cr018";
import { REPLY_PURGE_PER_PASS } from "./autopilot-reply-read-step";
import { resetAutopilotTickMemory, runAutopilotTick } from "./autopilot-tick-service";
import type { FakeStore } from "./fake-store";
import type { ReplyRow } from "./reply-store";

let w: World;
let store: FakeStore;
let fetchSpy: ReturnType<typeof vi.spyOn>;
let consoleSpies: ReturnType<typeof vi.spyOn>[] = [];

const SECRET_TEXT = "Yes. zq-purge-tick-1";

beforeEach(() => {
  w = newWorld();
  store = w.store;
  installDoubles();
  resetAutopilotTickMemory();
  fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
    throw new Error("the purge must not call another system");
  });
  consoleSpies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
});
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  consoleSpies.forEach((s) => s.mockRestore());
  fetchSpy.mockRestore();
  resetWorld();
  removeDoubles();
});

const logged = (): string[] => consoleSpies.flatMap((s) => s.mock.calls).map((c: unknown[]) => String(c[0]));

/** A stored reply straight into the fake store (the purge reads no company or contact). */
function reply(o: { org?: string; expired: boolean; n: number }): ReplyRow {
  const row: ReplyRow = {
    id: store.id("0e1e1e1e"),
    org_id: o.org ?? ORG,
    company_id: store.id("0c0c0c0c"),
    contact_id: store.id("0d0d0d0d"),
    outreach_id: null,
    text: SECRET_TEXT,
    text_hash: `${String(o.n).padStart(64, "a")}`,
    received_at: new Date(w.now().getTime() - 40 * DAY).toISOString(),
    expires_at: new Date(w.now().getTime() + (o.expired ? -1000 * (o.n + 1) : 10 * DAY)).toISOString(),
    state: "HANDED_OVER",
    class: "OTHER",
    class_source: "rule",
    hand_over: ["UNCLEAR"],
    answer_draft_id: null,
    classify_attempts: 0,
    created_at: w.now().toISOString(),
    updated_at: w.now().toISOString(),
  };
  store.replies.push(row);
  return row;
}
const rowOf = (r: ReplyRow) => store.replies.find((x) => x.id === r.id)!;

describe("the purge runs in every tick, whatever any organization's Autopilot is", () => {
  it("no organization has Autopilot set up: the expired text and hash are gone, a fresh reply keeps both, one audit row holds the count only", async () => {
    const old = reply({ expired: true, n: 1 });
    const fresh = reply({ expired: false, n: 2 });
    const result = await runAutopilotTick();
    expect(result.organizations).toBe(0);
    expect(rowOf(old)).toMatchObject({ text: null, text_hash: null, state: "HANDED_OVER", class: "OTHER" });
    expect(rowOf(fresh).text).toBe(SECRET_TEXT);
    expect(rowOf(fresh).text_hash).not.toBeNull();
    const rows = auditsOf(store, "REPLIES_PURGED");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actor: null, orgId: null });
    expect(rows[0]!.details).toEqual({ count: 1, actor_kind: "autopilot" });
    expect(`${auditText(store)}${JSON.stringify(logged())}`).not.toContain("zq-purge-tick");
  });

  it("one organization paused and another switched off: both organizations' expired texts are removed", async () => {
    await autopilotOn(store);
    await store.setAutopilotPause(ORG, { reason: "MANUAL" }, null, w.now().toISOString());
    await store.saveAutopilotSettings(ORG_B, { enabled: false, min_band: "HIGH", discovery_runs_per_day: 1, companies_per_day: 3, follow_up_after_days: 5 }, ADMIN_B, w.now().toISOString());
    const a = reply({ org: ORG, expired: true, n: 3 });
    const b = reply({ org: ORG_B, expired: true, n: 4 });
    expect((await runAutopilotTick()).organizations).toBe(0);
    expect(rowOf(a)).toMatchObject({ text: null, text_hash: null });
    expect(rowOf(b)).toMatchObject({ text: null, text_hash: null });
    expect(auditsOf(store, "REPLIES_PURGED").map((x) => (x.details as { count: number }).count)).toEqual([2]);
  });

  it("a run for one organization (the companion's claim) purges too, and the organization is still ticked", async () => {
    await autopilotOn(store);
    const old = reply({ org: ORG_B, expired: true, n: 5 });
    const claim = vi.spyOn(store, "claimAutopilotTick");
    expect((await runAutopilotTick(ORG)).organizations).toBe(1);
    expect(claim).toHaveBeenCalledTimes(1);
    expect(rowOf(old)).toMatchObject({ text: null, text_hash: null });
  });

  it("removes at most one batch per run, and the rest on the next run", async () => {
    const all = Array.from({ length: REPLY_PURGE_PER_PASS + 3 }, (_, i) => reply({ expired: true, n: i }));
    await runAutopilotTick();
    expect(all.filter((r) => rowOf(r).text === null)).toHaveLength(REPLY_PURGE_PER_PASS);
    await runAutopilotTick();
    expect(all.filter((r) => rowOf(r).text === null && rowOf(r).text_hash === null)).toHaveLength(REPLY_PURGE_PER_PASS + 3);
    expect(auditsOf(store, "REPLIES_PURGED").map((x) => (x.details as { count: number }).count)).toEqual([REPLY_PURGE_PER_PASS, 3]);
  });

  it("a run with nothing to remove writes no audit row", async () => {
    reply({ expired: false, n: 6 });
    await runAutopilotTick();
    expect(auditsOf(store, "REPLIES_PURGED")).toHaveLength(0);
  });

  it("a purge that fails never stops the run: the organization is still ticked and the log holds the kind of error only", async () => {
    await autopilotOn(store);
    reply({ expired: true, n: 7 });
    store.purgeExpiredReplies = async () => {
      throw new Error(`database down ${SECRET_TEXT}`);
    };
    const claim = vi.spyOn(store, "claimAutopilotTick");
    const result = await runAutopilotTick();
    expect(result.organizations).toBe(1);
    expect(claim).toHaveBeenCalledTimes(1);
    expect(logged()).toContain("Autopilot: the tick could not remove expired reply texts (Error).");
    expect(JSON.stringify(logged())).not.toContain("zq-purge-tick");
  });
});
