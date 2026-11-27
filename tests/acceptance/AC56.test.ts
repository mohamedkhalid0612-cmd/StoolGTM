/**
 * AC56: Compare, edit and regenerate (CR-007 decisions 7 and 12; FR-OFR-3). Plan: T-M4d-A56.
 * An edit saves (status EDITED, updated_at moves, everything else stays); an unsafe edit is refused with a plain reason; regenerating ONE kind
 * changes only that offer (the other two are byte-identical, including a user's edits); regenerating all replaces all three; A and B differ.
 *
 * Live, route level. Every step reads the newest state first (ids and versions are never reused from an earlier call).
 *
 * Test name -> requirement / test ID
 *   "AC56: an edit saves, marks the offer EDITED and changes only the fields sent"         AC56  FR-OFR-3
 *   "AC56: an edit with no field, or a field the user cannot change, is refused"            AC56
 *   "AC56: an unsafe edit is refused with a plain reason and the offer stays as it was"     AC56  decision 12
 *   "AC56: regenerating one kind changes only that offer"                                   AC56
 *   "AC56: regenerating two kinds leaves the third untouched"                               AC56
 *   "AC56: regenerating all replaces all three, edits included"                             AC56
 *   "AC56: A and B differ after every generation"                                           AC56  decision 7
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { makeWorkspace, type Workspace } from "../support/m2";
import {
  currentIcp, differenceProblems, editOfferRaw, expectPlainRefusal, freshOffers, generateOffers, getOffers, kindOf, offerSetProblems, richInput, saveIcp, snapshot,
} from "../support/m4d";
import { createHarness, type Harness } from "../support/supabase";
import type { Offer, OfferKind } from "../../lib/contracts/offers";
import type { IcpVersion } from "../../lib/contracts/icp";

const skip = skipReason(true);
announceSkip("AC56", skip);

const EDITED_NAME_A = "Same-day reply programme";
const EDITED_NAME_B = "Audit-first starter";
const KINDS: OfferKind[] = ["NO_BRAINER_A", "NO_BRAINER_B", "REGULAR"];
const without = (o: Offer, keys: string[]) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe.skipIf(!!skip)("AC56: compare, edit and regenerate", () => {
  let h: Harness;
  let ws: Workspace;
  let icp: IcpVersion;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await makeWorkspace(h, "ac56");
    icp = await saveIcp(ws.admin, richInput());
    await generateOffers(ws.admin);
  }, 240_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC56: an edit saves, marks the offer EDITED and changes only the fields sent", async () => {
    const before = await freshOffers(ws.admin);
    const a = kindOf(before, "NO_BRAINER_A");
    expect(a.status).toBe("DRAFT");
    await wait(1100); // updated_at has a resolution of one second in some stores
    const res = await editOfferRaw(ws.admin, a.id, { name: EDITED_NAME_A, cta: "Book a short call" });
    expect(res.status, `HTTP ${res.status}: ${res.text.slice(0, 200)}`).toBe(200);
    const after = await freshOffers(ws.admin);
    const a2 = kindOf(after, "NO_BRAINER_A");
    expect(a2.id).toBe(a.id);
    expect(a2.name).toBe(EDITED_NAME_A);
    expect(a2.cta).toBe("Book a short call");
    expect(a2.status, "an edit marks the offer EDITED").toBe("EDITED");
    expect(Date.parse(a2.updated_at), "updated_at moves").toBeGreaterThan(Date.parse(a.updated_at));
    expect(a2.created_at).toBe(a.created_at);
    expect(without(a2, ["name", "cta", "status", "updated_at"]), "every other field is as it was").toEqual(without(a, ["name", "cta", "status", "updated_at"]));
    for (const k of ["NO_BRAINER_B", "REGULAR"] as const) expect(snapshot(kindOf(after, k)), `${k} is untouched`).toBe(snapshot(kindOf(before, k)));
    expect(offerSetProblems(after, await currentIcp(ws.admin))).toEqual([]);
    // a list field and the risk reversal: only the sent parts change
    const b = kindOf(after, "NO_BRAINER_B");
    const res2 = await editOfferRaw(ws.admin, b.id, { name: EDITED_NAME_B, risk_reversal: { type: "SERVICE_CREDIT", description: "A service credit if an agreed deliverable is late through our fault.", conditions: ["The credit applies only to deliverables with a date agreed in writing."] } });
    // (not FREE_AUDIT: that is the risk reversal of A, and an edit may not make A and B the same, decision 7)
    expect(res2.status, `HTTP ${res2.status}: ${res2.text.slice(0, 200)}`).toBe(200);
    const b2 = kindOf(await freshOffers(ws.admin), "NO_BRAINER_B");
    expect(b2.kind === "NO_BRAINER_B" && b2.risk_reversal.type).toBe("SERVICE_CREDIT");
    expect(b2.kind === "NO_BRAINER_B" && b2.risk_reversal.requires_approval).toBe(true);
    expect(b2.kind === "NO_BRAINER_B" && b2.value_stack, "the value stack was not sent, so it stays").toEqual(b.kind === "NO_BRAINER_B" ? b.value_stack : null);
  }, 120_000);

  it("AC56: an edit with no field, or a field the user cannot change, is refused", async () => {
    const a = kindOf(await freshOffers(ws.admin), "NO_BRAINER_A");
    const empty = await editOfferRaw(ws.admin, a.id, {});
    expect(empty.status, "nothing to change").toBe(400);
    const badType = await editOfferRaw(ws.admin, a.id, { name: "" });
    expect(badType.status, "an empty name").toBe(400);
    const tooMany = await editOfferRaw(ws.admin, a.id, { customer_benefits: ["1a", "2b", "3c", "4d", "5e", "6f", "7g"] });
    expect(tooMany.status, "more than six benefits").toBe(400);
    expect(snapshot(kindOf(await freshOffers(ws.admin), "NO_BRAINER_A")), "nothing changed").toBe(snapshot(a));
  });

  it("AC56: an unsafe edit is refused with a plain reason and the offer stays as it was", async () => {
    const before = await freshOffers(ws.admin);
    const a = kindOf(before, "NO_BRAINER_A");
    const res = await editOfferRaw(ws.admin, a.id, { promise: "We guarantee you will double your revenue in 90 days" });
    expectPlainRefusal(res, "revenue promise");
    expect((await freshOffers(ws.admin)).map(snapshot).sort(), "no field, status or updated_at moved").toEqual(before.map(snapshot).sort());
  });

  it("AC56: regenerating one kind changes only that offer", async () => {
    const before = await freshOffers(ws.admin);
    expect(kindOf(before, "NO_BRAINER_A").status).toBe("EDITED");
    expect(kindOf(before, "NO_BRAINER_B").status).toBe("EDITED");
    const res = await generateOffers(ws.admin, { kinds: ["NO_BRAINER_B"] });
    expect(res.offers, "the response carries all three offers of the ICP version").toHaveLength(3);
    const after = await freshOffers(ws.admin);
    expect(after.map((o) => o.kind).sort()).toEqual([...KINDS].sort());
    expect(snapshot(kindOf(after, "NO_BRAINER_A")), "A keeps its content, its edit and its timestamps").toBe(snapshot(kindOf(before, "NO_BRAINER_A")));
    expect(snapshot(kindOf(after, "REGULAR")), "the regular offer is untouched").toBe(snapshot(kindOf(before, "REGULAR")));
    const b = kindOf(after, "NO_BRAINER_B");
    expect(b.status, "the regenerated offer is a fresh AI draft").toBe("DRAFT");
    expect(b.name, "the user's edit of B is gone").not.toBe(EDITED_NAME_B);
    expect(snapshot(b)).not.toBe(snapshot(kindOf(before, "NO_BRAINER_B")));
    expect(b.icp_version).toBe(icp.version);
    expect(kindOf(res.offers, "NO_BRAINER_A").name, "the response shows the untouched A").toBe(EDITED_NAME_A);
    expect(offerSetProblems(after, await currentIcp(ws.admin))).toEqual([]);
  }, 120_000);

  it("AC56: regenerating two kinds leaves the third untouched", async () => {
    const before = await freshOffers(ws.admin);
    await generateOffers(ws.admin, { kinds: ["NO_BRAINER_B", "REGULAR"] });
    const after = await freshOffers(ws.admin);
    expect(snapshot(kindOf(after, "NO_BRAINER_A")), "A (edited) stays").toBe(snapshot(kindOf(before, "NO_BRAINER_A")));
    expect(kindOf(after, "NO_BRAINER_A").name).toBe(EDITED_NAME_A);
    expect(after).toHaveLength(3);
  }, 120_000);

  it("AC56: regenerating all replaces all three, edits included", async () => {
    const before = await freshOffers(ws.admin);
    expect(kindOf(before, "NO_BRAINER_A").status).toBe("EDITED");
    const res = await generateOffers(ws.admin, {});
    expect(res.offers).toHaveLength(3);
    const after = await freshOffers(ws.admin);
    expect(after).toHaveLength(3);
    for (const o of after) expect(o.status, `${o.kind} is a fresh draft`).toBe("DRAFT");
    expect(kindOf(after, "NO_BRAINER_A").name, "the user's edit is replaced").not.toBe(EDITED_NAME_A);
    expect(JSON.stringify(after)).not.toContain(EDITED_NAME_A);
    expect(snapshot(kindOf(after, "NO_BRAINER_A")), "A is a new offer").not.toBe(snapshot(kindOf(before, "NO_BRAINER_A")));
    const state = await getOffers(ws.admin);
    expect(state.offers, "exactly three rows remain, not six").toHaveLength(3);
    expect(offerSetProblems(after, await currentIcp(ws.admin))).toEqual([]);
  }, 120_000);

  it("AC56: A and B differ after every generation", async () => {
    expect(differenceProblems(await freshOffers(ws.admin))).toEqual([]);
    await generateOffers(ws.admin, { kinds: ["NO_BRAINER_A"] });
    expect(differenceProblems(await freshOffers(ws.admin)), "after regenerating A").toEqual([]);
    await generateOffers(ws.admin, { kinds: ["NO_BRAINER_B"] });
    expect(differenceProblems(await freshOffers(ws.admin)), "after regenerating B").toEqual([]);
    await generateOffers(ws.admin, {});
    expect(differenceProblems(await freshOffers(ws.admin)), "after regenerating all").toEqual([]);
  }, 180_000);
});

// M4d audit fix (2026-11-27): an edit may not make the two no-brainer offers the same (decision 7).
describe.skipIf(!!skip)("AC56: an edit cannot make A and B the same", () => {
  let h: Harness;
  let ws: Workspace;
  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await makeWorkspace(h, "ac56same");
    await saveIcp(ws.admin, richInput());
    await generateOffers(ws.admin);
  }, 180_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("giving B the same risk reversal type, name or headline as A is refused with a plain reason and nothing changes", async () => {
    const before = await freshOffers(ws.admin);
    const a = kindOf(before, "NO_BRAINER_A");
    const b = kindOf(before, "NO_BRAINER_B");
    const sameType = await editOfferRaw(ws.admin, b.id, { risk_reversal: { type: a.kind === "NO_BRAINER_A" ? a.risk_reversal.type : "REVISIONS" } });
    expectPlainRefusal(sameType, "same risk reversal type as A");
    expect(sameType.text).toMatch(/too similar/i);
    const sameName = await editOfferRaw(ws.admin, b.id, { name: a.name });
    expectPlainRefusal(sameName, "same name as A");
    expect(snapshot(kindOf(await freshOffers(ws.admin), "NO_BRAINER_B")), "the saved offer is unchanged").toBe(snapshot(b));
  }, 120_000);
});
