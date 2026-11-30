import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupServer } from "msw/node";
import { api, setApiBaseUrl } from "./api";
import { createHandlers } from "./mocks/handlers";
import { createMockDb } from "./mocks/state";
import { seedM4b } from "./mocks/discovery";
import { SECTION_ORDER, sectionsFor } from "./icp-sections";
import { fitChips, loadSignals, normalizeSignals, saveSignals, signalsText } from "./discovery";

const db = createMockDb({ signedIn: true });
const server = setupServer(...createHandlers(db));

beforeAll(() => {
  setApiBaseUrl("http://localhost:3000");
  server.listen({ onUnhandledRequest: "error" });
});
afterEach(() => {
  server.resetHandlers();
  Reflect.deleteProperty(globalThis, "sessionStorage");
});
afterAll(() => server.close());
beforeEach(() => {
  Object.assign(db, createMockDb({ signedIn: true }));
  seedM4b(db, "m4b");
});

const fakeStorage = (initial: Record<string, string> = {}) => {
  const store = { ...initial };
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => void (store[k] = v), removeItem: (k: string) => void delete store[k] },
  });
  return store;
};

describe("signal helpers", () => {
  it("keeps known signals once, in a fixed order, at most 2", () => {
    expect(normalizeSignals(["hiring", "expansion", "hiring", "other", 5])).toEqual(["expansion", "hiring"]);
    expect(normalizeSignals("nope")).toEqual([]);
    expect(normalizeSignals(undefined)).toEqual([]);
  });
  it("writes them as plain text", () => {
    expect(signalsText(["hiring", "expansion"])).toBe("Expansion, Hiring");
    expect(signalsText(["hiring"])).toBe("Hiring");
    expect(signalsText([])).toBe("");
    expect(signalsText(undefined)).toBe("");
  });
  it("remembers the choice for the session, and survives blocked or broken storage", () => {
    expect(loadSignals()).toEqual([]); // no storage at all
    const store = fakeStorage();
    saveSignals(["hiring", "bogus" as never]);
    expect(JSON.parse(store["discovery-signals"])).toEqual(["hiring"]);
    expect(loadSignals()).toEqual(["hiring"]);
    fakeStorage({ "discovery-signals": "{not json" });
    expect(loadSignals()).toEqual([]);
    Object.defineProperty(globalThis, "sessionStorage", { configurable: true, get: () => { throw new Error("blocked"); } });
    expect(loadSignals()).toEqual([]);
    expect(() => saveSignals(["hiring"])).not.toThrow();
  });
});

describe("the ICP page no longer has a buying signals section", () => {
  it("is out of the section order and never shown", () => {
    expect(SECTION_ORDER).not.toContain("signals");
    seedM4b(db, "m4b");
    expect(sectionsFor(db.icpVersions[0])).not.toContain("signals");
  });
});

describe("mock discovery with signals", () => {
  it("accepts signals, records them on the run and adds a signal fit chip", async () => {
    await api.startDiscovery({ signals: ["hiring"] });
    await api.getDiscovery();
    const s = await api.getDiscovery();
    expect(s.run?.signals).toEqual(["hiring"]);
    const chips = fitChips(s.candidates[0]).map((c) => c.label);
    expect(chips).toContain("Buying signal matched");
    expect(fitChips(s.candidates[1]).map((c) => c.label)).toContain("Buying signal not matched");
    for (const c of s.candidates) expect(c.checked_count).toBe(c.fit.length);
  });
  it("none is fine, and a body that is not valid is refused", async () => {
    await api.startDiscovery();
    await api.getDiscovery();
    const s = await api.getDiscovery();
    expect(s.run?.signals).toEqual([]);
    expect(s.candidates.every((c) => !c.fit.some((f) => f.criterion === "signal"))).toBe(true);
    await expect(api.startDiscovery({ signals: ["expansion", "hiring", "x" as never] })).rejects.toMatchObject({ status: 400 });
  });
});
