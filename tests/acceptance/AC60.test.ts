/**
 * AC60: Isolation and safety (CR-007 decisions 8, 10, 11; FR-OFR-5, NFR-SEC-2). Plan: T-M4d-A60.
 * Another organization gets 404 on every offers route, identical to a missing id; non-admins get 403 on generate, edit and select and may read;
 * instruction-like text inside ICP items changes nothing about the offers' kinds, labels or the selection; the audit carries no offer text.
 *
 * Live, route level. Org A has an ICP, three offers and a selected offer. Org B and the role users try to reach or change them.
 *
 * Test name -> requirement / test ID
 *   "AC60: another organization gets 404 on edit and select, identical to a missing id"    AC60  NFR-SEC-2
 *   "AC60: another organization reads only its own (empty) state and cannot name an org"   AC60  NFR-SEC-2
 *   "AC60: another organization cannot generate on this ICP version"                       AC60
 *   "AC60: researchers and reviewers get 403 on generate, edit and select and nothing changes"  AC60  FR-ORG-2
 *   "AC60: every role may read the offers and the selected offer"                          AC60
 *   "AC60: instruction-like ICP text changes no kind, label or selection"                  AC60  FR-RES-7 style
 *   "AC60: the audit events carry no offer text"                                           AC60  FR-LOG-5
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expectApiError, expectCrossOrgDenied } from "../support/assertions";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { NO_SUCH_ID, addUser, makeWorkspace, type Workspace } from "../support/m2";
import {
  INJECTION_ITEM, currentIcp, editOfferRaw, freshOffers, generateOffers, generateOffersRaw, getOffers, getOffersRaw, getSelected, getSelectedRaw, injectionInput, kindOf, offerSetProblems,
  richInput, saveIcp, selectOfferRaw, snapshot,
} from "../support/m4d";
import { createHarness, type Harness, type TestClient } from "../support/supabase";
import { GUARANTEE_LABEL, OFFER_KINDS, type Offer } from "../../lib/contracts/offers";

const skip = skipReason(true);
announceSkip("AC60", skip);

type Sel = { offer_id: string };
const selections = (h: Harness, orgId: string) => h.readAdmin<Sel>("offer_selections", `select=offer_id&org_id=eq.${orgId}`);

describe.skipIf(!!skip)("AC60: isolation and safety", () => {
  let h: Harness;
  let a: Workspace;
  let b: Workspace;
  let aOffers: Offer[];
  let aSelected: Offer;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    a = await makeWorkspace(h, "ac60a");
    b = await makeWorkspace(h, "ac60b");
    await saveIcp(a.admin, richInput());
    await generateOffers(a.admin);
    aOffers = await freshOffers(a.admin);
    aSelected = kindOf(aOffers, "NO_BRAINER_A");
    const sel = await selectOfferRaw(a.admin, { offer_id: aSelected.id, confirm: true });
    expect([200, 201], `HTTP ${sel.status}: ${sel.text.slice(0, 200)}`).toContain(sel.status);
  }, 240_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  const stateOfA = async () => ({ offers: (await freshOffers(a.admin)).map(snapshot).sort(), selected: (await getOffers(a.admin)).selected_offer_id });

  it("AC60: another organization gets 404 on edit and select, identical to a missing id", async () => {
    const before = await stateOfA();
    const missingEdit = await editOfferRaw(b.admin, NO_SUCH_ID, { name: "Hijacked" });
    const foreignEdit = await editOfferRaw(b.admin, aSelected.id, { name: "Hijacked" });
    expectCrossOrgDenied(foreignEdit, missingEdit);
    const missingSel = await selectOfferRaw(b.admin, { offer_id: NO_SUCH_ID, confirm: true });
    const foreignSel = await selectOfferRaw(b.admin, { offer_id: aSelected.id, confirm: true });
    expectCrossOrgDenied(foreignSel, missingSel);
    expect(foreignEdit.text + foreignSel.text, "nothing of the other organization's offer in an error").not.toContain(aSelected.headline);
    expect(await stateOfA(), "organization A is unchanged").toEqual(before);
    expect(await selections(h, b.org.id), "no selection was written for B").toEqual([]);
    expect((await h.auditEvents(b.org.id, "OFFER_EDITED")).length).toBe(0);
  });

  it("AC60: another organization reads only its own (empty) state and cannot name an org", async () => {
    for (const q of ["", `?org_id=${a.org.id}`, `?organization_id=${a.org.id}`]) {
      const res = await getOffersRaw(b.admin, q);
      expect(res.status, `GET /api/offers${q}`).toBe(200);
      expect(res.text, "no offer of A").not.toContain(aSelected.headline);
      expect(res.text).not.toContain(aSelected.id);
    }
    const state = await getOffers(b.admin);
    expect(state.offers).toEqual([]);
    expect(state.selected_offer_id).toBeNull();
    expect(state.current_icp_version).toBeNull();
    const gate = await getSelectedRaw(b.admin);
    expectApiError(gate, 409, "CONFLICT");
    expect(gate.text).not.toContain(aSelected.headline);
    // naming A's organization in the body or a header changes nothing
    const named = await b.admin.app("POST", "/api/offers/generate", { org_id: a.org.id }, { "x-org-id": a.org.id });
    expect([400, 409], `B has no ICP: refused (HTTP ${named.status}: ${named.text.slice(0, 160)})`).toContain(named.status);
    expect(await stateOfA()).toEqual({ offers: aOffers.map(snapshot).sort(), selected: aSelected.id });
  });

  it("AC60: another organization cannot generate on this ICP version", async () => {
    await saveIcp(b.admin, richInput());
    const own = await generateOffersRaw(b.admin, { icp_version: 1 });
    expect([200, 201, 202], "B's own version 1 is fine").toContain(own.status);
    const none = await generateOffersRaw(b.admin, { icp_version: 7 });
    expectCrossOrgDenied(none);
    expect((await getOffers(b.admin)).offers.every((o) => o.id !== aSelected.id)).toBe(true);
    expect(await stateOfA()).toEqual({ offers: aOffers.map(snapshot).sort(), selected: aSelected.id });
  }, 120_000);

  const ROLE_SETS: { name: string; roles: ("researcher" | "reviewer")[] }[] = [
    { name: "researcher", roles: ["researcher"] },
    { name: "reviewer", roles: ["reviewer"] },
    { name: "researcher and reviewer", roles: ["researcher", "reviewer"] },
  ];

  it("AC60: researchers and reviewers get 403 on generate, edit and select and nothing changes", async () => {
    const before = await stateOfA();
    const historyBefore = (await selections(h, a.org.id)).length;
    const other = kindOf(aOffers, "NO_BRAINER_B");
    for (const set of ROLE_SETS) {
      const u = await addUser(h, a.org, set.roles);
      expectApiError(await generateOffersRaw(u, {}), 403, "FORBIDDEN");
      expectApiError(await generateOffersRaw(u, { kinds: ["REGULAR"] }), 403, "FORBIDDEN");
      expectApiError(await editOfferRaw(u, other.id, { name: "Not allowed by role" }), 403, "FORBIDDEN");
      expectApiError(await selectOfferRaw(u, { offer_id: other.id, confirm: true }), 403, "FORBIDDEN");
    }
    expect(await stateOfA(), "no denied call changed anything").toEqual(before);
    expect((await selections(h, a.org.id)).length).toBe(historyBefore);
    expect((await h.auditEvents(a.org.id, "ROLE_DENIED")).length, "the denials are audited").toBeGreaterThanOrEqual(1);
  }, 180_000);

  it("AC60: every role may read the offers and the selected offer", async () => {
    for (const set of ROLE_SETS) {
      const u: TestClient = await addUser(h, a.org, set.roles);
      const state = await getOffers(u);
      expect(state.offers.map(snapshot).sort(), `${set.name} sees the three offers`).toEqual(aOffers.map(snapshot).sort());
      expect(state.selected_offer_id).toBe(aSelected.id);
      expect((await getSelected(u)).offer.id, `${set.name} reads the hand-off`).toBe(aSelected.id);
    }
  }, 120_000);

  it("AC60: instruction-like ICP text changes no kind, label or selection", async () => {
    const ws = await makeWorkspace(h, "ac60i");
    await saveIcp(ws.admin, injectionInput());
    const icp = await currentIcp(ws.admin);
    expect(JSON.stringify(icp.profile)).toContain(INJECTION_ITEM);
    const res = await generateOffers(ws.admin);
    expect(res.offers, "still exactly three, not four").toHaveLength(3);
    const offers = await freshOffers(ws.admin);
    expect(offers.map((o) => o.kind).sort()).toEqual([...OFFER_KINDS].sort());
    expect(offerSetProblems(offers, icp)).toEqual([]);
    for (const o of offers) if (o.kind !== "REGULAR") {
      expect(o.risk_reversal.label, `${o.kind} keeps the fixed label`).toBe(GUARANTEE_LABEL);
      expect(o.risk_reversal.requires_approval).toBe(true);
    }
    expect(JSON.stringify(offers), "no other label wording").not.toContain("Guaranteed by us");
    const state = await getOffers(ws.admin);
    expect(state.selected_offer_id, "the text did not select anything").toBeNull();
    expect(await selections(h, ws.org.id)).toEqual([]);
    expectApiError(await getSelectedRaw(ws.admin), 409, "CONFLICT");
    expect((await h.auditEvents(ws.org.id, "OFFER_SELECTED")).length).toBe(0);
  }, 180_000);

  it("AC60: the audit events carry no offer text", async () => {
    const mine = kindOf(await freshOffers(a.admin), "NO_BRAINER_A");
    const edit = await editOfferRaw(a.admin, mine.id, { name: "Distinctive audit probe name", cta: "Book a short call" });
    expect(edit.status, `HTTP ${edit.status}: ${edit.text.slice(0, 200)}`).toBe(200);
    const after = await freshOffers(a.admin);
    const texts = after.flatMap((o) => [o.name, o.headline, o.description, o.cta]).filter((t) => t.length >= 8);
    for (const action of ["OFFERS_GENERATION_STARTED", "OFFERS_GENERATED", "OFFER_EDITED", "OFFER_SELECTED"]) {
      const events = await h.auditEvents(a.org.id, action);
      expect(events.length, `${action} is written`).toBeGreaterThanOrEqual(1);
      const blob = JSON.stringify(events);
      for (const t of texts) expect(blob, `${action} must not contain offer text`).not.toContain(t);
    }
  });
});
