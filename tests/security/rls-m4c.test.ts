/**
 * LIVE tests for icp_versions.profile, analysis and complete (WS-SEC M4c, CR-007; NFR-SEC-1/2/3, AC49 security half).
 * Proves through the Data API and direct server writes that: members read their own organization's versions only; NO user session
 * (even an admin) can write the new columns; versions stay immutable; the database refuses a verified item without its quote, an
 * unknown label, an over-long list or quote, and complete = true without an industry and a country; and (when APP_BASE_URL is set)
 * Org B naming Org A's base_version gets the same 404 as a version that does not exist, for save and regenerate.
 *
 * NEEDS COORDINATOR RUN: skipped without NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY and SUPABASE_SECRET_KEY.
 * Run after the be and sec M4c migrations are applied; tests that need the be columns skip cleanly when a probe finds them missing.
 * ASSUMPTION: the be M4c migration adds profile jsonb, analysis jsonb and complete boolean not null default true (kickoff).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expectCrossOrgDenied } from "../support/assertions";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { createHarness, type Harness, type TestClient } from "../support/supabase";

const skip = skipReason(false);
announceSkip("rls-m4c", skip);

const crit = { industries: ["Logistics"], countries: ["GB"] };
const good = { offering: [{ text: "Route planning software", label: "VERIFIED_ON_SITE", snippet: "We sell route planning software.", source_url: "https://acme.example/" }] };

describe.skipIf(!!skip)("M4c icp_versions: users read, the server writes (live)", () => {
  let h: Harness;
  let adminA: TestClient;
  let adminB: TestClient;
  let orgA = "";
  let orgB = "";
  let columns = false; // be M4c migration applied
  let guard = false; // sec M4c guard applied
  let n = 100;

  const row = (org: string, extra: Record<string, unknown> = {}) => ({ org_id: org, version: ++n, criteria: crit, created_by: null, ...extra });
  const serverInsert = (org: string, extra: Record<string, unknown>) => h.service("POST", "/icp_versions", row(org, extra), "return=representation");

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    const a = await h.createTestOrg("m4ca");
    const b = await h.createTestOrg("m4cb");
    orgA = a.id;
    orgB = b.id;
    adminA = h.clientFor(await h.createTestUser(orgA, ["admin"]));
    adminB = h.clientFor(await h.createTestUser(orgB, ["admin"]));
    columns = (await h.service("GET", "/icp_versions?select=profile,analysis,complete&limit=1")).status === 200;
    if (columns) {
      const probe = await serverInsert(orgA, { profile: { offering: [{ text: "x", label: "AI_GUESS" }] } });
      guard = probe.status >= 400; // the guard refuses an unknown label
      if (probe.status < 400) await h.service("DELETE", `/icp_versions?org_id=eq.${orgA}&version=eq.${n}`);
    }
    if (!columns) console.warn("[rls-m4c] be M4c columns not found: column tests SKIP");
    else if (!guard) console.warn("[rls-m4c] sec M4c guard not applied: guard tests will fail until the migration is applied");
  }, 180_000);

  afterAll(async () => {
    await h?.cleanup();
  }, 120_000);

  it("an admin cannot write profile, analysis or complete through the Data API (column privilege), but can still insert manual criteria", async (ctx) => {
    if (!columns) return ctx.skip();
    const forged = await adminA.rest("POST", "/icp_versions", row(orgA, { created_by: adminA.user.id, profile: good }), "return=representation");
    expect(forged.status, forged.text.slice(0, 200)).toBeGreaterThanOrEqual(400);
    for (const col of ["analysis", "complete"]) {
      const r = await adminA.rest("POST", "/icp_versions", row(orgA, { created_by: adminA.user.id, [col]: col === "complete" ? false : {} }), "return=representation");
      expect(r.status, col).toBeGreaterThanOrEqual(400);
    }
    const manual = await adminA.rest("POST", "/icp_versions", row(orgA, { created_by: adminA.user.id }), "return=representation");
    expect(manual.status, manual.text.slice(0, 200)).toBe(201);
    const stored = await h.service("GET", `/icp_versions?select=profile,analysis,complete&org_id=eq.${orgA}&version=eq.${n}`);
    expect((stored.json as { profile: unknown }[])[0].profile ?? null).toBeNull();
  });

  it("versions are immutable for every role: no update, no delete", async (ctx) => {
    if (!columns) return ctx.skip();
    const made = await serverInsert(orgA, { profile: good });
    expect(made.status, made.text.slice(0, 200)).toBe(201);
    const id = (made.json as { id: string }[])[0].id;
    const upd = await adminA.rest("PATCH", `/icp_versions?id=eq.${id}`, { profile: { offering: [] } }, "return=representation");
    expect(upd.status === 200 ? (upd.json as unknown[]).length : 0, "no row may be updated").toBe(0);
    const del = await adminA.rest("DELETE", `/icp_versions?id=eq.${id}`, undefined, "return=representation");
    expect(del.status === 200 ? (del.json as unknown[]).length : 0, "no row may be deleted").toBe(0);
    const still = await h.service("GET", `/icp_versions?select=profile&id=eq.${id}`);
    expect(JSON.stringify(still.json)).toContain("route planning");
  });

  it("members read only their own organization's versions, new columns included", async (ctx) => {
    if (!columns) return ctx.skip();
    await serverInsert(orgA, { profile: { offering: [{ text: "ORG-A-ONLY-OFFERING", label: "FROM_YOU" }] }, analysis: { qualification: [] } });
    const own = await adminA.rest("GET", "/icp_versions?select=version,profile,analysis,complete");
    expect(own.text).toContain("ORG-A-ONLY-OFFERING");
    const other = await adminB.rest("GET", "/icp_versions?select=version,profile,analysis,complete");
    expect(other.status).toBe(200);
    expect(other.text).not.toContain("ORG-A-ONLY-OFFERING");
    expect(other.json).toEqual([]);
  });

  it("the database refuses a verified item without a quote or a page, an unknown label, an AI label, an over-long quote and an over-long list", async (ctx) => {
    if (!columns) return ctx.skip();
    const bad: Record<string, unknown>[] = [
      { offering: [{ text: "x", label: "VERIFIED_ON_SITE" }] },
      { offering: [{ text: "x", label: "VERIFIED_ON_SITE", snippet: "q" }] },
      { offering: [{ text: "x", label: "VERIFIED_ON_SITE", source_url: "https://a.example/" }] },
      { offering: [{ text: "x", label: "AI_HYPOTHESIS" }] },
      { pain_points: [{ text: "x", label: "FROM_YOU", snippet: "q".repeat(301) }] },
      { pain_points: Array.from({ length: 7 }, (_, i) => ({ text: `p${i}`, label: "FROM_YOU" })) },
      { offering: Array.from({ length: 11 }, (_, i) => ({ text: `o${i}`, label: "FROM_YOU" })) },
      { customer_type: { value: "B2B", label: "VERIFIED_ON_SITE" } },
    ];
    for (const profile of bad) {
      const r = await serverInsert(orgA, { profile });
      expect(r.status, JSON.stringify(profile).slice(0, 80)).toBeGreaterThanOrEqual(400);
    }
    const ok = await serverInsert(orgA, { profile: { ...good, pain_points: Array.from({ length: 6 }, (_, i) => ({ text: `p${i}`, label: "FROM_YOU" })), customer_type: { value: "B2B", label: "FROM_YOU" } } });
    expect(ok.status, ok.text.slice(0, 200)).toBe(201);
  });

  it("complete = true needs a customer industry and a country; a draft (complete = false) may miss them", async (ctx) => {
    if (!columns) return ctx.skip();
    const empty = { industries: [], countries: [] };
    expect((await serverInsert(orgA, { criteria: empty, complete: true })).status).toBeGreaterThanOrEqual(400);
    expect((await serverInsert(orgA, { criteria: { industries: ["Retail"], countries: [] }, complete: true })).status).toBeGreaterThanOrEqual(400);
    expect((await serverInsert(orgA, { criteria: empty, complete: false })).status).toBe(201);
    expect((await serverInsert(orgA, { criteria: crit, complete: true })).status).toBe(201);
  });

  it("a score row for version data never needs a user write: anon cannot read or write icp_versions", async () => {
    const anonRead = await fetch(`${live!.url}/rest/v1/icp_versions?select=id`, { headers: { apikey: live!.publishable } });
    expect(anonRead.status === 200 ? await anonRead.json() : []).toEqual([]);
    const anonWrite = await fetch(`${live!.url}/rest/v1/icp_versions`, { method: "POST", headers: { apikey: live!.publishable, "content-type": "application/json" }, body: JSON.stringify(row(orgA)) });
    expect(anonWrite.status).toBeGreaterThanOrEqual(400);
  });

  it.skipIf(!appBase)("route level: Org B naming Org A's base_version is the same 404 as a version that does not exist (save and regenerate)", async () => {
    await serverInsert(orgA, {});
    const maxA = ((await h.service("GET", `/icp_versions?select=version&org_id=eq.${orgA}&order=version.desc&limit=1`)).json as { version: number }[])[0].version;
    const body = { criteria: { industries: ["Retail"], countries: ["IE"] } };
    const real = await adminB.app("POST", "/api/icp", { ...body, base_version: maxA });
    const none = await adminB.app("POST", "/api/icp", { ...body, base_version: 999999 });
    expectCrossOrgDenied(real, none);
    const regReal = await adminB.app("POST", "/api/icp/generate", { sections: ["offering"], base_version: maxA });
    const regNone = await adminB.app("POST", "/api/icp/generate", { sections: ["offering"], base_version: 999999 });
    expect(regReal.status).toBe(regNone.status);
    expect(regReal.text).toBe(regNone.text);
    const bRows = await h.service("GET", `/icp_versions?select=version&org_id=eq.${orgB}`);
    expect(bRows.json).toEqual([]);
  });
});
