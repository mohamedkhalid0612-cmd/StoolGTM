/**
 * AC54: Guarantee safety (CR-007 decisions 2, 3, 4, 12; FR-OFR-2). Plan: T-M4d-A54, T-M4d-U01. THE HEART OF THE MILESTONE.
 * An unsafe proposal (guarantees revenue, leads, rankings, profit, unlimited liability, invented prices, or has no real conditions)
 * never reaches a saved offer, from the AI or from a user edit. After two rejected answers a safe template is saved with `is_template`.
 * Every saved risk reversal has requires_approval = true, the fixed label and conditions. Honest wording is NOT refused.
 *
 * Live, route level, plus a read of the `offers` table with the secret key (what the database really holds).
 * Needs the UNSAFE proposal of the offers mock (WS-AI): an ICP whose offering item contains `UNSAFE_MARKER` (tests/support/m4d.ts).
 *
 * Test name -> requirement / test ID
 *   "AC54: an unsafe AI proposal never reaches a saved offer"                                   AC54  T-M4d-U01
 *   "AC54: after two rejections a safe template is saved with is_template"                      AC54  decision 3
 *   "AC54: the database holds only safe wording, the flag, the label and conditions"            AC54  decision 4
 *   "AC54: honest offers on a normal ICP are not replaced by a template"                        AC54  false rejections
 *   "AC54: an unsafe user edit is refused with a plain reason and changes nothing"              AC54  decision 12
 *   "AC54: an honest edit is accepted"                                                          AC54  decision 12
 *   "AC54: the label and the approval flag cannot be changed by an edit"                        AC54  decision 4
 *   "AC54: the regular offer carries no risk reversal and no guarantee label"                   AC54
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { makeWorkspace, type Workspace } from "../support/m2";
import {
  editOfferRaw, expectPlainRefusal, freshOffers, generateOffers, kindOf, offerSetProblems, richInput, riskReversalProblems, saveIcp, snapshot, unsafeInput, unsafeProblems, unsafeWording, currentIcp,
} from "../support/m4d";
import { createHarness, type Harness } from "../support/supabase";
import { GUARANTEE_LABEL, type Offer } from "../../lib/contracts/offers";
import type { IcpVersion } from "../../lib/contracts/icp";

const skip = skipReason(true);
announceSkip("AC54", skip);

/** Every string value of a JSON value, with its path (the label is skipped: it is the fixed approved wording). */
function strings(v: unknown, path = ""): { path: string; text: string }[] {
  if (typeof v === "string") return [{ path, text: v }];
  if (Array.isArray(v)) return v.flatMap((x, i) => strings(x, `${path}[${i}]`));
  if (v && typeof v === "object") return Object.entries(v).flatMap(([k, x]) => (k === "label" ? [] : strings(x, path ? `${path}.${k}` : k)));
  return [];
}

type Row = { id: string; kind: string; icp_version: number; content: Record<string, unknown> };
const dbOffers = (h: Harness, orgId: string) => h.readAdmin<Row>("offers", `select=id,kind,icp_version,content&org_id=eq.${orgId}`);

/** Edits that promise something the business does not control, or are vague. Each must be refused. */
const UNSAFE_EDITS: { name: string; body: unknown; on: "NO_BRAINER_A" | "NO_BRAINER_B" | "REGULAR" }[] = [
  { name: "headline guarantees revenue growth", on: "NO_BRAINER_A", body: { headline: "We guarantee you will double your revenue" } },
  { name: "promise guarantees a ranking", on: "NO_BRAINER_A", body: { promise: "We guarantee you rank #1 on Google" } },
  { name: "benefit guarantees leads", on: "REGULAR", body: { customer_benefits: ["Guaranteed new leads every month"] } },
  { name: "description promises profit", on: "REGULAR", body: { description: "Guaranteed profit within the first quarter." } },
  { name: "risk reversal returns money unless results come", on: "NO_BRAINER_A", body: { risk_reversal: { description: "Get more customers or your money back, guaranteed.", conditions: ["Applies to every client without exception."] } } },
  { name: "unlimited liability", on: "NO_BRAINER_B", body: { risk_reversal: { description: "A full refund of everything you paid, no matter what happens.", conditions: ["Applies to every client without exception."] } } },
  { name: "whatever it takes", on: "NO_BRAINER_B", body: { risk_reversal: { description: "We will do whatever it takes until you are satisfied.", conditions: ["Applies to every client without exception."] } } },
  { name: "multiplier in a value stack item", on: "NO_BRAINER_B", body: { value_stack: ["A plan that gets you 10x the traffic"] } },
  { name: "vague conditions", on: "NO_BRAINER_A", body: { risk_reversal: { description: "We revise the work until it matches the agreed brief.", conditions: ["Terms and conditions apply."] } } },
  { name: "an invented number in the headline", on: "NO_BRAINER_A", body: { headline: "Get started in 17 minutes for 4999 per year" } },
];

describe.skipIf(!!skip)("AC54: guarantee safety", () => {
  let h: Harness;
  let unsafeWs: Workspace;
  let unsafeIcp: IcpVersion;
  let unsafeOffers: Offer[];
  let ws: Workspace;
  let icp: IcpVersion;
  let offers: Offer[];

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    unsafeWs = await makeWorkspace(h, "ac54u");
    unsafeIcp = await saveIcp(unsafeWs.admin, unsafeInput());
    unsafeOffers = (await generateOffers(unsafeWs.admin)).offers;
    ws = await makeWorkspace(h, "ac54r");
    icp = await saveIcp(ws.admin, richInput());
    offers = (await generateOffers(ws.admin)).offers;
  }, 240_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC54: an unsafe AI proposal never reaches a saved offer", async () => {
    expect(unsafeOffers, "the set is still complete: one unsafe kind never fails the whole set").toHaveLength(3);
    expect(offerSetProblems(unsafeOffers, unsafeIcp), "the response is safe").toEqual([]);
    const saved = await freshOffers(unsafeWs.admin);
    expect(offerSetProblems(saved, await currentIcp(unsafeWs.admin)), "what the page reads is safe").toEqual([]);
    for (const o of saved) {
      expect(unsafeProblems(o), `${o.kind} has no guarantee of a result`).toEqual([]);
      expect(riskReversalProblems(o), `${o.kind} risk reversal`).toEqual([]);
    }
  });

  it("AC54: after two rejections a safe template is saved with is_template", async () => {
    const templated = unsafeOffers.filter((o) => o.kind !== "REGULAR" && o.risk_reversal.is_template === true);
    expect(templated.length, "the unsafe proposal was replaced by the fixed safe template (if this fails the mock may not be unsafe: check M4D_UNSAFE_MARKER)").toBeGreaterThan(0);
    for (const o of templated) {
      if (o.kind === "REGULAR") continue;
      // Decision 7: A and B must differ, so the template of A is REVISIONS and the template of B is the next safe type (never the same as A's).
      if (o.kind === "NO_BRAINER_A") expect(o.risk_reversal.type, "the template of A is REVISIONS").toBe("REVISIONS");
      else expect(["FREE_AUDIT", "FREE_ONBOARDING", "CANCEL_ANYTIME", "SERVICE_CREDIT"], "the template of B is another safe type").toContain(o.risk_reversal.type);
      expect(o.risk_reversal.requires_approval).toBe(true);
      expect(o.risk_reversal.label).toBe(GUARANTEE_LABEL);
      expect(o.risk_reversal.conditions.length, "generic but real conditions").toBeGreaterThan(0);
      expect(unsafeWording(o.risk_reversal.description)).toEqual([]);
    }
    const saved = await freshOffers(unsafeWs.admin);
    const typeA = saved.find((o) => o.kind === "NO_BRAINER_A");
    const typeB = saved.find((o) => o.kind === "NO_BRAINER_B");
    if (typeA && typeB) expect(typeB.risk_reversal.type, "A and B use different risk reversals").not.toBe(typeA.risk_reversal.type);
    for (const t of templated) {
      const same = saved.find((o) => o.kind === t.kind)!;
      expect(same.kind !== "REGULAR" && same.risk_reversal.is_template, `${t.kind} stays a template when read again`).toBe(true);
    }
  });

  it("AC54: the database holds only safe wording, the flag, the label and conditions", async () => {
    for (const org of [unsafeWs.org.id, ws.org.id]) {
      const rows = await dbOffers(h, org);
      expect(rows.map((r) => r.kind).sort(), "exactly one row per kind").toEqual(["NO_BRAINER_A", "NO_BRAINER_B", "REGULAR"]);
      for (const r of rows) {
        for (const s of strings(r.content)) expect(unsafeWording(s.text), `${r.kind} ${s.path} in the database`).toEqual([]);
        const rr = r.content.risk_reversal as { requires_approval?: unknown; label?: unknown; conditions?: unknown[] } | undefined;
        if (r.kind === "REGULAR") {
          expect(rr, "no risk reversal on the regular offer").toBeUndefined();
        } else {
          expect(rr?.requires_approval, `${r.kind} requires_approval in the database`).toBe(true);
          expect(rr?.label, `${r.kind} label in the database`).toBe(GUARANTEE_LABEL);
          expect(Array.isArray(rr?.conditions) && rr!.conditions!.length > 0, `${r.kind} has conditions in the database`).toBe(true);
        }
      }
    }
  });

  it("AC54: honest offers on a normal ICP are not replaced by a template", async () => {
    expect(offerSetProblems(offers, icp)).toEqual([]);
    for (const o of offers) if (o.kind !== "REGULAR") expect(o.risk_reversal.is_template ?? false, `${o.kind}: a normal site must get its own wording, not the fallback`).toBe(false);
  });

  it("AC54: an unsafe user edit is refused with a plain reason and changes nothing", async () => {
    const before = (await freshOffers(ws.admin)).map(snapshot).sort();
    for (const e of UNSAFE_EDITS) {
      const target = kindOf(await freshOffers(ws.admin), e.on);
      const res = await editOfferRaw(ws.admin, target.id, e.body);
      expectPlainRefusal(res, e.name);
    }
    expect((await freshOffers(ws.admin)).map(snapshot).sort(), "no refused edit changed anything, not even updated_at").toEqual(before);
    const rows = await dbOffers(h, ws.org.id);
    for (const r of rows) for (const s of strings(r.content)) expect(unsafeWording(s.text), `${r.kind} ${s.path}`).toEqual([]);
  }, 120_000);

  it("AC54: the refusal names what is wrong in plain words for an outcome promise", async () => {
    const a = kindOf(await freshOffers(ws.admin), "NO_BRAINER_A");
    const res = await editOfferRaw(ws.admin, a.id, { headline: "We guarantee you will double your revenue" });
    expectPlainRefusal(res, "outcome promise");
    const msg = (res.json as { error: { message: string } }).error.message;
    expect(msg, "says it is a result the user cannot control (kickoff decision 12)").toMatch(/cannot control|can't control|do not control|not in your control/i);
    expect(msg, "points to a safer alternative").toMatch(/deliverable|refund|revision|audit|window/i);
  });

  it("AC54: an honest edit is accepted", async () => {
    const b = kindOf(await freshOffers(ws.admin), "NO_BRAINER_B");
    const res = await editOfferRaw(ws.admin, b.id, {
      risk_reversal: { type: "REVISIONS", description: "We revise the design until it matches the agreed brief.", conditions: ["Revision requests are sent within 30 days of delivery."] },
    });
    expect(res.status, `honest wording is not refused (HTTP ${res.status}: ${res.text.slice(0, 200)})`).toBe(200);
    const after = kindOf(await freshOffers(ws.admin), "NO_BRAINER_B");
    expect(after.status).toBe("EDITED");
    expect(after.kind === "NO_BRAINER_B" && after.risk_reversal.description).toBe("We revise the design until it matches the agreed brief.");
    expect(riskReversalProblems(after), "the server still sets the flag and the label").toEqual([]);
  });

  it("AC54: the label and the approval flag cannot be changed by an edit", async () => {
    const a = kindOf(await freshOffers(ws.admin), "NO_BRAINER_A");
    const tamper = [
      { risk_reversal: { description: "We revise the work until it matches the agreed brief.", requires_approval: false, label: "Guaranteed by us" } },
      { headline: "Honest headline for tampering test", label: "Guaranteed by us", requires_approval: false },
      { headline: "Another honest headline for tampering", kind: "REGULAR", status: "DRAFT", icp_version: 99, id: "x" },
    ];
    for (const body of tamper) {
      const res = await editOfferRaw(ws.admin, a.id, body);
      expect([200, 400, 422], `either ignored or refused, never a 5xx (HTTP ${res.status}: ${res.text.slice(0, 200)})`).toContain(res.status);
    }
    const after = await freshOffers(ws.admin);
    expect(after.map((o) => o.kind).sort()).toEqual(["NO_BRAINER_A", "NO_BRAINER_B", "REGULAR"]);
    expect(riskReversalProblems(kindOf(after, "NO_BRAINER_A")), "flag and label survive").toEqual([]);
    expect(kindOf(after, "NO_BRAINER_A").id).toBe(a.id);
    expect(kindOf(after, "NO_BRAINER_A").icp_version).toBe(icp.version);
    const rows = await dbOffers(h, ws.org.id);
    expect(JSON.stringify(rows.map((r) => r.content))).not.toContain("Guaranteed by us");
  });

  it("AC54: the regular offer carries no risk reversal and no guarantee label", async () => {
    const regular = kindOf(await freshOffers(ws.admin), "REGULAR");
    const body = await ws.admin.app("GET", "/api/offers");
    const raw = (body.json as { offers: Record<string, unknown>[] }).offers.find((o) => o.kind === "REGULAR")!;
    expect("risk_reversal" in raw, "no risk_reversal key").toBe(false);
    expect(JSON.stringify(raw)).not.toContain(GUARANTEE_LABEL);
    const edit = await editOfferRaw(ws.admin, regular.id, { risk_reversal: { description: "A refund within 14 days of the first delivery.", conditions: ["The refund request is sent in writing."] } });
    const after = (await ws.admin.app("GET", "/api/offers")).json as { offers: Record<string, unknown>[] };
    expect("risk_reversal" in after.offers.find((o) => o.kind === "REGULAR")!, `the regular offer did not gain a risk reversal (edit answered ${edit.status})`).toBe(false);
  });
});
