import { beforeEach, describe, expect, it } from "vitest";
import type { Finding } from "@/lib/contracts";
import { FakeStore } from "./fake-store";
import { createRunStorePort } from "./run-store";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
let store: FakeStore;
let companyId: string;
let runId: string;

const finding = (n: number, snippet: string, label: Finding["label"] = "VERIFIED_SOURCE"): Finding => ({
  id: `f0f0f0f0-0000-4000-8000-${String(n).padStart(12, "0")}`, claim: `Fact ${n}`, label, source_url: "https://a2bsoftware.example/about", retrieved_at: "2026-12-20T10:00:00Z", snippet,
} as Finding);

beforeEach(() => {
  store = new FakeStore();
  companyId = store.id("cccccccc");
  store.companies.push({ org_id: ORG, id: companyId, name: "A2bsoftware", domain: "a2bsoftware.com", company_number: null, country: "AE", employees: null, status: "RESEARCHING", hold_reason: null, possible_duplicate_of: null } as never);
  runId = store.id("0b1b1b1b");
  store.runs.push({ org_id: ORG, id: runId, company_id: companyId, status: "RESEARCHING", message: "", pages_fetched: 2, attempts: 1, cancel_requested: false, partial: false, started_at: null, ended_at: null, created_at: "2026-12-20T10:00:00Z" } as never);
});

describe("CR-018: a name made from the domain is re-spelled the way the company's own pages write it (owner report 2026-12-20)", () => {
  it("renames \"A2bsoftware\" to \"A2B Software\" from verified page text", async () => {
    await createRunStorePort(store, ORG).saveFindings!(runId, [finding(1, "A2B Software is a product company based in Jaipur, India.")], false);
    expect(store.companies.find((c) => c.id === companyId)?.name).toBe("A2B Software");
    expect(store.audits.filter((a) => a.action === "COMPANY_RENAMED")).toEqual([expect.objectContaining({ targetId: companyId, details: { run_id: runId } })]);
  });
  it("keeps the name when the text comes from a flagged page, is only a guess, or spells different letters", async () => {
    const port = createRunStorePort(store, ORG);
    await port.saveFindings!(runId, [finding(1, "A2B Software is a product company.")], true);
    expect(store.companies.find((c) => c.id === companyId)?.name).toBe("A2bsoftware");
    await port.saveFindings!(runId, [finding(2, "A2B Software is a product company.", "AI_HYPOTHESIS")], false);
    expect(store.companies.find((c) => c.id === companyId)?.name).toBe("A2bsoftware");
    await port.saveFindings!(runId, [finding(3, "Another Company Ltd makes things.")], false);
    expect(store.companies.find((c) => c.id === companyId)?.name).toBe("A2bsoftware");
    expect(store.audits.filter((a) => a.action === "COMPANY_RENAMED")).toHaveLength(0);
  });
});
