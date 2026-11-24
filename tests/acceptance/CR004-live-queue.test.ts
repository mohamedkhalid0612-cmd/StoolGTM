/**
 * CR-004 live loop (opt-in, interactive): real Supabase, real website reading, AI step by Claude Code through the local queue.
 *
 * Run it ONLY when the app runs with AI_PROVIDER=claude-code and you (or Claude Code) will process the task while it waits:
 *   CR004_SITE=example-company.com APP_BASE_URL=http://localhost:3055 node --env-file=.env node_modules/vitest/vitest.mjs run tests/acceptance/CR004-live-queue.test.ts
 * It starts the generation as a throwaway admin, waits (up to 10 minutes) for the answer file to be written and verified, then
 * checks that the ICP was saved with evidence. Skipped when CR004_SITE is not set. Test data is deleted afterwards.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { IcpState, IcpTaskStatus } from "../../lib/contracts/icp";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { createHarness, type Harness, type TestClient } from "../support/supabase";

const site = process.env.CR004_SITE;
const skip = skipReason(true) ?? (site ? undefined : "CR004_SITE is not set");
announceSkip("CR004 live queue", skip);

describe.skipIf(!!skip)("CR-004 live: website -> task -> Claude Code -> verified ICP", { timeout: 11 * 60_000 }, () => {
  let h: Harness;
  let admin: TestClient;
  let orgId: string;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    const org = await h.createTestOrg("cr004");
    orgId = org.id;
    admin = h.clientFor(await h.createTestUser(org.id, ["admin"]));
  });
  afterAll(async () => {
    await h?.cleanup();
  });

  it("creates a task, waits for the answer, saves the ICP", async () => {
    const start = await admin.app("POST", "/api/icp/generate", { website_url: site });
    if (start.status === 503) throw new Error(`App answered 503 AI_NOT_CONFIGURED. Start it with AI_PROVIDER=claude-code and FIRECRAWL_API_KEY. ${start.text.slice(0, 200)}`);
    if (start.status === 201) return; // production-style provider answered in one call
    expect(start.status, start.text.slice(0, 300)).toBe(202);
    const taskId = (start.json as { task_id: string }).task_id;
    console.log(`CR004: task ${taskId} created. Ask Claude Code: "process the pending AI tasks".`);

    const deadline = Date.now() + 10 * 60_000;
    let last = IcpTaskStatus.parse((await admin.app("GET", `/api/icp/generate/${taskId}`)).json);
    while (last.status === "waiting_for_ai" && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 2000));
      last = IcpTaskStatus.parse((await admin.app("GET", `/api/icp/generate/${taskId}`)).json);
    }
    expect(last.status, JSON.stringify(last).slice(0, 400)).toBe("done");
    if (last.status !== "done") return;
    console.log(`CR004 RESULT for ${site}: ${JSON.stringify({ criteria: last.icp.criteria, evidence: last.icp.evidence, pages_read: last.pages_read }, null, 2)}`);

    const state = IcpState.parse((await admin.app("GET", "/api/icp")).json);
    expect(state.current?.source).toBe("website");
    expect(state.current?.evidence.some((e) => e.basis === "stated")).toBe(true);
    expect((await h.auditEvents(orgId, "ICP_AUTO_GENERATED")).length).toBe(1);
  });
});
