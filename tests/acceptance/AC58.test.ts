/**
 * AC58: The discovery gate (CR-007 decision 11; FR-OFR-4). Plan: T-M4d-A58.
 * Before a selection GET /api/offers/selected answers 409 "Choose an offer first" (the gate lead discovery will call); after it, 200.
 * A selection belongs to ONE ICP version: a newer ICP version has no selection until the user selects again, the older offers are shown
 * as stale, and the old selection stays in the history.
 *
 * Live, route level. `requireSelectedOffer(ctx)` (the function M4b calls) is not reachable over HTTP: the route is the same gate; the
 * function itself is the coordinator's check (see tests/acceptance/README.md, M4d assumptions).
 *
 * Test name -> requirement / test ID
 *   "AC58: no ICP and no offers: the gate answers 409"                                       AC58
 *   "AC58: offers exist but none is selected: 409 Choose an offer first"                      AC58
 *   "AC58: after a selection the gate lets discovery proceed"                                 AC58
 *   "AC58: a new ICP version closes the gate until an offer is selected for it"               AC58  decision 9
 *   "AC58: the older offers are shown as stale and the old selection stays in the history"    AC58  decision 9
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expectApiError } from "../support/assertions";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { makeWorkspace, type Workspace } from "../support/m2";
import { currentIcp, freshOffers, generateOffers, getOffers, getSelected, getSelectedRaw, kindOf, offerSetProblems, richInput, saveIcp, selectOfferRaw } from "../support/m4d";
import { createHarness, type Harness } from "../support/supabase";
import type { IcpVersion } from "../../lib/contracts/icp";

const skip = skipReason(true);
announceSkip("AC58", skip);

const CHOOSE_FIRST = /Choose an offer first/;
const selections = (h: Harness, orgId: string) => h.readAdmin<{ offer_id: string; icp_version: number }>("offer_selections", `select=offer_id,icp_version&org_id=eq.${orgId}&order=selected_at.asc`);

describe.skipIf(!!skip)("AC58: the gate before lead discovery", () => {
  let h: Harness;
  let ws: Workspace;
  let v1: IcpVersion;
  let v2: IcpVersion;
  let selectedV1: string;

  beforeAll(() => { h = createHarness(live!, { appBase }); });
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC58: no ICP and no offers: the gate answers 409", async () => {
    ws = await makeWorkspace(h, "ac58");
    const res = await getSelectedRaw(ws.admin);
    expectApiError(res, 409, "CONFLICT");
  });

  it("AC58: offers exist but none is selected: 409 Choose an offer first", async () => {
    v1 = await saveIcp(ws.admin, richInput());
    expectApiError(await getSelectedRaw(ws.admin), 409, "CONFLICT");
    await generateOffers(ws.admin);
    const res = await getSelectedRaw(ws.admin);
    expectApiError(res, 409, "CONFLICT");
    expect(res.text, "the plain message").toMatch(CHOOSE_FIRST);
    expect(res.text, "the gate leaks no offer").not.toMatch(/"headline"|"promise"/);
  }, 240_000);

  it("AC58: after a selection the gate lets discovery proceed", async () => {
    const a = kindOf(await freshOffers(ws.admin), "NO_BRAINER_A");
    const sel = await selectOfferRaw(ws.admin, { offer_id: a.id, confirm: true });
    expect([200, 201], `HTTP ${sel.status}: ${sel.text.slice(0, 200)}`).toContain(sel.status);
    selectedV1 = a.id;
    const ctx = await getSelected(ws.admin);
    expect(ctx.offer.id).toBe(a.id);
    expect(ctx.icp_version).toBe(v1.version);
  });

  it("AC58: a new ICP version closes the gate until an offer is selected for it", async () => {
    // the edit starts from the NEWEST version
    v2 = await saveIcp(ws.admin, richInput({ numbers: true }), await currentIcp(ws.admin));
    expect(v2.version).toBe(v1.version + 1);
    const closed = await getSelectedRaw(ws.admin);
    expectApiError(closed, 409, "CONFLICT");
    expect(closed.text).toMatch(CHOOSE_FIRST);
    const state = await getOffers(ws.admin);
    expect(state.current_icp_version).toBe(v2.version);
    expect(state.icp_version, "the offers shown are still the ones made for the older version").toBe(v1.version);
    expect(state.stale, "stale: made for an earlier ICP version").toBe(true);
    expect(state.offers).toHaveLength(3);
    expect(state.offers.every((o) => o.icp_version === v1.version)).toBe(true);
  });

  it("AC58: the older offers are shown as stale and the old selection stays in the history", async () => {
    const stale = await getOffers(ws.admin);
    expect(stale.stale).toBe(true);
    const made = await generateOffers(ws.admin); // defaults to the current ICP version
    expect(made.icp_version).toBe(v2.version);
    expect(offerSetProblems(made.offers, await currentIcp(ws.admin))).toEqual([]);
    const state = await getOffers(ws.admin);
    expect(state.stale).toBe(false);
    expect(state.icp_version).toBe(v2.version);
    expect(state.selected_offer_id, "a selection is per ICP version: none for the new one").toBeNull();
    expectApiError(await getSelectedRaw(ws.admin), 409, "CONFLICT");
    const b = kindOf(state.offers, "NO_BRAINER_B");
    expect([200, 201]).toContain((await selectOfferRaw(ws.admin, { offer_id: b.id, confirm: true })).status);
    const ctx = await getSelected(ws.admin);
    expect(ctx.icp_version).toBe(v2.version);
    expect(ctx.offer.id).toBe(b.id);
    const rows = await selections(h, ws.org.id);
    expect(rows, "the older selection is kept").toEqual([{ offer_id: selectedV1, icp_version: v1.version }, { offer_id: b.id, icp_version: v2.version }]);
  }, 180_000);
});
