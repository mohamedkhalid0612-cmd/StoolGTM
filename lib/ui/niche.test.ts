import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupServer } from "msw/node";
import { NICHE_FIRST, SIZE_FIRST } from "@/lib/contracts/icp";
import { api, setApiBaseUrl } from "./api";
import { createHandlers } from "./mocks/handlers";
import { createMockDb } from "./mocks/state";
import { seedM4d } from "./mocks/offers";
import { seedM4b } from "./mocks/discovery";
import { previewQueries } from "./discovery";
import { isProgressGateMessage, missingItems, buildNicheSave, hasNiche, isBroadNiche, initialNicheChoice, nicheOptions, offersBlockedReason, validateNiche } from "./niche";

const db = createMockDb({ signedIn: true });
const server = setupServer(...createHandlers(db));

beforeAll(() => {
  setApiBaseUrl("http://localhost:3000");
  server.listen({ onUnhandledRequest: "error" });
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => {
  Object.assign(db, createMockDb({ signedIn: true }));
});

describe("nicheOptions", () => {
  it("offers the verified industries, trimmed and without blanks or repeats", () => {
    expect(nicheOptions(["Logistics", " logistics ", "", "Retail", "x"])).toEqual(["Logistics", "Retail"]);
  });
});

describe("validateNiche", () => {
  it("needs a choice and 2 to 100 characters", () => {
    expect(validateNiche(null).ok).toBe(false);
    expect(validateNiche({ kind: "own", text: "   " }).ok).toBe(false);
    expect(validateNiche({ kind: "own", text: "a" }).ok).toBe(false);
    expect(validateNiche({ kind: "own", text: "x".repeat(101) }).ok).toBe(false);
    expect(validateNiche({ kind: "own", text: "  cosmetic   dentistry clinics " })).toEqual({ ok: true, niche: "cosmetic dentistry clinics" });
    expect(validateNiche({ kind: "pick", value: "Logistics" })).toEqual({ ok: true, niche: "Logistics" });
  });
});

describe("buildNicheSave", () => {
  it("keeps every other criteria value and the profile, and starts from this version", () => {
    seedM4d(db, "m4d-noniche");
    const v = db.icpVersions[0];
    const built = buildNicheSave(v, { kind: "pick", value: "Retail" });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.input.criteria).toEqual({ ...v.criteria, niche: "Retail" });
    expect(built.input.profile).toEqual(v.profile);
    expect(built.input.base_version).toBe(v.version);
  });
  it("refuses a missing choice with a plain message", () => {
    seedM4d(db, "m4d-noniche");
    const built = buildNicheSave(db.icpVersions[0], null);
    expect(built.ok).toBe(false);
  });
});

describe("initialNicheChoice and gating text", () => {
  it("a niche equal to an industry is a pick, anything else is typed", () => {
    seedM4d(db, "m4d");
    const v = db.icpVersions[0];
    expect(initialNicheChoice(v)).toEqual({ kind: "pick", value: "Logistics" });
    expect(initialNicheChoice({ criteria: { ...v.criteria, niche: "cold chain logistics" } })).toEqual({ kind: "own", text: "cold chain logistics" });
    seedM4d(db, "m4d-noniche");
    expect(initialNicheChoice(db.icpVersions[0])).toBeNull();
    expect(hasNiche(db.icpVersions[0])).toBe(false);
  });
  it("Offers are blocked with the contract message until a niche exists", () => {
    expect(offersBlockedReason({ employees_min: 1, employees_max: 5 })).toBe(NICHE_FIRST);
    expect(offersBlockedReason({ niche: "x1", employees_min: 1, employees_max: 5 })).toBeNull();
    expect(offersBlockedReason({ niche: "x1", employees_min: 1 })).toBe(SIZE_FIRST);
    expect(offersBlockedReason({})).toBe("Choose your niche and your company size first");
    expect(missingItems({ niche: "x1" })).toEqual({ niche: false, size: true });
    expect(isProgressGateMessage(SIZE_FIRST)).toBe(true);
    expect(isProgressGateMessage("Choose an offer first")).toBe(false);
  });
});

describe("previewQueries with a niche", () => {
  it("is '<niche> companies in <country>', one per country, at most 4", () => {
    const q = previewQueries({ industries: ["Logistics", "Retail"], countries: ["GB", "IE"], niche: "cold chain logistics" });
    expect(q.map((x) => x.text)).toEqual(["cold chain logistics companies in United Kingdom", "cold chain logistics companies in Ireland"]);
    expect(previewQueries({ industries: [], countries: ["GB", "IE", "US", "DE", "FR"], niche: "n1" })).toHaveLength(4);
  });
  it("is unchanged without a niche", () => {
    expect(previewQueries({ industries: ["Dental clinics"], countries: ["GB"] }).map((x) => x.text)).toEqual(["Dental clinics companies in United Kingdom"]);
  });
});

describe("mock backend follows the niche rules", () => {
  it("saves a niche as a new version that keeps the rest", async () => {
    seedM4d(db, "m4d-noniche");
    const before = (await api.getIcp()).current!;
    const built = buildNicheSave(before, { kind: "own", text: "cold chain logistics" });
    if (!built.ok) throw new Error(built.error);
    const saved = await api.saveIcp(built.input);
    expect(saved.version).toBe(before.version + 1);
    expect(saved.criteria.niche).toBe("cold chain logistics");
    expect(saved.criteria.industries).toEqual(before.criteria.industries);
    expect((await api.getIcp()).current?.criteria.niche).toBe("cold chain logistics");
  });

  it("offers and the hand-off answer 409 NICHE_FIRST without a niche", async () => {
    seedM4d(db, "m4d-noniche");
    await expect(api.generateOffers({})).rejects.toMatchObject({ status: 409, message: NICHE_FIRST });
    await expect(api.getSelectedOffer()).rejects.toMatchObject({ status: 409, message: NICHE_FIRST });
  });

  it("company search answers 409 NICHE_FIRST without a niche, and records niche queries with one", async () => {
    seedM4b(db, "m4b");
    expect((await api.getSelectedOffer()).criteria.niche).toBe("Logistics");
    await api.startDiscovery();
    const s = await api.getDiscovery();
    expect(s.run?.queries.every((q) => q.text.startsWith("Logistics companies in"))).toBe(true);
    db.icpVersions = db.icpVersions.map((v) => ({ ...v, criteria: { ...v.criteria, niche: undefined } }));
    await expect(api.startDiscovery()).rejects.toMatchObject({ status: 409, message: NICHE_FIRST });
  });
});

describe("isBroadNiche", () => {
  it("warns for a single short or catch-all word", () => {
    for (const n of ["startups", "Startup", "SMEs", "brands", "Logistics", "retail", "Enterprises", "  businesses "]) expect(isBroadNiche(n), n).toBe(true);
  });
  it("does not warn for specific niches, long single words or nothing", () => {
    for (const n of ["dental clinics", "D2C beauty brands", "B2B software companies", "cosmetic dentistry clinics", "manufacturing"]) expect(isBroadNiche(n), n).toBe(false);
    expect(isBroadNiche(undefined)).toBe(false);
    expect(isBroadNiche("")).toBe(false);
  });
});

describe("mock gates answer SIZE_FIRST", () => {
  it("offers, the hand-off and company search say the size is missing", async () => {
    seedM4d(db, "m4d-nosize");
    await expect(api.generateOffers({})).rejects.toMatchObject({ status: 409, message: SIZE_FIRST });
    await expect(api.getSelectedOffer()).rejects.toMatchObject({ status: 409, message: SIZE_FIRST });
    seedM4b(db, "m4b");
    db.icpVersions = db.icpVersions.map((v) => ({ ...v, criteria: { ...v.criteria, employees_min: undefined, employees_max: undefined } }));
    await expect(api.startDiscovery()).rejects.toMatchObject({ status: 409, message: SIZE_FIRST });
  });
});
