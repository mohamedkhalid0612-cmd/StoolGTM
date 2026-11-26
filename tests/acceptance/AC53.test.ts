/**
 * AC53: Exactly three offers from a complete ICP (CR-007 stage 2, FR-OFR-1). Plan: T-M4d-A53.
 * Three offers (A, B, regular) of the three kinds; every `based_on` item exists in the ICP; an incomplete ICP is refused (409);
 * an ICP with no stated problems still gives three offers plus the warning; the daily cost guard refuses the 11th generation.
 *
 * Live, route level. The app must run with AI_PROVIDER=mock (tests/acceptance/README.md, M4d section). The ICPs are saved through
 * POST /api/icp with From you items, so the offers mock sees exactly what the test controls.
 *
 * Test name -> requirement / test ID
 *   "AC53: a complete B2B ICP gives exactly three offers of the three kinds"            AC53  FR-OFR-1
 *   "AC53: every based_on item exists in the ICP and A answers a problem or outcome"    AC53  decision 6
 *   "AC53: GET /api/offers shows the same three offers, current and not stale"          AC53
 *   "AC53: a thin ICP (no stated problems) still gives three offers and the warning"    AC53  decision 6
 *   "AC53: a B2C ICP gives three offers"                                                AC53
 *   "AC53: an incomplete ICP or no ICP is refused (409) and nothing is saved"           AC53  FR-ICP-4
 *   "AC53: an ICP version that does not exist answers 404"                              AC53
 *   "AC53: the eleventh generation in 24 hours is refused (429) and changes nothing"    AC53  decision 13
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expectApiError } from "../support/assertions";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { generateIcp, getIcpState } from "../support/m4c";
import { makeWorkspace, type Workspace } from "../support/m2";
import {
  b2cInput, currentIcp, freshOffers, generateOffers, generateOffersRaw, getOffers, getOffersRaw, offerSetProblems, richInput, saveIcp, snapshot, structureProblems, thinInput,
} from "../support/m4d";
import { M4C_SITES } from "../support/m4c";
import { createHarness, type Harness } from "../support/supabase";
import { OFFER_GENERATIONS_PER_DAY, OFFER_KINDS, type Offer } from "../../lib/contracts/offers";
import type { IcpVersion } from "../../lib/contracts/icp";

const skip = skipReason(true);
announceSkip("AC53", skip);

const NO_PROBLEMS_WARNING = /no stated customer problems/i;

describe.skipIf(!!skip)("AC53: three offers from a complete ICP", () => {
  let h: Harness;
  let rich: Workspace;
  let richIcp: IcpVersion;
  let richOffers: Offer[];

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    rich = await makeWorkspace(h, "ac53r");
    richIcp = await saveIcp(rich.admin, richInput());
    richOffers = (await generateOffers(rich.admin)).offers;
  }, 240_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC53: a complete B2B ICP gives exactly three offers of the three kinds", async () => {
    expect(richOffers).toHaveLength(3);
    expect(richOffers.map((o) => o.kind).sort()).toEqual([...OFFER_KINDS].sort());
    expect(structureProblems(richOffers, richIcp.version)).toEqual([]);
    for (const o of richOffers) {
      expect(o.status, `${o.kind} starts as an AI draft`).toBe("DRAFT");
      expect(o.icp_version).toBe(richIcp.version);
    }
    const res = await generateOffersRaw(rich.admin, { kinds: [] });
    // an empty `kinds` means all three; it counts against the daily limit like any other call and must again give three
    expect([200, 201, 202]).toContain(res.status);
  });

  it("AC53: every based_on item exists in the ICP and A answers a problem or outcome", async () => {
    const offers = await freshOffers(rich.admin);
    expect(offerSetProblems(offers, await currentIcp(rich.admin))).toEqual([]);
    const a = offers.find((o) => o.kind === "NO_BRAINER_A")!;
    expect(a.based_on.length, "A lists what it answers").toBeGreaterThan(0);
    expect(a.based_on.some((b) => b.section === "pain_points" || b.section === "desired_outcomes"), "A is built around a pain point or desired outcome").toBe(true);
    for (const o of offers) expect(o.based_on.length, `${o.kind} lists what it answers`).toBeGreaterThan(0);
  });

  it("AC53: GET /api/offers shows the same three offers, current and not stale", async () => {
    const state = await getOffers(rich.admin);
    expect(state.current_icp_version).toBe(richIcp.version);
    expect(state.icp_version).toBe(richIcp.version);
    expect(state.stale).toBe(false);
    expect(state.selected_offer_id, "nothing is selected by generating").toBeNull();
    expect(state.offers).toHaveLength(3);
    const first = await generateOffers(rich.admin).then((r) => r.offers.map(snapshot).sort());
    expect((await freshOffers(rich.admin)).map(snapshot).sort(), "the page state equals what generate returned").toEqual(first);
    const again = await generateOffers(rich.admin);
    expect(again.warnings.join(" ")).not.toMatch(NO_PROBLEMS_WARNING);
  });

  it("AC53: a thin ICP (no stated problems) still gives three offers and the warning", async () => {
    const ws = await makeWorkspace(h, "ac53t");
    const v = await saveIcp(ws.admin, thinInput());
    expect(v.profile?.pain_points ?? [], "the ICP states no customer problem").toEqual([]);
    expect(v.profile?.desired_outcomes ?? []).toEqual([]);
    const res = await generateOffers(ws.admin);
    expect(res.offers).toHaveLength(3);
    expect(res.warnings.join(" "), "the user is told why the offers are less sharp").toMatch(NO_PROBLEMS_WARNING);
    expect(offerSetProblems(res.offers, v)).toEqual([]);
    for (const o of res.offers) {
      expect(o.based_on.every((b) => b.section !== "pain_points" && b.section !== "desired_outcomes"), `${o.kind} cannot name a problem the ICP does not have`).toBe(true);
    }
  }, 120_000);

  it("AC53: a B2C ICP gives three offers", async () => {
    const ws = await makeWorkspace(h, "ac53c");
    const v = await saveIcp(ws.admin, b2cInput());
    const res = await generateOffers(ws.admin);
    expect(res.offers).toHaveLength(3);
    expect(offerSetProblems(res.offers, v)).toEqual([]);
    expect(res.warnings.join(" ")).not.toMatch(NO_PROBLEMS_WARNING);
  }, 120_000);

  it("AC53: an incomplete ICP or no ICP is refused (409) and nothing is saved", async () => {
    const none = await makeWorkspace(h, "ac53n");
    expectApiError(await generateOffersRaw(none.admin, {}), 409, "CONFLICT");
    expect((await getOffers(none.admin)).offers, "nothing was saved").toEqual([]);
    const ws = await makeWorkspace(h, "ac53d");
    const draft = (await generateIcp(ws.admin, { website_url: M4C_SITES.thin })).icp;
    expect(draft.complete, "the thin site leaves an incomplete draft").toBe(false);
    expect((await getIcpState(ws.admin)).current).toBeNull();
    const res = await generateOffersRaw(ws.admin, { icp_version: draft.version });
    expectApiError(res, 409, "CONFLICT");
    expectApiError(await generateOffersRaw(ws.admin, {}), 409, "CONFLICT");
    const state = await getOffers(ws.admin);
    expect(state.offers).toEqual([]);
    expect(state.current_icp_version, "no complete version exists").toBeNull();
  }, 180_000);

  it("AC53: an ICP version that does not exist answers 404", async () => {
    const res = await generateOffersRaw(rich.admin, { icp_version: 999 });
    expect(res.status, `HTTP ${res.status}: ${res.text.slice(0, 200)}`).toBe(404);
    const bad = await generateOffersRaw(rich.admin, { kinds: ["SUPER_OFFER"] });
    expectApiError(bad, 400, "VALIDATION_FAILED");
  });

  it("AC53: the eleventh generation in 24 hours is refused (429) and changes nothing", async () => {
    const ws = await makeWorkspace(h, "ac53g");
    await saveIcp(ws.admin, richInput());
    for (let i = 0; i < OFFER_GENERATIONS_PER_DAY; i++) await generateOffers(ws.admin);
    const before = (await freshOffers(ws.admin)).map(snapshot).sort();
    const res = await generateOffersRaw(ws.admin, {});
    expectApiError(res, 429, "RATE_LIMITED");
    expect((await freshOffers(ws.admin)).map(snapshot).sort(), "a refused attempt writes nothing").toEqual(before);
    const one = await generateOffersRaw(ws.admin, { kinds: ["REGULAR"] });
    expectApiError(one, 429, "RATE_LIMITED");
    expect((await getOffersRaw(ws.admin)).status, "reading is still allowed").toBe(200);
  }, 240_000);
});
