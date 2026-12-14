/**
 * M5-AC61: Eligibility (m5-kickoff.md decision 2; FR-DRF-1, FR-SUP-2, P6, rule R6). Plan: T-M5-A61.
 * A draft is refused with 409 and a plain reason, with nothing written, for a company that is not RESEARCHED, has an open hold, is suppressed or
 * a blocked client, has no selected offer, or has fewer than 2 citable facts. The AI is asked only after these checks pass.
 *
 * (The numbers AC61 to AC66 also belong to the CR-008 mentions suites in tests/acceptance/AC61.test.ts and so on; the M5 files carry the prefix M5-.)
 *
 * Live, route level, mock providers. Skipped until M5_READY=1. Companies and findings are seeded with the guarded harness, so each case controls
 * exactly one reason. "No AI call" cannot be seen over HTTP: it is shown by what a call would have written (no draft row, no DRAFT_REQUESTED,
 * DRAFT_VALID or DRAFT_INVALID audit row) and by the answer coming back as a plain 409.
 *
 * Test name -> requirement / test ID
 *   "M5-AC61: <status> company is refused ..."      AC61  decision 2  (not researched, ON_HOLD, SUPPRESSED, BLOCKED_EXISTING_CLIENT, DUPLICATE)
 *   "M5-AC61: an open hold refuses ..."             AC61  FR-DRF-1
 *   "M5-AC61: no selected offer ..."                AC61  decision 2
 *   "M5-AC61: fewer than 2 citable facts ..."       AC61  rule R6, decision 3
 *   "M5-AC61: exactly 2 citable facts is enough"    AC61  positive control
 *   "M5-AC61: unknown company, other id, bad body"  AC61  NFR-SEC-2
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live } from "../support/env";
import { createHarness, type Harness } from "../support/supabase";
import { expectApiError } from "../support/assertions";
import {
  NO_SUCH_UUID, countAction, dbDraftCount, expectPlainError, generateDraft, generateDraftRaw, m5AuditRows, m5SkipReason, makeM5World, seedHold, seedScenario, type M5World,
} from "../support/m5";
import type { FactKey } from "../fixtures/drafts";

const skip = m5SkipReason(true);
announceSkip("M5-AC61", skip);

const NOT_RESEARCHED = ["IMPORTED", "QUEUED", "RESEARCHING", "NO_EVIDENCE", "NEEDS_RESOLUTION", "RESTRICTED", "UNREACHABLE", "CANCELLED", "FAILED"];
const BLOCKED: { status: string; reason: RegExp }[] = [
  { status: "ON_HOLD", reason: /hold/i },
  { status: "SUPPRESSED", reason: /suppress/i },
  { status: "BLOCKED_EXISTING_CLIENT", reason: /client/i },
  { status: "DUPLICATE", reason: /duplicate|already/i },
];
const ONE_CITABLE: FactKey[] = ["leeds", "hypothesis", "userSupplied", "staleLabel", "oldDated", "conflictA", "conflictB"];
const NONE_CITABLE: FactKey[] = ["hypothesis", "userSupplied", "staleLabel", "oldDated", "conflictA", "conflictB"];
const TWO_CITABLE: FactKey[] = ["leeds", "careers", "hypothesis", "userSupplied", "staleLabel", "oldDated", "conflictA", "conflictB"];

describe.skipIf(!!skip)("M5-AC61: a draft is written only for an eligible company", () => {
  let h: Harness;
  let w: M5World;
  let noOffer: M5World;
  const AI_ROWS = ["DRAFT_REQUESTED", "DRAFT_VALID", "DRAFT_INVALID"] as const;

  async function expectRefused(world: M5World, companyId: string, reason: RegExp): Promise<void> {
    const draftsBefore = await dbDraftCount(h, world.org.id);
    const auditBefore = await m5AuditRows(h, world.org.id);
    const res = await generateDraftRaw(world.admin, companyId);
    expectPlainError(res, 409, "CONFLICT", reason);
    expect(await dbDraftCount(h, world.org.id), "nothing was written").toBe(draftsBefore);
    const auditAfter = await m5AuditRows(h, world.org.id);
    for (const a of AI_ROWS) expect(countAction(auditAfter, a), `${a}: no AI job was started`).toBe(countAction(auditBefore, a));
  }

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makeM5World(h, "m5ac61");
    noOffer = await makeM5World(h, "m5ac61n", { offer: false });
  }, 300_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  for (const status of NOT_RESEARCHED) {
    it(`M5-AC61: a ${status} company is refused with 409 and a plain reason, nothing written`, async () => {
      const c = await seedScenario(w, { status });
      await expectRefused(w, c.companyId, /research|evidence|fact|ready/i);
    });
  }

  for (const b of BLOCKED) {
    it(`M5-AC61: a ${b.status} company is refused with 409 and a plain reason, nothing written`, async () => {
      const c = await seedScenario(w, { status: b.status });
      await expectRefused(w, c.companyId, b.reason);
    });
  }

  it("M5-AC61: an open hold refuses a draft (the hold is placed through the hold route, which also sets the company ON_HOLD)", async () => {
    const c = await seedScenario(w, {});
    await seedHold(w, c.companyId);
    await expectRefused(w, c.companyId, /hold/i);
  });

  it("M5-AC61: no selected offer refuses a draft (the same gate as discovery: Choose an offer first)", async () => {
    const c = await seedScenario(noOffer, {});
    await expectRefused(noOffer, c.companyId, /offer/i);
  });

  it("M5-AC61: fewer than 2 citable facts refuses a draft: one citable fact among every kind that is not citable", async () => {
    const c = await seedScenario(w, { keys: ONE_CITABLE });
    await expectRefused(w, c.companyId, /fact|evidence|source/i);
  });

  it("M5-AC61: no citable fact at all refuses a draft (a guess, a value from the file, a stale and a conflicting fact do not count)", async () => {
    const c = await seedScenario(w, { keys: NONE_CITABLE });
    await expectRefused(w, c.companyId, /fact|evidence|source/i);
  });

  it("M5-AC61: exactly 2 citable facts is enough (positive control): a draft is written and checked", async () => {
    const c = await seedScenario(w, { keys: TWO_CITABLE });
    const view = await generateDraft(w.admin, c.companyId);
    expect(view.company_id).toBe(c.companyId);
    expect(view.version).toBe(1);
    expect(["DRAFT_READY", "NEEDS_RESOLUTION"], "the draft is checked: ready or sent to a person, never left unchecked").toContain(view.state);
    expect(view.state, "a clean mock draft on two verified facts passes the six rules (the mock is input-driven)").toBe("DRAFT_READY");
  }, 240_000);

  it("M5-AC61: an unknown company is 404, an invalid id or an empty body is 400, and nothing is written", async () => {
    const before = await dbDraftCount(h, w.org.id);
    expectApiError(await generateDraftRaw(w.admin, NO_SUCH_UUID), 404, "NOT_FOUND");
    expectApiError(await w.admin.app("POST", "/api/drafts/generate", { company_id: "not-a-uuid" }), 400, "VALIDATION_FAILED");
    expectApiError(await w.admin.app("POST", "/api/drafts/generate", {}), 400, "VALIDATION_FAILED");
    expect(await dbDraftCount(h, w.org.id)).toBe(before);
  });
});
