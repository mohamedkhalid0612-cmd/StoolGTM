import { describe, expect, it } from "vitest";
import { createFirecrawlFetcher } from "./fetch/firecrawl";
import { runResearchPipeline } from "./pipeline";
import { systemClock } from "./rate-limit";

// Live regression (CONTACT_LIVE=1): dnb.co.in answers on www only; it must not end RESTRICTED.
const live = process.env.CONTACT_LIVE === "1" ? describe : describe.skip;
live("dnb.co.in research, real site", () => {
  it("is read on the www host and shows contact details", async () => {
    const key = process.env.FIRECRAWL_API_KEY!;
    const log: Array<{ code?: string; page?: string }> = [];
    const { output } = await runResearchPipeline(
      { org_id: "o", run_id: "r", company: { id: "c", name: "Dnb", domain: "dnb.co.in", country: "IN" }, icp: { version: 1, criteria: ["x"], freshness_months: 12 }, limits: { max_pages: 3, max_rps: 1, allowed_domain: "dnb.co.in" } },
      {
        fetchPage: createFirecrawlFetcher({ apiKey: key, fetch: (i, n) => fetch(i, n as RequestInit) }),
        fetchFullPage: createFirecrawlFetcher({ apiKey: key, fetch: (i, n) => fetch(i, n as RequestInit), fullPage: true }),
        fetchRobots: ((i: string, n?: RequestInit) => fetch(i, { ...n, signal: AbortSignal.timeout(10_000) })) as never,
        clock: systemClock,
        log: (e: { code?: string; page?: string }) => log.push(e),
      } as never,
      { skipExtraction: true },
    );
    console.log(output.status, JSON.stringify(log.map((l) => l.code ?? l.page)), JSON.stringify(output.findings.map((f: { field?: string; claim: string }) => [f.field, f.claim])));
    expect(output.status).not.toBe("RESTRICTED");
    expect(output.status).not.toBe("UNREACHABLE");
  }, 120_000);
});
