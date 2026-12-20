/**
 * The offers step of the Autopilot tick (lib/server/autopilot-offers-step.ts). Offline: the fake store, the real offers service, the offers AI double.
 * Proved: with a selected offer it does nothing; a new ICP version with no offers gets all three made and one selected, as the system; the choice
 * follows what the owner chose for the earlier version (by kind), else NO_BRAINER_A; an unfinished ICP is skipped quietly; no offer text is audited.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { autopilotAuditStore, autopilotContext, runAsAutopilot } from "./actor";
import type { AutopilotStepEnv } from "./autopilot-step-env";
import { resetOffersStepMemory, runOffersStep } from "./autopilot-offers-step";
import { requireSelectedOffer } from "./offers-service";
import type { FakeStore } from "./fake-store";
import { ADMIN, ORG, as, auditsOf, newWorld, resetWorld, type World } from "../../tests/support/cr016";
import { autopilotOn, criteria, installDoubles, removeDoubles, seedIcp, seedIcpAndOffer } from "../../tests/support/cr018";

let w: World;
let store: FakeStore;
let spies: ReturnType<typeof vi.spyOn>[] = [];

beforeEach(async () => {
  w = newWorld();
  store = w.store;
  installDoubles();
  resetOffersStepMemory();
  spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
  await autopilotOn(store, {});
});
afterEach(() => {
  spies.forEach((s) => s.mockRestore());
  removeDoubles();
  resetWorld();
});

async function pass(): Promise<{ failures: number }> {
  const run = { failures: 0 };
  const settings = (await store.getAutopilotSettings(ORG))!;
  const env: AutopilotStepEnv = {
    store: autopilotAuditStore(store), ctx: autopilotContext({ id: ORG, name: "Org A" }), settings: () => settings, at: w.now(), day: "2026-12-20",
    more: async () => true, take: async () => true, count: () => undefined, failed: () => { run.failures += 1; },
  };
  await runAsAutopilot(() => runOffersStep(env));
  return run;
}

const selectedKinds = async () => {
  const context = await requireSelectedOffer(autopilotContext({ id: ORG, name: "Org A" }));
  return (context.offers ?? [context.offer]).map((o) => o.kind);
};

describe("the offers step", () => {
  it("does nothing while an offer is selected for the current ICP version", async () => {
    await seedIcpAndOffer(store);
    const before = (await store.listOffers(ORG)).map((o) => o.id);
    await pass();
    expect((await store.listOffers(ORG)).map((o) => o.id)).toEqual(before);
  });

  it("makes the three offers and selects NO_BRAINER_A for a first ICP, as the system", async () => {
    await seedIcp(store);
    const run = await pass();
    expect(run.failures).toBe(0);
    expect((await store.listOffers(ORG)).map((o) => o.kind).sort()).toEqual(["NO_BRAINER_A", "NO_BRAINER_B", "REGULAR"]);
    expect(await selectedKinds()).toEqual(["NO_BRAINER_A"]);
    const rows = auditsOf(store, "OFFER_SELECTED");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.actor ?? null).toBeNull();
  });

  it("selects the kind the owner chose for the earlier ICP version when the ICP changes", async () => {
    await seedIcpAndOffer(store); // the seed selects offers[1] = NO_BRAINER_B on version 1
    expect(await selectedKinds()).toEqual(["NO_BRAINER_B"]);
    as(store, ADMIN);
    const next = await store.insertIcpVersion(ORG, 2, { ...criteria, niche: "Dental clinics in the UK" }, ADMIN, { source: "manual", evidence: [], profile: (await store.listIcpVersions(ORG))[0]!.profile as never, complete: true });
    expect(next.ok).toBe(true);
    await expect(requireSelectedOffer(autopilotContext({ id: ORG, name: "Org A" }))).rejects.toMatchObject({ message: "Choose an offer first" });
    await pass();
    expect(await selectedKinds()).toEqual(["NO_BRAINER_B"]);
    expect((await store.listOffers(ORG)).filter((o) => o.icp_version === 2)).toHaveLength(3);
  });

  it("skips quietly when there is no ICP, and never writes offer text into the audit rows", async () => {
    const run = await pass();
    expect(run.failures).toBe(0);
    expect(await store.listOffers(ORG)).toHaveLength(0);
    await seedIcp(store);
    await pass();
    const text = JSON.stringify([...auditsOf(store, "OFFERS_GENERATED"), ...auditsOf(store, "OFFER_SELECTED")]);
    expect(text).not.toMatch(/headline|promise|deliverable/i);
  });
});
