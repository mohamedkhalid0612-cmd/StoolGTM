import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupServer } from "msw/node";
import { http, HttpResponse } from "msw";
import { FindingList, ResolutionInput, ScoreResult } from "@/lib/contracts/evidence";
import { api, ApiClientError, setApiBaseUrl } from "./api";
import { createHandlers } from "./mocks/handlers";
import { createMockDb } from "./mocks/state";
import { seedM4 } from "./mocks/research";
import { isFinished } from "./research";
import { isAwaitingAi, openConflicts } from "./evidence";

const db = createMockDb({ signedIn: true });
const server = setupServer(...createHandlers(db));

beforeAll(() => {
  setApiBaseUrl("http://localhost:3000");
  server.listen({ onUnhandledRequest: "error" });
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => {
  Object.assign(db, createMockDb({ signedIn: true }));
  seedM4(db);
});

const byDomain = (part: string) => {
  const c = db.companies.find((x) => x.domain.includes(part));
  if (!c) throw new Error(`no sample company for ${part}`);
  return c;
};

/** Starts research and reads the run until it ends (each read moves the mock run one step). */
async function researched(part: string) {
  const c = byDomain(part);
  const started = await api.startResearch(c.id);
  for (let i = 0; i < 30; i += 1) {
    const run = await api.getRun(started.id);
    if (isFinished(run.status)) return { company: c, run };
  }
  throw new Error("run did not finish");
}

describe("M4 api client against the contract (mock handlers for the three routes)", () => {
  it("before any research: nothing found, status NOT_RESEARCHED", async () => {
    const c = byDomain("northwind");
    const list = await api.getFindings(c.id);
    expect(list).toEqual({ run_id: null, findings: [], injection_flagged: false });
    const score = await api.getScore(c.id);
    expect(score.status).toBe("NOT_RESEARCHED");
    expect(score.score).toBeNull();
  });

  it("AC24: four verified facts, C1 C2 C3 C4 MET with fact IDs, '4 met, 0 not met, 0 unknown', C2 verified and matches the file", async () => {
    const { company, run } = await researched("northwind");
    expect(run.status).toBe("RESEARCHED");
    const list = await api.getFindings(company.id);
    const score = await api.getScore(company.id);
    expect(list.run_id).toBe(run.id);
    expect(list.findings).toHaveLength(4);
    expect(list.findings.every((f) => f.label === "VERIFIED_SOURCE" && f.citable && f.source_url && f.snippet && f.retrieved_at)).toBe(true);
    expect(score.status).toBe("SCORED");
    expect(score.score?.summary).toEqual({ met: 4, not_met: 0, unknown: 0 });
    expect(score.score?.criteria.map((c) => [c.id, c.result])).toEqual([
      ["C1_industry", "MET"],
      ["C2_size", "MET"],
      ["C3_expansion", "MET"],
      ["C4_hiring", "MET"],
    ]);
    const c2 = score.score!.criteria[1];
    expect(c2.basis).toBe("VERIFIED_SOURCE");
    expect(c2.explanation).toMatch(/matches the 120 in your file/);
    for (const c of score.score!.criteria) {
      expect(c.fact_ids.length).toBeGreaterThan(0);
      for (const id of c.fact_ids) expect(list.findings.some((f) => f.id === id)).toBe(true);
    }
    expect((await api.getCompany(company.id)).status).toBe("RESEARCHED");
  });

  it("AC15: nothing found is NO_EVIDENCE with a plain reason and no score", async () => {
    const { company, run } = await researched("nothing");
    expect(run.status).toBe("NO_EVIDENCE");
    const score = await api.getScore(company.id);
    expect(score.status).toBe("NO_EVIDENCE");
    expect(score.score).toBeNull();
    expect(score.reason).toMatch(/Fewer than 2/);
    expect((await api.getFindings(company.id)).findings).toEqual([]);
  });

  it("AC16: a stale finding stays visible but is not citable, and the company has NO_EVIDENCE", async () => {
    const { company } = await researched("oldnews");
    const list = await api.getFindings(company.id);
    const stale = list.findings.find((f) => f.label === "STALE");
    expect(stale?.citable).toBe(false);
    expect(stale?.note).toMatch(/Older than your 12-month limit/);
    expect((await api.getScore(company.id)).status).toBe("NO_EVIDENCE");
  });

  it("AC17, AC18: a conflict needs a person, no score, neither fact citable; the resolution scores again", async () => {
    const { company, run } = await researched("conflict");
    expect(run.status).toBe("NEEDS_RESOLUTION");
    const before = await api.getFindings(company.id);
    const groups = openConflicts(before.findings);
    expect(groups).toHaveLength(1);
    expect(groups[0].findings.map((f) => f.claim).sort()).toEqual(["About 120 employees", "About 300 employees"]);
    expect(groups[0].findings.every((f) => f.label === "CONFLICTING" && !f.citable && f.note)).toBe(true);
    const open = await api.getScore(company.id);
    expect(open.status).toBe("NEEDS_RESOLUTION");
    expect(open.score).toBeNull();

    const result = await api.resolveConflict(company.id, { finding_id: "f_2b" });
    expect(result.status).toBe("SCORED");
    expect(result.score?.summary).toEqual({ met: 4, not_met: 0, unknown: 0 });
    expect(result.score?.criteria[1].fact_ids).toEqual(["f_2b"]);

    const after = await api.getFindings(company.id);
    expect(after.findings.find((f) => f.id === "f_2b")).toMatchObject({ resolution: "CHOSEN", citable: true });
    expect(after.findings.find((f) => f.id === "f_2a")).toMatchObject({ resolution: "REJECTED", citable: false });
    expect(openConflicts(after.findings)).toEqual([]);
    expect((await api.getCompany(company.id)).status).toBe("RESEARCHED");
    expect(await api.getScore(company.id)).toEqual(result);
  });

  it("resolution: a researcher gets 403, nothing to resolve or a wrong finding gets 409, an empty choice gets 400", async () => {
    const { company } = await researched("conflict");
    db.roles = ["researcher"];
    const forbidden = await api.resolveConflict(company.id, { finding_id: "f_2a" }).catch((e) => e);
    expect(forbidden).toBeInstanceOf(ApiClientError);
    expect(forbidden.status).toBe(403);
    db.roles = ["reviewer"];
    const wrong = await api.resolveConflict(company.id, { finding_id: "f_1" }).catch((e) => e);
    expect(wrong.status).toBe(409);
    const empty = await api.resolveConflict(company.id, { finding_id: "" }).catch((e) => e);
    expect(empty.status).toBe(400);
    expect(empty.fields.finding_id).toBeTruthy();
    await api.resolveConflict(company.id, { finding_id: "f_2a" });
    const again = await api.resolveConflict(company.id, { finding_id: "f_2a" }).catch((e) => e);
    expect(again.status).toBe(409);
    expect(again.message).toMatch(/nothing to resolve/i);
  });

  it("an AI guess is labelled, never citable and never decides a criterion; company size can come from the user's file", async () => {
    const { company } = await researched("guess");
    const list = await api.getFindings(company.id);
    const guess = list.findings.find((f) => f.label === "AI_HYPOTHESIS");
    expect(guess).toMatchObject({ citable: false });
    expect(guess?.source_url).toBeUndefined();
    const score = await api.getScore(company.id);
    expect(score.score?.summary).toEqual({ met: 2, not_met: 0, unknown: 2 });
    expect(score.score?.criteria.flatMap((c) => c.fact_ids)).not.toContain(guess!.id);
    expect(score.score?.criteria.find((c) => c.id === "C2_size")?.basis).toBe("USER_SUPPLIED");
  });

  it("flags instruction-like page text (AC22 flagging) without changing the outcome", async () => {
    const { company, run } = await researched("inject");
    expect(run.status).toBe("RESEARCHED");
    expect((await api.getFindings(company.id)).injection_flagged).toBe(true);
    expect((await api.getScore(company.id)).status).toBe("SCORED");
  });

  it("development: the run stays RESEARCHING and its log shows awaiting_ai", async () => {
    const c = byDomain("awaiting");
    const started = await api.startResearch(c.id);
    let run = await api.getRun(started.id);
    for (let i = 0; i < 10; i += 1) run = await api.getRun(started.id);
    expect(run.status).toBe("RESEARCHING");
    expect(run.log.some((l) => l.event === "awaiting_ai")).toBe(true);
    expect(isAwaitingAi(run)).toBe(true);
    expect((await api.getScore(c.id)).status).toBe("NOT_RESEARCHED");
  });

  it("every response is checked against the contract schemas", async () => {
    const { company } = await researched("northwind");
    expect(FindingList.safeParse(await api.getFindings(company.id)).success).toBe(true);
    expect(ScoreResult.safeParse(await api.getScore(company.id)).success).toBe(true);
    expect(ResolutionInput.safeParse({ finding_id: "" }).success).toBe(false);
    server.use(http.get("*/api/companies/:id/score", () => HttpResponse.json({ status: "SCORED", score: null })));
    const err = await api.getScore(company.id).catch((e) => e);
    expect(err).toBeInstanceOf(ApiClientError);
    expect(err.code).toBe("INVALID_RESPONSE");
  });

  it("another or missing company is a plain 404; signed out is 401", async () => {
    const err = await api.getFindings("nope").catch((e) => e);
    expect(err.status).toBe(404);
    expect((await api.getScore("nope").catch((e) => e)).status).toBe(404);
    expect((await api.resolveConflict("nope", { finding_id: "x" }).catch((e) => e)).status).toBe(404);
    db.signedIn = false;
    expect((await api.getFindings(byDomain("northwind").id).catch((e) => e)).status).toBe(401);
  });
});
