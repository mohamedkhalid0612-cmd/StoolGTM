/**
 * AC57: Select one offer (CR-007 decision 11; FR-OFR-4). Plan: T-M4d-A57.
 * Selecting needs `confirm: true`; exactly one offer is selected per ICP version; selecting another replaces the first; the history is kept
 * (insert-only `offer_selections`); every selection is audited without offer text.
 *
 * Live, route level plus a read of `offer_selections` and the audit log with the secret key.
 *
 * Test name -> requirement / test ID
 *   "AC57: without confirm: true nothing is selected"                              AC57  FR-OFR-4
 *   "AC57: an offer that does not exist cannot be selected"                        AC57
 *   "AC57: selecting an offer marks it as the selected one"                        AC57
 *   "AC57: selecting another offer replaces the first, the history keeps both"     AC57
 *   "AC57: each selection is audited and the audit carries no offer text"          AC57  FR-LOG-5
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expectApiError } from "../support/assertions";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { NO_SUCH_ID, makeWorkspace, type Workspace } from "../support/m2";
import { currentIcp, freshOffers, generateOffers, getOffers, kindOf, richInput, saveIcp, selectOfferRaw } from "../support/m4d";
import { createHarness, type Harness } from "../support/supabase";
import type { IcpVersion } from "../../lib/contracts/icp";
import { SELECT_CONFIRMATION } from "../../lib/contracts/offers";

const skip = skipReason(true);
announceSkip("AC57", skip);

type Sel = { id: string; org_id: string; icp_version: number; offer_id: string; selected_by: string; selected_at: string };
const history = (h: Harness, orgId: string) => h.readAdmin<Sel>("offer_selections", `select=id,org_id,icp_version,offer_id,selected_by,selected_at&org_id=eq.${orgId}&order=selected_at.asc`);

describe.skipIf(!!skip)("AC57: select one offer", () => {
  let h: Harness;
  let ws: Workspace;
  let icp: IcpVersion;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await makeWorkspace(h, "ac57");
    await saveIcp(ws.admin, richInput());
    icp = await currentIcp(ws.admin);
    await generateOffers(ws.admin);
  }, 240_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC57: without confirm: true nothing is selected", async () => {
    expect(SELECT_CONFIRMATION).toMatch(/lead generation and outreach messaging/);
    const a = kindOf(await freshOffers(ws.admin), "NO_BRAINER_A");
    for (const [name, body] of [["no confirm", { offer_id: a.id }], ["confirm false", { offer_id: a.id, confirm: false }], ["confirm as text", { offer_id: a.id, confirm: "true" }], ["no offer", { confirm: true }], ["empty offer", { offer_id: "", confirm: true }]] as const) {
      expectApiError(await selectOfferRaw(ws.admin, body), 400, "VALIDATION_FAILED");
      expect((await getOffers(ws.admin)).selected_offer_id, `${name}: still nothing selected`).toBeNull();
    }
    expect(await history(h, ws.org.id), "no selection row was written").toEqual([]);
  });

  it("AC57: an offer that does not exist cannot be selected", async () => {
    const res = await selectOfferRaw(ws.admin, { offer_id: NO_SUCH_ID, confirm: true });
    expect(res.status, `HTTP ${res.status}: ${res.text.slice(0, 200)}`).toBe(404);
    expect((await getOffers(ws.admin)).selected_offer_id).toBeNull();
    expect(await history(h, ws.org.id)).toEqual([]);
  });

  it("AC57: selecting an offer marks it as the selected one", async () => {
    const a = kindOf(await freshOffers(ws.admin), "NO_BRAINER_A");
    const res = await selectOfferRaw(ws.admin, { offer_id: a.id, confirm: true });
    expect([200, 201], `HTTP ${res.status}: ${res.text.slice(0, 200)}`).toContain(res.status);
    const state = await getOffers(ws.admin);
    expect(state.selected_offer_id).toBe(a.id);
    expect(state.offers, "selecting does not touch the offers").toHaveLength(3);
    const rows = await history(h, ws.org.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ org_id: ws.org.id, offer_id: a.id, icp_version: icp.version, selected_by: ws.admin.user.id });
  });

  it("AC57: selecting another offer replaces the first, the history keeps both", async () => {
    const offers = await freshOffers(ws.admin);
    const a = kindOf(offers, "NO_BRAINER_A");
    const b = kindOf(offers, "NO_BRAINER_B");
    const res = await selectOfferRaw(ws.admin, { offer_id: b.id, confirm: true });
    expect([200, 201], `HTTP ${res.status}: ${res.text.slice(0, 200)}`).toContain(res.status);
    const state = await getOffers(ws.admin);
    expect(state.selected_offer_id, "exactly one selected offer: now B").toBe(b.id);
    expect(state.selected_offer_id).not.toBe(a.id);
    const rows = await history(h, ws.org.id);
    expect(rows.map((r) => r.offer_id), "history is insert-only: A then B").toEqual([a.id, b.id]);
    expect(new Set(rows.map((r) => r.icp_version))).toEqual(new Set([icp.version]));
    // the regular offer can be chosen too: it is an equal, not a lesser option
    const r = kindOf(await freshOffers(ws.admin), "REGULAR");
    expect([200, 201]).toContain((await selectOfferRaw(ws.admin, { offer_id: r.id, confirm: true })).status);
    expect((await getOffers(ws.admin)).selected_offer_id).toBe(r.id);
    expect((await history(h, ws.org.id)).map((x) => x.offer_id)).toEqual([a.id, b.id, r.id]);
  });

  it("AC57: each selection is audited and the audit carries no offer text", async () => {
    const events = await h.auditEvents(ws.org.id, "OFFER_SELECTED");
    expect(events.length, "one OFFER_SELECTED per accepted selection").toBe(3);
    expect(events.every((e) => e.actor === ws.admin.user.id)).toBe(true);
    const offers = await freshOffers(ws.admin);
    const blob = JSON.stringify(events);
    for (const o of offers) {
      expect(blob, `no ${o.kind} name in the audit`).not.toContain(o.name);
      expect(blob, `no ${o.kind} headline in the audit`).not.toContain(o.headline);
    }
    expect((await h.auditEvents(ws.org.id, "OFFERS_GENERATED")).length, "the generation was audited").toBeGreaterThanOrEqual(1);
  });
  it("AC57: two offers can be selected together (owner request 2026-11-30); a third is refused; the pair is one selection", async () => {
    const offers = await freshOffers(ws.admin);
    const a = kindOf(offers, "NO_BRAINER_A");
    const b = kindOf(offers, "NO_BRAINER_B");
    const r = kindOf(offers, "REGULAR");
    const before = (await history(h, ws.org.id)).length;
    expectApiError(await selectOfferRaw(ws.admin, { offer_ids: [a.id, b.id, r.id], confirm: true }), 400, "VALIDATION_FAILED");
    expect((await history(h, ws.org.id)).length, "a refused third writes nothing").toBe(before);
    expect([200, 201]).toContain((await selectOfferRaw(ws.admin, { offer_ids: [r.id, a.id], confirm: true })).status);
    const st = await getOffers(ws.admin);
    expect(st.selected_offer_ids).toEqual([a.id, r.id]); // in the fixed order of the kinds
    expect(st.selected_offer_id).toBe(a.id);
    const rows = (await history(h, ws.org.id)).slice(before);
    expect(rows.map((x) => x.offer_id).sort()).toEqual([a.id, r.id].sort());
    expect(new Set(rows.map((x) => x.selected_at)).size, "both rows carry the same time: they are one selection").toBe(1);
    // one alone replaces the pair, and the same choice again writes nothing
    expect([200, 201]).toContain((await selectOfferRaw(ws.admin, { offer_ids: [b.id], confirm: true })).status);
    expect((await getOffers(ws.admin)).selected_offer_ids).toEqual([b.id]);
  });
});
