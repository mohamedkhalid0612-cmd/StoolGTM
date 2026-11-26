/**
 * LIVE tests for offers and offer_selections (WS-SEC M4d, CR-007 stage 2; NFR-SEC-1/2/3, AC54 and AC60 security half).
 * Proves through the Data API and direct server writes that: members read their own organization's offers only; NO user session (even an
 * admin) can insert, update or delete offers or selections (so the label and the approval flag inside content cannot be forged); the database
 * refuses a bad kind, an oversized content, a no-brainer offer without approval, with another label or without conditions; a selection must
 * name an offer of the same organization and ICP version; and (when APP_BASE_URL is set) the offers routes answer 404 across organizations
 * and 403 to non-admins.
 *
 * NEEDS COORDINATOR RUN: skipped without NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY and SUPABASE_SECRET_KEY.
 * Run after the be and sec M4d migrations are applied; tests skip cleanly when a probe finds the tables missing.
 * ASSUMPTIONS: columns as in the WS-BE migration 20261129010000_be_m4d_offers.sql (offers: org_id, icp_version, kind, content jsonb, status,
 * created_by; offer_selections: org_id, icp_version, offer_id, offer_kind, selected_by). Route paths: GET /api/offers, POST /api/offers/generate,
 * PUT /api/offers/[id], POST /api/offers/select, GET /api/offers/selected (kickoff). The researcher/reviewer helper is createTestUser(org, [roles]).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GUARANTEE_LABEL } from "@/lib/contracts/offers";
import { expectCrossOrgDenied } from "../support/assertions";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { createHarness, type Harness, type TestClient } from "../support/supabase";

const skip = skipReason(false);
announceSkip("rls-m4d", skip);

const rr = (over: Record<string, unknown> = {}) => ({
  type: "REVISIONS",
  description: "We revise the deliverable until it matches the agreed brief.",
  conditions: ["Revision requests are sent in writing within 30 days of delivery."],
  requires_approval: true,
  label: GUARANTEE_LABEL,
  ...over,
});
const content = (kind: string, over: Record<string, unknown> = {}) => ({ kind, name: "Route audit", headline: "A clear plan", description: "We review your routes.", cta: "Book a call", ...(kind === "REGULAR" ? {} : { risk_reversal: rr() }), ...over });

describe.skipIf(!!skip)("M4d offers: users read, the server writes (live)", () => {
  let h: Harness;
  let adminA: TestClient;
  let adminB: TestClient;
  let researcherA: TestClient;
  let orgA = "";
  let orgB = "";
  let tables = false;
  let guard = false;
  let version = 500;

  const offer = (org: string, kind: string, c: unknown, v = ++version) => ({ org_id: org, icp_version: v, kind, content: c, status: "DRAFT", created_by: null });
  const serverInsert = (org: string, kind: string, c: unknown, v?: number) => h.service("POST", "/offers", offer(org, kind, c, v), "return=representation");

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    orgA = (await h.createTestOrg("m4da")).id;
    orgB = (await h.createTestOrg("m4db")).id;
    adminA = h.clientFor(await h.createTestUser(orgA, ["admin"]));
    adminB = h.clientFor(await h.createTestUser(orgB, ["admin"]));
    researcherA = h.clientFor(await h.createTestUser(orgA, ["researcher"]));
    tables = (await h.service("GET", "/offers?select=id&limit=1")).status === 200 && (await h.service("GET", "/offer_selections?select=id&limit=1")).status === 200;
    if (tables) {
      const probe = await serverInsert(orgA, "NO_BRAINER_A", content("NO_BRAINER_A", { risk_reversal: rr({ requires_approval: false }) }));
      guard = probe.status >= 400;
      if (probe.status < 400) await h.service("DELETE", `/offers?org_id=eq.${orgA}&icp_version=eq.${version}`);
    }
    if (!tables) console.warn("[rls-m4d] offers tables not found: tests SKIP");
    else if (!guard) console.warn("[rls-m4d] sec M4d guard not applied: guard tests will fail until the migration is applied");
  }, 180_000);

  afterAll(async () => {
    await h?.cleanup();
  }, 120_000);

  it("an admin cannot insert, update or delete an offer through the Data API (the label and the approval flag cannot be forged)", async (ctx) => {
    if (!tables) return ctx.skip();
    const made = await serverInsert(orgA, "NO_BRAINER_A", content("NO_BRAINER_A"));
    expect(made.status, made.text.slice(0, 200)).toBe(201);
    const id = (made.json as { id: string }[])[0].id;
    const ins = await adminA.rest("POST", "/offers", offer(orgA, "NO_BRAINER_B", content("NO_BRAINER_B")), "return=representation");
    expect(ins.status, "no user insert").toBeGreaterThanOrEqual(400);
    const upd = await adminA.rest("PATCH", `/offers?id=eq.${id}&org_id=eq.${orgA}`, { content: content("NO_BRAINER_A", { risk_reversal: rr({ requires_approval: false, label: "Guaranteed" }) }) }, "return=representation");
    expect(upd.status === 200 ? (upd.json as unknown[]).length : 0, "no row may be updated by a user").toBe(0);
    const del = await adminA.rest("DELETE", `/offers?id=eq.${id}`, undefined, "return=representation");
    expect(del.status === 200 ? (del.json as unknown[]).length : 0, "no row may be deleted by a user").toBe(0);
    const still = await h.service("GET", `/offers?select=content&id=eq.${id}`);
    expect(JSON.stringify(still.json)).toContain(GUARANTEE_LABEL);
    expect(JSON.stringify(still.json)).not.toContain("Guaranteed");
  });

  it("members read only their own organization's offers", async (ctx) => {
    if (!tables) return ctx.skip();
    await serverInsert(orgA, "REGULAR", content("REGULAR", { name: "ORG-A-ONLY-OFFER" }));
    const own = await adminA.rest("GET", "/offers?select=kind,content");
    expect(own.text).toContain("ORG-A-ONLY-OFFER");
    const sameOrgOtherRole = await researcherA.rest("GET", "/offers?select=kind,content");
    expect(sameOrgOtherRole.text).toContain("ORG-A-ONLY-OFFER");
    const other = await adminB.rest("GET", "/offers?select=kind,content");
    expect(other.status).toBe(200);
    expect(other.text).not.toContain("ORG-A-ONLY-OFFER");
    expect(other.json).toEqual([]);
  });

  it("anon can neither read nor write offers or selections", async (ctx) => {
    if (!tables) return ctx.skip();
    for (const t of ["offers", "offer_selections"]) {
      const r = await fetch(`${live!.url}/rest/v1/${t}?select=id`, { headers: { apikey: live!.publishable } });
      expect(r.status === 200 ? await r.json() : []).toEqual([]);
      const w = await fetch(`${live!.url}/rest/v1/${t}`, { method: "POST", headers: { apikey: live!.publishable, "content-type": "application/json" }, body: JSON.stringify({ org_id: orgA }) });
      expect(w.status).toBeGreaterThanOrEqual(400);
    }
  });

  it("the database refuses an unknown kind, content that is not an object, content over 20000 characters, and content naming another kind", async (ctx) => {
    if (!tables) return ctx.skip();
    expect((await serverInsert(orgA, "GUARANTEED_REVENUE", content("REGULAR"))).status).toBeGreaterThanOrEqual(400);
    expect((await serverInsert(orgA, "REGULAR", [])).status).toBeGreaterThanOrEqual(400);
    expect((await serverInsert(orgA, "REGULAR", content("REGULAR", { description: "x".repeat(20001) }))).status).toBeGreaterThanOrEqual(400);
    expect((await serverInsert(orgA, "REGULAR", content("NO_BRAINER_A"))).status, "content kind must equal the row kind").toBeGreaterThanOrEqual(400);
  });

  it("a no-brainer offer needs approval true, the fixed label and 1 to 6 conditions; a regular offer needs none", async (ctx) => {
    if (!tables) return ctx.skip();
    for (const kind of ["NO_BRAINER_A", "NO_BRAINER_B"]) {
      const bad: Record<string, unknown>[] = [
        { risk_reversal: rr({ requires_approval: false }) },
        { risk_reversal: rr({ requires_approval: "true" }) },
        { risk_reversal: rr({ label: "Guaranteed results" }) },
        { risk_reversal: rr({ label: undefined }) },
        { risk_reversal: rr({ conditions: [] }) },
        { risk_reversal: rr({ conditions: ["   "] }) },
        { risk_reversal: rr({ conditions: Array(7).fill("Within thirty days of delivery.") }) },
        { risk_reversal: null },
      ];
      for (const over of bad) {
        const r = await serverInsert(orgA, kind, content(kind, over));
        expect(r.status, `${kind} ${JSON.stringify(over).slice(0, 80)}`).toBeGreaterThanOrEqual(400);
      }
      expect((await serverInsert(orgA, kind, content(kind))).status, kind).toBe(201);
    }
    expect((await serverInsert(orgA, "REGULAR", content("REGULAR"))).status).toBe(201);
    expect((await serverInsert(orgA, "REGULAR", content("REGULAR", { risk_reversal: rr({ requires_approval: false }) }))).status, "a regular offer that carries a risk reversal follows the same rule").toBeGreaterThanOrEqual(400);
  });

  it("an update that strips the approval flag or the label is refused (an edit cannot weaken a stored offer)", async (ctx) => {
    if (!tables) return ctx.skip();
    const made = await serverInsert(orgA, "NO_BRAINER_A", content("NO_BRAINER_A"));
    expect(made.status).toBe(201);
    const id = (made.json as { id: string }[])[0].id;
    for (const risk_reversal of [rr({ requires_approval: false }), rr({ label: "Guaranteed" }), rr({ conditions: [] })]) {
      const r = await h.service("PATCH", `/offers?id=eq.${id}&org_id=eq.${orgA}`, { content: content("NO_BRAINER_A", { risk_reversal }) }, "return=representation");
      expect(r.status, JSON.stringify(risk_reversal).slice(0, 80)).toBeGreaterThanOrEqual(400);
    }
    const ok = await h.service("PATCH", `/offers?id=eq.${id}&org_id=eq.${orgA}`, { content: content("NO_BRAINER_A", { headline: "A clearer plan" }), status: "EDITED" }, "return=representation");
    expect(ok.status, ok.text.slice(0, 200)).toBe(200);
  });

  it("selections: users cannot write them; a selection must name an offer of the same organization and ICP version", async (ctx) => {
    if (!tables) return ctx.skip();
    const v = ++version;
    const own = await serverInsert(orgA, "REGULAR", content("REGULAR"), v);
    const foreign = await serverInsert(orgB, "REGULAR", content("REGULAR"), v);
    const ownId = (own.json as { id: string }[])[0].id;
    const foreignId = (foreign.json as { id: string }[])[0].id;
    const sel = (org: string, offer_id: string, icp_version = v) => ({ org_id: org, icp_version, offer_id, offer_kind: "REGULAR", selected_by: null });
    const byUser = await adminA.rest("POST", "/offer_selections", { ...sel(orgA, ownId), selected_by: adminA.user.id }, "return=representation");
    expect(byUser.status, "no user insert").toBeGreaterThanOrEqual(400);
    expect((await h.service("POST", "/offer_selections", sel(orgA, foreignId), "return=representation")).status, "another organization's offer").toBeGreaterThanOrEqual(400);
    expect((await h.service("POST", "/offer_selections", sel(orgA, ownId, v + 1), "return=representation")).status, "another ICP version").toBeGreaterThanOrEqual(400);
    expect((await h.service("POST", "/offer_selections", sel(orgA, "00000000-0000-4000-8000-000000000000"), "return=representation")).status, "no such offer").toBeGreaterThanOrEqual(400);
    const ok = await h.service("POST", "/offer_selections", sel(orgA, ownId), "return=representation");
    expect(ok.status, ok.text.slice(0, 200)).toBe(201);
    const rowId = (ok.json as { id: string }[])[0].id;
    const upd = await adminA.rest("PATCH", `/offer_selections?id=eq.${rowId}`, { offer_kind: "NO_BRAINER_A" }, "return=representation");
    expect(upd.status === 200 ? (upd.json as unknown[]).length : 0, "history is immutable").toBe(0);
    const del = await adminA.rest("DELETE", `/offer_selections?id=eq.${rowId}`, undefined, "return=representation");
    expect(del.status === 200 ? (del.json as unknown[]).length : 0, "history is never deleted by a user").toBe(0);
    const other = await adminB.rest("GET", "/offer_selections?select=id");
    expect(other.text).not.toContain(rowId);
  });

  describe.skipIf(!appBase)("routes (needs APP_BASE_URL): 403 for non-admins, 404 across organizations, same body as a missing offer", () => {
    it("PUT /api/offers/[id]: Org B naming Org A's offer is the same 404 as an unknown id; a researcher in Org A gets 403", async (ctx) => {
      if (!tables) return ctx.skip();
      const made = await serverInsert(orgA, "REGULAR", content("REGULAR"));
      const id = (made.json as { id: string }[])[0].id;
      const body = { headline: "A new headline" };
      const real = await adminB.app("PUT", `/api/offers/${id}`, body);
      const none = await adminB.app("PUT", "/api/offers/00000000-0000-4000-8000-0000000000ff", body);
      expectCrossOrgDenied(real, none);
      const forbidden = await researcherA.app("PUT", `/api/offers/${id}`, body);
      expect(forbidden.status).toBe(403);
      const rows = await h.service("GET", `/offers?select=content&id=eq.${id}`);
      expect(JSON.stringify(rows.json)).not.toContain("A new headline");
    });
    it("POST /api/offers/select: Org B naming Org A's offer is a 404 like a missing id; a researcher gets 403; nothing is recorded", async (ctx) => {
      if (!tables) return ctx.skip();
      const v = ++version;
      const made = await serverInsert(orgA, "REGULAR", content("REGULAR"), v);
      const id = (made.json as { id: string }[])[0].id;
      const real = await adminB.app("POST", "/api/offers/select", { offer_id: id, confirm: true });
      const none = await adminB.app("POST", "/api/offers/select", { offer_id: "00000000-0000-4000-8000-0000000000ff", confirm: true });
      expectCrossOrgDenied(real, none);
      const forbidden = await researcherA.app("POST", "/api/offers/select", { offer_id: id, confirm: true });
      expect(forbidden.status).toBe(403);
      const rows = await h.service("GET", `/offer_selections?select=id&offer_id=eq.${id}`);
      expect(rows.json).toEqual([]);
    });
    it("POST /api/offers/generate: a researcher gets 403 and no AI task or audit event is created for it", async (ctx) => {
      if (!tables) return ctx.skip();
      const before = await h.service("GET", `/audit_events?select=id&org_id=eq.${orgA}&action=eq.OFFERS_GENERATION_STARTED`);
      const r = await researcherA.app("POST", "/api/offers/generate", {});
      expect(r.status).toBe(403);
      const after = await h.service("GET", `/audit_events?select=id&org_id=eq.${orgA}&action=eq.OFFERS_GENERATION_STARTED`);
      expect((after.json as unknown[]).length).toBe((before.json as unknown[]).length);
    });
    it("GET /api/offers/selected is org-scoped: Org B with no selection gets 409 (never Org A's offer)", async (ctx) => {
      if (!tables) return ctx.skip();
      const r = await adminB.app("GET", "/api/offers/selected");
      expect([404, 409]).toContain(r.status);
      expect(r.text).not.toContain("ORG-A-ONLY-OFFER");
    });
  });
});
