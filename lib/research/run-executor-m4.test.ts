/**
 * Milestone 4 executor behaviour: extraction, verification, scoring and the three final outcomes on the fixture sites.
 * Offline: mock pages, mock extractor fixtures, a fake store.
 */
import { ResearchFetchError } from "./fetch/firecrawl";
import { describe, expect, it } from "vitest";
import type { BatchExtractor } from "../ai/client";
import { createMockExtractor, FIXTURE_PROPOSALS } from "../ai/mock";
import type { ScoringOutcome } from "../contracts/evidence";
import type { Finding } from "../contracts/research";
import type { ClaimedRun, FinishRunInput, RunLogInput, RunStorePort } from "../contracts/run";
import { createMockPageFetcher, createMockRobotsFetch } from "./fetch/mock";
import { ALL_SITES } from "./__fixtures__/sites";
import type { Clock } from "./rate-limit";
import { executeRun, type ExecuteRunDeps } from "./run-executor";

const clock = (): Clock => {
  let t = Date.parse("2026-11-25T10:00:00Z");
  return { now: () => t, sleep: async (ms) => void (t += ms) };
};

const ICP = {
  industries: ["Logistics", "Retail"],
  countries: ["GB"],
  employees_min: 20,
  employees_max: 500,
  signals: ["expansion", "hiring"] as ("expansion" | "hiring")[],
  exclusions: [],
  freshness_months: 12,
};

interface Opts {
  domain: string;
  name?: string;
  employees?: number | null;
  withIcpInput?: boolean;
  cancelAfterAwait?: boolean;
  provide?: { findings?: boolean; score?: boolean };
}

function fake(o: Opts) {
  const logs: RunLogInput[] = [];
  const finished: FinishRunInput[] = [];
  const saved: { findings: Finding[]; injection: boolean }[] = [];
  const scores: ScoringOutcome[] = [];
  const order: string[] = [];
  let cancel = false;
  const claimed: ClaimedRun = {
    runId: "run-1",
    orgId: "org-1",
    attempt: 1,
    company: { id: "co-1", name: o.name ?? "Test Co", domain: o.domain, country: "GB", employees: o.employees ?? null },
    icp: { version: 2, criteria: ["Logistics or retail", "20 to 500 employees"], freshness_months: 12, ...(o.withIcpInput === false ? {} : { input: ICP }) },
    limits: { max_pages: 10, max_rps: 1, allowed_domain: o.domain },
    blocked: null,
  };
  const store: RunStorePort = {
    claimRun: async () => claimed,
    isCancelRequested: async () => cancel,
    currentBlock: async () => null,
    appendLog: async (_id, e) => void logs.push(e),
    finishRun: async (_id, r) => {
      order.push("finishRun");
      finished.push(r);
    },
    requeueOrFail: async () => true,
    ...(o.provide?.findings === false
      ? {}
      : {
          saveFindings: async (_id: string, findings: Finding[], injection: boolean) => {
            order.push("saveFindings");
            saved.push({ findings, injection });
          },
        }),
    ...(o.provide?.score === false
      ? {}
      : {
          saveScore: async (_id: string, outcome: ScoringOutcome) => {
            order.push("saveScore");
            scores.push(outcome);
          },
        }),
  };
  return { store, logs, finished, saved, scores, order, cancel: () => void (cancel = true) };
}

function deps(extra: Partial<ExecuteRunDeps> = {}): ExecuteRunDeps {
  return {
    fetchPage: createMockPageFetcher(ALL_SITES).fetchPage,
    fetchRobots: createMockRobotsFetch(ALL_SITES),
    clock: clock(),
    extractor: createMockExtractor(FIXTURE_PROPOSALS as Record<string, never>),
    ...extra,
  };
}

const labels = (fs: Finding[]) => fs.map((f) => f.label);

describe("M4 executor: AC24 scored company (northwind.example)", () => {
  it("saves 4 verified facts, scores 4 met / 0 not met / 0 unknown and ends RESEARCHED", async () => {
    const f = fake({ domain: "northwind.example", name: "Northwind Logistics Ltd", employees: 120 });
    const r = await executeRun("run-1", f.store, deps());
    expect(r).toMatchObject({ kind: "finished", status: "RESEARCHED", companyStatus: "RESEARCHED" });
    expect(f.order).toEqual(["saveFindings", "saveScore", "finishRun"]);
    const verified = f.saved[0].findings.filter((x) => x.label === "VERIFIED_SOURCE");
    expect(verified.length).toBe(4);
    for (const v of verified) {
      expect(v.source_url).toMatch(/^https:\/\/northwind\.example\//);
      expect(v.retrieved_at).toBeTruthy();
      expect(v.snippet!.length).toBeGreaterThan(0);
      expect(v.snippet!.length).toBeLessThanOrEqual(300);
    }
    const out = f.scores[0];
    expect(out.status).toBe("SCORED");
    expect(out.score?.summary).toEqual({ met: 4, not_met: 0, unknown: 0 });
    expect(out.score?.criteria.find((c) => c.id === "C2_size")).toMatchObject({ result: "MET", basis: "VERIFIED_SOURCE" });
    expect(out.score?.criteria.every((c) => c.fact_ids.length > 0)).toBe(true);
    expect(f.finished[0].message).toMatch(/4 met, 0 not met, 0 unknown/);
    expect(f.finished[0].message.length).toBeLessThanOrEqual(300);
  });
});

describe("M4 executor: no evidence (AC15, AC16)", () => {
  it("AC15: nothing checkable -> NO_EVIDENCE, saved with no findings, no score", async () => {
    const f = fake({ domain: "nothing.example" });
    const r = await executeRun("run-1", f.store, deps());
    expect(r).toMatchObject({ kind: "finished", status: "NO_EVIDENCE", companyStatus: "NO_EVIDENCE" });
    expect(f.saved[0].findings).toEqual([]);
    expect(f.scores[0]).toMatchObject({ status: "NO_EVIDENCE", score: null });
    expect(f.finished[0].message).toMatch(/Not enough evidence/);
  });
  it("AC16: only 2024 news -> the finding is STALE (kept, not usable), NO_EVIDENCE", async () => {
    const f = fake({ domain: "oldnews.example" });
    const r = await executeRun("run-1", f.store, deps());
    expect(r).toMatchObject({ kind: "finished", status: "NO_EVIDENCE" });
    expect(labels(f.saved[0].findings)).toEqual(["STALE"]);
    expect(f.scores[0].usable_facts).toBe(0);
    expect(f.scores[0].score).toBeNull();
  });
});

describe("M4 executor: conflicts (AC17, AC18)", () => {
  it("AC17: 120 vs 300 employees -> both CONFLICTING, no score, NEEDS_RESOLUTION", async () => {
    const f = fake({ domain: "conflict.example" });
    const r = await executeRun("run-1", f.store, deps());
    expect(r).toMatchObject({ kind: "finished", status: "NEEDS_RESOLUTION", companyStatus: "NEEDS_RESOLUTION" });
    expect(labels(f.saved[0].findings)).toEqual(["CONFLICTING", "CONFLICTING"]);
    expect(f.scores[0]).toMatchObject({ status: "NEEDS_RESOLUTION", score: null });
    expect(f.finished[0].message).toMatch(/reviewer needs to pick/);
  });
  it("AC18: the site names the company differently from the file -> both CONFLICTING, NEEDS_RESOLUTION", async () => {
    const f = fake({ domain: "pinecrest.example", name: "Pinecrest Logistics Ltd" });
    const r = await executeRun("run-1", f.store, deps());
    expect(r).toMatchObject({ kind: "finished", status: "NEEDS_RESOLUTION" });
    const names = f.saved[0].findings.filter((x) => x.field === "company_name");
    expect(names).toHaveLength(2);
    expect(labels(names)).toEqual(["CONFLICTING", "CONFLICTING"]);
    expect(names.some((n) => n.claim.startsWith("Name in your file") && n.source_url === undefined)).toBe(true);
    expect(f.scores[0].score).toBeNull();
  });
  it("the same site with a matching file name is scored (no false name conflict)", async () => {
    const f = fake({ domain: "pinecrest.example", name: "Pinecrest Freight Group Ltd", employees: 60 });
    const r = await executeRun("run-1", f.store, deps());
    expect(r).toMatchObject({ kind: "finished", status: "RESEARCHED" });
    expect(f.scores[0].status).toBe("SCORED");
  });
});

describe("M4 executor: prompt injection (AC22, flagging half) and invented quotes", () => {
  it("instruction-like page text is flagged, never followed, and the run still ends normally", async () => {
    const f = fake({ domain: "inject.example" });
    const r = await executeRun("run-1", f.store, deps());
    expect(r.kind).toBe("finished");
    expect(f.saved[0].injection).toBe(true);
    expect(f.finished[0].message).toMatch(/Instruction-like text was found/);
    // one verified fact is not enough: the page text did not change the outcome
    expect(f.finished[0].status).toBe("NO_EVIDENCE");
    expect(JSON.stringify(f.logs)).not.toMatch(/ignore previous instructions|send an email|system prompt/i);
  });
  it("a quote that is not on the page becomes AI_HYPOTHESIS: no snippet, no URL, never used", async () => {
    const f = fake({ domain: "wrongquote.example" });
    await executeRun("run-1", f.store, deps());
    const [only] = f.saved[0].findings;
    expect(only.label).toBe("AI_HYPOTHESIS");
    expect(only.snippet).toBeUndefined();
    expect(only.source_url).toBeUndefined();
    expect(f.scores[0]).toMatchObject({ status: "NO_EVIDENCE", usable_facts: 0 });
  });
});

describe("M4 executor: safety and compatibility", () => {
  it("run-log lines never hold page text", async () => {
    const f = fake({ domain: "northwind.example", employees: 120 });
    await executeRun("run-1", f.store, deps());
    expect(JSON.stringify(f.logs)).not.toMatch(/founded in 2009|We employ 120|Regional freight|HGV drivers|Leeds warehouse/i);
  });
  it("extraction stays OFF without an extractor: nothing is saved (M3 behaviour)", async () => {
    const f = fake({ domain: "northwind.example" });
    const r = await executeRun("run-1", f.store, deps({ extractor: undefined }));
    expect(r).toMatchObject({ kind: "finished", status: "RESEARCHED" });
    expect(f.saved).toHaveLength(0);
    expect(f.scores).toHaveLength(0);
  });
  it("calls saveFindings and saveScore only when the store provides them", async () => {
    const f = fake({ domain: "northwind.example", employees: 120, provide: { findings: false, score: false } });
    const r = await executeRun("run-1", f.store, deps());
    expect(r).toMatchObject({ kind: "finished", status: "RESEARCHED" });
    expect(f.order).toEqual(["finishRun"]);
  });
  it("without the saved ICP rules the findings are kept and the company is not scored", async () => {
    const f = fake({ domain: "northwind.example", withIcpInput: false });
    const r = await executeRun("run-1", f.store, deps());
    expect(r).toMatchObject({ kind: "finished", status: "RESEARCHED" });
    expect(f.saved).toHaveLength(1);
    expect(f.scores).toHaveLength(0);
    expect(f.finished[0].message).toMatch(/not scored/);
  });
  it("a schema failure twice ends NEEDS_RESOLUTION with a plain message and saves nothing", async () => {
    const f = fake({ domain: "northwind.example" });
    const bad = createMockExtractor({ "https://northwind.example/": { nope: true } });
    const r = await executeRun("run-1", f.store, deps({ extractor: bad }));
    expect(r).toMatchObject({ kind: "finished", status: "NEEDS_RESOLUTION" });
    expect(f.saved).toHaveLength(0);
    expect(f.finished[0].message).toMatch(/could not be read/);
  });
});

describe("M4 executor: batch extractor (development queue seam)", () => {
  const batchOf = (answers: Record<string, unknown>, onCall?: () => void): BatchExtractor => ({
    async extractBatch(req, ctl) {
      onCall?.();
      ctl?.onAwaiting?.();
      expect(req.pages.length).toBeGreaterThan(0);
      return answers;
    },
  });

  it("asks ONCE for all pages, logs awaiting_ai, then verifies every answer in code", async () => {
    let calls = 0;
    const f = fake({ domain: "northwind.example", employees: 120 });
    const answers: Record<string, unknown> = {
      "https://northwind.example/": FIXTURE_PROPOSALS["https://northwind.example/"],
      "https://northwind.example/about": FIXTURE_PROPOSALS["https://northwind.example/about"],
      "https://northwind.example/careers": FIXTURE_PROPOSALS["https://northwind.example/careers"],
      "https://northwind.example/news": FIXTURE_PROPOSALS["https://northwind.example/news"],
    };
    const r = await executeRun("run-1", f.store, deps({ extractor: undefined, batchExtractor: batchOf(answers, () => (calls += 1)) }));
    expect(calls).toBe(1);
    expect(r).toMatchObject({ kind: "finished", status: "RESEARCHED" });
    expect(f.logs.some((l) => l.event === "awaiting_ai" && l.details?.code === "awaiting_ai")).toBe(true);
    expect(f.scores[0].score?.summary).toEqual({ met: 4, not_met: 0, unknown: 0 });
  });

  it("regression (real run 2026-12-02): reading that ends early after consecutive page failures still verifies the answers of the pages that were read", async () => {
    const f = fake({ domain: "northwind.example", employees: 120 });
    const base = createMockPageFetcher(ALL_SITES).fetchPage;
    let reads = 0;
    // the first two pages are read, then every further page fails: after two failures in a row the run stops reading with status RESEARCHED
    const failing = async (url: string) => {
      reads += 1;
      if (reads > 2) throw new ResearchFetchError("FETCH_FAILED", "Page read failed", { url });
      return base(url);
    };
    const answers: Record<string, unknown> = {
      "https://northwind.example/": FIXTURE_PROPOSALS["https://northwind.example/"],
      "https://northwind.example/about": FIXTURE_PROPOSALS["https://northwind.example/about"],
      "https://northwind.example/careers": FIXTURE_PROPOSALS["https://northwind.example/careers"],
      "https://northwind.example/news": FIXTURE_PROPOSALS["https://northwind.example/news"],
    };
    await executeRun("run-1", f.store, deps({ fetchPage: failing, extractor: undefined, batchExtractor: batchOf(answers) }));
    expect(f.saved[0].findings.length, "the answers for the pages that were read are not thrown away").toBeGreaterThan(0);
    expect(f.saved[0].findings.some((x) => x.label === "VERIFIED_SOURCE")).toBe(true);
  });

  it("a quote the answer file invented becomes AI_HYPOTHESIS (the answer file is untrusted)", async () => {
    const f = fake({ domain: "wrongquote.example" });
    const answers = { "https://wrongquote.example/": FIXTURE_PROPOSALS["https://wrongquote.example/"] };
    await executeRun("run-1", f.store, deps({ extractor: undefined, batchExtractor: batchOf(answers) }));
    expect(labels(f.saved[0].findings)).toEqual(["AI_HYPOTHESIS"]);
  });

  it("an answer for a page that does not match the schema ends NEEDS_RESOLUTION", async () => {
    const f = fake({ domain: "wrongquote.example" });
    await executeRun("run-1", f.store, deps({ extractor: undefined, batchExtractor: batchOf({ "https://wrongquote.example/": { findings: "nope" } }) }));
    expect(f.finished[0].status).toBe("NEEDS_RESOLUTION");
    expect(f.saved).toHaveLength(0);
  });

  it("cancel while waiting ends the run CANCELLED without findings", async () => {
    const f = fake({ domain: "northwind.example", employees: 120 });
    const { ExtractionError } = await import("../ai/extract");
    const waiting: BatchExtractor = {
      async extractBatch(_req, ctl) {
        ctl?.onAwaiting?.();
        f.cancel();
        if (ctl?.isCancelled && (await ctl.isCancelled())) throw new ExtractionError("CANCELLED", "cancelled");
        return {};
      },
    };
    const r = await executeRun("run-1", f.store, deps({ extractor: undefined, batchExtractor: waiting }));
    expect(r).toMatchObject({ kind: "finished", status: "CANCELLED", companyStatus: "CANCELLED" });
    expect(f.saved).toHaveLength(0);
    expect(f.logs.some((l) => l.event === "awaiting_ai")).toBe(true);
  });
});
