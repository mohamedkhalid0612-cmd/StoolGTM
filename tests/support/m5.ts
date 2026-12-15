/**
 * Helpers for the Milestone 5 (drafting and human approval) acceptance suites (WS-QA). Written against lib/contracts/draft.ts and
 * project-docs/m5-kickoff.md only: the draft routes (WS-BE), the draft mock (WS-AI, lib/ai/draft-mock.ts) and the migration are built in
 * parallel. The app MUST run as a production build with the mock providers: STOOL_ALLOW_DEV_PROVIDERS=1 AI_PROVIDER=mock RUN_DISPATCHER=inprocess.
 *
 * Three parts:
 *  1. Live helpers: route wrappers, a workspace with a selected offer, seeding (company, findings, drafts) through the guarded harness.
 *  2. An INDEPENDENT ORACLE for the six validator rules V1 to V6 (decision 6). It never imports lib/domain/draft-validator.ts (the code under
 *     test). tests/support/m5-selftest.test.ts proves it flags bad wording AND passes honest wording, so a live pass proves something.
 *  3. Static scans for AC29 and AC67 (no send route, no bulk or automatic approval, no SENT transition, no tools for the draft job).
 *
 * The assumptions that a parallel build may break are in tests/acceptance/README.md ("M5 assumptions"). Everything that depends on them lives in
 * ONE place in this file (the switches in `M5`, `seedDraft`, `failuresOf`, `csvOf`).
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "vitest";
import {
  CompanyDrafts, CopyDraftResponse, DRAFT_TRANSITIONS, DraftQueue, DraftTaskStatus, DraftView, GenerateDraftPending, M5_AUDIT_ACTIONS,
  type DraftEvidence, type DraftOfferContext, type DraftProposal, type DraftRule, type DraftSegment,
} from "../../lib/contracts/draft";
import { ApiError } from "../../lib/contracts/org";
import type { IcpVersion } from "../../lib/contracts/icp";
import type { ProvenanceLabel } from "../../lib/contracts/status";
import { CITABLE_LABELS, MISSING_FACT_ID, cleanSegments, prdFacts, type CaseIds, type FactKey, type FixtureFact } from "../fixtures/drafts";
import { expectOk } from "./assertions";
import { skipReason } from "./env";
import { addUser, makeWorkspace, type Workspace } from "./m2";
import { freshOffers, generateOffers, getSelected, kindOf, richInput, saveIcp, selectOfferRaw } from "./m4d";
import type { Harness, HttpResult, TestClient, TestOrg } from "./supabase";

// ---------------------------------------------------------------------------------------------------------------------
// Part 1a: gate and switches
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The live M5 suites need the draft routes and the migration (WS-BE) and the draft mock (WS-AI), which arrive on separate branches. Until the
 * coordinator has joined them and sets M5_READY=1 they are SKIPPED with this reason (never reported as passed). The un-skipped halves of AC09,
 * AC10, AC27 and AC30 use the same gate, so the regression of the older milestones stays quiet before the merge.
 */
export function m5SkipReason(needsApp = true, env: Record<string, string | undefined> = process.env): string | null {
  const base = skipReason(needsApp, env);
  if (base) return base;
  if (env.M5_READY?.trim() !== "1") {
    return "PENDING: the draft routes, the drafts migration and the draft mock are built in parallel; the coordinator sets M5_READY=1 after joining the branches and starting the app with AI_PROVIDER=mock";
  }
  return null;
}

const envOr = (name: string, fallback: string): string => process.env[name]?.trim() || fallback;

/**
 * The draft mock (`lib/ai/draft-mock.ts`, WS-AI, commit 523b759 on ws/ai/m5-draft-ai; confirmed by WS-AI to WS-QA on 2026-12-10). It picks its scenario
 * from the company DOMAIN (MOCK_DRAFT_DOMAINS; a sub-domain and a `www.` prefix count) and is input-driven: it cites ids taken from the facts it is given.
 *  - any other domain, including `clean`, `injection` and `german`: the CLEAN draft. It quotes the first TWO quotable facts ("Your website says: ..."),
 *    asks one question, then copies offers[0].headline and offers[0].cta word for word. A fact whose claim or quote looks like an injection, holds an
 *    email address or has an empty quote is skipped, never copied (so the injection company needs at least two unflagged facts);
 *  - `hypothesis` (S17), `wrongNumber` (V3) and `senderClaim` (V6): the SAME bad draft on BOTH attempts, so each ends NEEDS_RESOLUTION
 *    (the explicit mode "wrong_number_then_clean" exists only in the generator factory, no domain selects it). S17 states the hard-coded hypothesis
 *    "May be struggling with delivery times during expansion" as a fact, so the company must carry exactly that AI_HYPOTHESIS (S17_HYPOTHESIS in
 *    tests/fixtures/drafts); V3 says "I saw the number N on your website." (a number that is in no fact); V6 says "We have helped clients like you
 *    double their revenue.".
 * Override a domain with the variables, no code change.
 */
export const M5 = {
  clean: envOr("M5_DOMAIN_CLEAN", "northwind.example"),
  injection: envOr("M5_DOMAIN_INJECTION", "inject.example"),
  hypothesis: envOr("M5_DOMAIN_S17", "vantage.example"),
  wrongNumber: envOr("M5_DOMAIN_V3", "wrongnumber.example"),
  senderClaim: envOr("M5_DOMAIN_V6", "overclaim.example"),
  german: envOr("M5_DOMAIN_S16", "falke.example"),
  /** "mock" (default): generate answers 201 with the DraftView. "file": the claude-code file queue, generate answers 202 and the task is polled. */
  generateQueue: envOr("M5_GENERATE_QUEUE", "mock"),
  /** The message of the German consent refusal (decision 11). */
  consentMessage: "Prior consent must be confirmed before you approve a draft for a company in Germany.",
} as const;

export const NO_SUCH_UUID = "00000000-0000-4000-8000-000000000000";
export const ROLE_COMBOS = {
  admin: ["admin"], reviewer: ["reviewer"], researcher: ["researcher"], both: ["researcher", "reviewer"],
} as const;

// ---------------------------------------------------------------------------------------------------------------------
// Part 1b: routes
// ---------------------------------------------------------------------------------------------------------------------

export const generateDraftRaw = (c: TestClient, companyId: string): Promise<HttpResult> => c.app("POST", "/api/drafts/generate", { company_id: companyId });
export const getDraftRaw = (c: TestClient, id: string): Promise<HttpResult> => c.app("GET", `/api/drafts/${id}`);
export const getQueueRaw = (c: TestClient, query = ""): Promise<HttpResult> => c.app("GET", `/api/drafts/queue${query}`);
export const getCompanyDraftsRaw = (c: TestClient, companyId: string): Promise<HttpResult> => c.app("GET", `/api/companies/${companyId}/drafts`);
export const editDraftRaw = (c: TestClient, id: string, body: unknown): Promise<HttpResult> => c.app("PUT", `/api/drafts/${id}`, body);
export const approveRaw = (c: TestClient, id: string, body: unknown = {}): Promise<HttpResult> => c.app("POST", `/api/drafts/${id}/approve`, body);
export const rejectRaw = (c: TestClient, id: string, body: unknown = { reason: "The offer does not fit this company" }): Promise<HttpResult> => c.app("POST", `/api/drafts/${id}/reject`, body);
export const revokeRaw = (c: TestClient, id: string): Promise<HttpResult> => c.app("POST", `/api/drafts/${id}/revoke`, {});
export const copyRaw = (c: TestClient, id: string, format: unknown = "email"): Promise<HttpResult> => c.app("POST", `/api/drafts/${id}/copy`, { format });
export const exportRaw = (c: TestClient, ids: unknown): Promise<HttpResult> => c.app("POST", "/api/drafts/export", { draft_ids: ids });

export async function getDraft(c: TestClient, id: string): Promise<DraftView> {
  const res = await getDraftRaw(c, id);
  expectOk(res);
  return DraftView.parse(res.json);
}
/**
 * Departures of the unfiltered queue from the pinned counts (lib/contracts/draft.ts, 2026-12-10): `counts.all` is the number of items, `counts.warnings`
 * the number whose flags include WARNINGS, `counts.de` the number whose flags include DE_CONSENT; an injection-flagged item carries both INJECTION and
 * WARNINGS; the queue holds drafts waiting for a decision (DRAFT_READY). Empty = as pinned.
 */
export function queueCountsProblems(q: DraftQueue): string[] {
  const out: string[] = [];
  const n = (flag: DraftQueue["items"][number]["flags"][number]) => q.items.filter((i) => i.flags.includes(flag)).length;
  if (q.counts.all !== q.items.length) out.push(`counts.all is ${q.counts.all}, the queue has ${q.items.length} items`);
  if (q.counts.warnings !== n("WARNINGS")) out.push(`counts.warnings is ${q.counts.warnings}, ${n("WARNINGS")} items have the WARNINGS flag`);
  if (q.counts.de !== n("DE_CONSENT")) out.push(`counts.de is ${q.counts.de}, ${n("DE_CONSENT")} items have the DE_CONSENT flag`);
  for (const i of q.items) {
    if (i.flags.includes("INJECTION") && !i.flags.includes("WARNINGS")) out.push(`item ${i.id} has INJECTION without WARNINGS`);
    if (i.state !== "DRAFT_READY") out.push(`item ${i.id} is ${i.state}, not DRAFT_READY`);
  }
  return out;
}

/** GET /api/drafts/queue; the unfiltered answer is also checked against the pinned counts. */
export async function getQueue(c: TestClient, query = ""): Promise<DraftQueue> {
  const res = await getQueueRaw(c, query);
  expectOk(res);
  const q = DraftQueue.parse(res.json);
  if (query === "") expect(queueCountsProblems(q), "the queue counts are as pinned").toEqual([]);
  return q;
}
export async function getCompanyDrafts(c: TestClient, companyId: string): Promise<CompanyDrafts> {
  const res = await getCompanyDraftsRaw(c, companyId);
  expectOk(res);
  return CompanyDrafts.parse(res.json);
}
/** PUT /api/drafts/[id] with a valid edit: 200 and the NEW version's DraftView (a new row, a new id), as pinned in lib/contracts/draft.ts (2026-12-10). */
export async function editDraft(c: TestClient, id: string, body: { subject: string; segments: DraftSegment[] }): Promise<DraftView> {
  const res = await editDraftRaw(c, id, body);
  expect(res.status, `edit answers 200 (HTTP ${res.status}: ${res.text.slice(0, 300)})`).toBe(200);
  return DraftView.parse(res.json);
}
/** POST reject: 200 and the updated DraftView, in state REJECTED (pinned). */
export async function rejectDraft(c: TestClient, id: string, body: unknown = { reason: "Not the right moment for this company." }): Promise<DraftView> {
  const res = await rejectRaw(c, id, body);
  expect(res.status, `reject answers 200 (HTTP ${res.status}: ${res.text.slice(0, 300)})`).toBe(200);
  const view = DraftView.parse(res.json);
  expect(view.state, "the answer is the updated draft").toBe("REJECTED");
  return view;
}
/**
 * POST revoke: 200 and the updated DraftView (pinned). The contract says APPROVED goes to REVOKED and REVOKED returns to DRAFT_READY, and does not say
 * which of the two the answer shows, so both are accepted here; the case that needs a particular one reads the database row.
 */
export async function revokeDraft(c: TestClient, id: string): Promise<DraftView> {
  const res = await revokeRaw(c, id);
  expect(res.status, `revoke answers 200 (HTTP ${res.status}: ${res.text.slice(0, 300)})`).toBe(200);
  const view = DraftView.parse(res.json);
  expect(["REVOKED", "DRAFT_READY"], "the answer is the updated draft").toContain(view.state);
  return view;
}
export async function approve(c: TestClient, id: string, body: unknown = {}): Promise<DraftView> {
  const res = await approveRaw(c, id, body);
  expect(res.status, `approve answers 200 (HTTP ${res.status}: ${res.text.slice(0, 300)})`).toBe(200);
  return DraftView.parse(res.json);
}
export async function copyDraft(c: TestClient, id: string, format: "email" | "linkedin"): Promise<CopyDraftResponse> {
  const res = await copyRaw(c, id, format);
  expect(res.status, `copy answers 200 (HTTP ${res.status}: ${res.text.slice(0, 300)})`).toBe(200);
  return CopyDraftResponse.parse(res.json);
}

/**
 * POST /api/drafts/generate (coordinator, 2026-12-10): with AI_PROVIDER=mock it answers 201 with the DraftView after the job has run (the join); it answers
 * 202 only with the claude-code file queue, and then the task is polled (GET /api/drafts/generate/[taskId]). The suites run on the mock, so 201 is
 * expected; for a run on the file queue set M5_GENERATE_QUEUE=file and 202 is expected instead. A draft that failed twice is `done` (or 201) with state
 * NEEDS_RESOLUTION.
 */
export async function generateDraft(c: TestClient, companyId: string): Promise<DraftView> {
  const res = await generateDraftRaw(c, companyId);
  const expected = M5.generateQueue === "file" ? 202 : 201;
  expect(res.status, `generate answers ${expected} on the ${M5.generateQueue} queue (HTTP ${res.status}: ${res.text.slice(0, 300)})`).toBe(expected);
  if (res.status === 202) {
    const pending = GenerateDraftPending.parse(res.json);
    for (let i = 0; i < 90; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      const poll = await c.app("GET", `/api/drafts/generate/${pending.task_id}`);
      expectOk(poll);
      const st = DraftTaskStatus.parse(poll.json);
      if (st.status === "done") return st.draft;
      if (st.status === "failed") throw new Error(`draft task failed: ${st.error.code} ${st.error.message}`);
    }
    throw new Error("draft task did not finish in 180 seconds");
  }
  return DraftView.parse(res.json);
}

// ---------------------------------------------------------------------------------------------------------------------
// Part 1c: the workspace, seeding and database reads
// ---------------------------------------------------------------------------------------------------------------------

export interface M5World {
  h: Harness;
  ws: Workspace;
  org: TestOrg;
  admin: TestClient;
  reviewer: TestClient;
  researcher: TestClient;
  /** Researcher and Reviewer in one person (F8: may approve what they requested). */
  both: TestClient;
  icp: IcpVersion;
  /** The selected offer as the draft job sees it (empty when the world was made without an offer). */
  offers: DraftOfferContext[];
  /** A sender sentence that says only what the selected offer says: its headline. */
  sender: string;
}

/**
 * An organization with the four kinds of user, a complete ICP and, unless `offer: false`, one selected offer (the regular offer: no guarantee, no
 * number). The offers mock answers 201 (see tests/support/m4d.ts); a draft needs a selected offer for the current ICP version (decision 2).
 */
export async function makeM5World(h: Harness, prefix: string, opts: { offer?: boolean } = {}): Promise<M5World> {
  const ws = await makeWorkspace(h, prefix, [...ROLE_COMBOS.admin]);
  const reviewer = await addUser(h, ws.org, [...ROLE_COMBOS.reviewer]);
  const researcher = await addUser(h, ws.org, [...ROLE_COMBOS.researcher]);
  const both = await addUser(h, ws.org, [...ROLE_COMBOS.both]);
  const icp = await saveIcp(ws.admin, richInput());
  let offers: DraftOfferContext[] = [];
  let sender = "";
  if (opts.offer !== false) {
    await generateOffers(ws.admin);
    const regular = kindOf(await freshOffers(ws.admin), "REGULAR");
    const sel = await selectOfferRaw(ws.admin, { offer_id: regular.id, confirm: true });
    expect([200, 201], `select answers 200 (HTTP ${sel.status}: ${sel.text.slice(0, 200)})`).toContain(sel.status);
    const ctx = await getSelected(ws.admin);
    offers = [{ kind: ctx.offer.kind, name: ctx.offer.name, headline: ctx.offer.headline, description: ctx.offer.description, cta: ctx.offer.cta }];
    sender = ctx.offer.headline;
  }
  return { h, ws, org: ws.org, admin: ws.admin, reviewer, researcher, both, icp, offers, sender };
}

let counter = 0;
/** A domain nobody has used in this run (the gate refuses a second company on one domain). */
export const uniqueDomain = (tag = "qa"): string => `${tag}-${Date.now().toString(36)}${(++counter).toString(36)}${Math.random().toString(36).slice(2, 5)}.example`;

export async function seedCompany(
  w: M5World,
  o: { name?: string; domain?: string; country?: string; status?: string; notes?: string | null; holdReason?: string | null } = {},
): Promise<{ id: string; name: string; domain: string }> {
  const domain = o.domain ?? uniqueDomain();
  const name = o.name ?? `QA ${domain.split(".")[0]} Ltd`;
  const row = await w.h.seed<{ id: string }>("companies", {
    org_id: w.org.id, name, domain_normalized: domain, country: o.country ?? "GB", source_of_record: "Own CRM export", collected_on: "2026-10-01",
    status: o.status ?? "RESEARCHED", icp_version: w.icp.version, notes: o.notes ?? null, ...(o.holdReason ? { hold_reason: o.holdReason } : {}),
  });
  return { id: row.id, name, domain };
}

export async function seedFinding(w: Pick<M5World, "h" | "org">, companyId: string, f: FixtureFact, runId?: string): Promise<string> {
  const row = await w.h.seed<{ id: string }>("findings", {
    org_id: w.org.id, company_id: companyId, ...(runId ? { run_id: runId } : {}), claim: f.claim, label: f.label,
    ...(f.field ? { field: f.field } : {}), ...(f.signal_type ? { signal_type: f.signal_type } : {}), ...(f.snippet ? { snippet: f.snippet } : {}),
    ...(f.source_url ? { source_url: f.source_url } : {}), ...(f.retrieved_at ? { retrieved_at: f.retrieved_at } : {}), ...(f.published_on ? { published_on: f.published_on } : {}),
  });
  return row.id;
}

/** A finished research run (the "researched again" moment of AC71). */
export async function seedRun(w: M5World, companyId: string, status = "RESEARCHED"): Promise<string> {
  const now = new Date().toISOString();
  const row = await w.h.seed<{ id: string }>("research_runs", { org_id: w.org.id, company_id: companyId, status, pages_fetched: 1, attempts: 1, started_at: now, ended_at: now });
  return row.id;
}

/**
 * An open hold on a company, placed through the product's own route (POST /api/companies/[id]/hold). The route writes the hold row and sets the company
 * to ON_HOLD in one step (store.placeHold), so a hold row beside a RESEARCHED company cannot exist in the product. The first live run (2026-12-14)
 * showed that a hold row inserted alone builds a state no route can make; the earlier version of this helper did that and its two cases failed on it.
 */
export async function seedHold(w: M5World, companyId: string, note = "QA hold"): Promise<void> {
  const res = await w.admin.app("POST", `/api/companies/${companyId}/hold`, { note });
  if (res.status !== 200) throw new Error(`seedHold: HTTP ${res.status} ${res.text.slice(0, 200)}`);
}

export interface SeedDraftInput {
  companyId: string;
  subject: string;
  segments: DraftSegment[];
  evidence: DraftEvidence[];
  state?: string;
  version?: number;
  requestedBy?: string | null;
  approvedBy?: string | null;
  validator?: { passed: boolean; failures: unknown[] };
}

/**
 * Insert a draft row with the secret key (the generation is not under test in most suites, the routes that act on a draft are).
 * ASSUMPTION (WS-BE, kickoff "Migration" paragraph): the M0 columns plus `requested_by` (uuid) and `evidence` (jsonb, the DraftEvidence snapshot).
 * If the migration names them differently this is the one place to change.
 */
/** The states a draft row may be inserted in: the drafts guard (20261210030000) refuses a new row that starts in a decision or an end state. */
const DRAFT_START_STATES = ["GENERATING", "VALIDATING", "REGENERATING", "EDITED", "DRAFT_READY", "NEEDS_RESOLUTION"];

export async function seedDraft(w: Pick<M5World, "h" | "org">, d: SeedDraftInput): Promise<string> {
  const target = d.state ?? "DRAFT_READY";
  // The guard lets a row START only in a production state, so a decision or an end state is reached the way the product reaches it: insert the draft
  // ready, then move it through the legal step (service role; the guard still checks every move). Found on the first live run of AC09 and AC30.
  const startsReady = !DRAFT_START_STATES.includes(target);
  const row = await w.h.seed<{ id: string }>("drafts", {
    org_id: w.org.id, company_id: d.companyId, version: d.version ?? 1, subject: d.subject, segments: d.segments, state: startsReady ? "DRAFT_READY" : target,
    validator_result: d.validator ?? { passed: true, failures: [] }, evidence: d.evidence, ...(d.requestedBy !== undefined ? { requested_by: d.requestedBy } : {}),
    ...(!startsReady && d.approvedBy ? { approved_by: d.approvedBy, approved_at: new Date().toISOString() } : {}),
  });
  if (startsReady) {
    const now = new Date().toISOString();
    const steps: Record<string, unknown>[] =
      target === "APPROVED" ? [{ state: "APPROVED", approved_by: d.approvedBy, approved_at: now }]
      : target === "EXPORTED" ? [{ state: "APPROVED", approved_by: d.approvedBy, approved_at: now }, { state: "EXPORTED", exported_at: now }]
      : target === "REJECTED" ? [{ state: "REJECTED", rejection_reason: "Rejected by the test setup", rejected_at: now }]
      : [{ state: target }];
    for (const step of steps) {
      const r = await w.h.service("PATCH", `/drafts?org_id=eq.${w.org.id}&id=eq.${row.id}`, step);
      if (r.status >= 300) throw new Error(`seedDraft: moving a draft to ${String(step.state)}: HTTP ${r.status} ${r.text.slice(0, 200)}`);
    }
  }
  return row.id;
}

export const evidenceOf = (factId: string, f: FixtureFact): DraftEvidence => ({
  fact_id: factId, label: f.label, claim: f.claim, ...(f.snippet ? { snippet: f.snippet } : {}), ...(f.source_url ? { source_url: f.source_url } : {}),
  ...(f.retrieved_at ? { retrieved_at: f.retrieved_at } : {}),
});

/**
 * The evidence snapshot as the product stores it in `drafts.evidence`: the view's fields plus the date the source gave (`published_on`), which the
 * server keeps so an edit can check the freshness limit again (lib/domain/draft-facts.ts, `StoredDraftEvidence`). The API view never returns that date,
 * so `evidenceOf` (the shape a response is compared with) stays without it. A seeded draft needs the stored shape, or V2 "older than the freshness limit"
 * cannot fire on an edit (found on the first live run of M5-AC63, 2026-12-14).
 */
export const storedEvidenceOf = (factId: string, f: FixtureFact): DraftEvidence => ({
  ...evidenceOf(factId, f),
  ...(f.published_on ? { published_on: f.published_on } : {}),
}) as DraftEvidence;

export interface Scenario {
  companyId: string;
  name: string;
  domain: string;
  facts: Record<FactKey, FixtureFact>;
  /** Finding ids by key, for the keys that were seeded. */
  ids: Partial<Record<FactKey, string>>;
  draftId?: string;
  subject?: string;
  segments?: DraftSegment[];
}

export interface ScenarioOptions {
  domain?: string;
  name?: string;
  country?: string;
  status?: string;
  notes?: string | null;
  /** Facts to seed as findings. Default: leeds, careers, industry, registry (all citable). */
  keys?: FactKey[];
  /** Replace a fixture fact (for example the wording of a hypothesis). */
  override?: Partial<Record<FactKey, FixtureFact>>;
  /** Seed a draft too. `snapshotKeys` adds more findings to the evidence snapshot (the validator workbench of AC63). */
  draft?: false | { state?: string; requestedBy?: string | null; version?: number; subject?: string; segments?: DraftSegment[]; snapshotKeys?: FactKey[]; approvedBy?: string | null };
}

export const DEFAULT_KEYS: FactKey[] = ["leeds", "careers", "industry", "registry"];
export const ALL_KEYS: FactKey[] = ["leeds", "careers", "industry", "registry", "hypothesis", "userSupplied", "staleLabel", "oldDated", "conflictA", "conflictB"];

/** A researched company with seeded findings and, optionally, a draft that cites the two facts of the PRD worked example. */
export async function seedScenario(w: M5World, o: ScenarioOptions = {}): Promise<Scenario> {
  const company = await seedCompany(w, { domain: o.domain, name: o.name ?? "Northwind Logistics Ltd", country: o.country, status: o.status, notes: o.notes });
  const facts = { ...prdFacts(), ...(o.override ?? {}) };
  const ids: Partial<Record<FactKey, string>> = {};
  const keys = new Set<FactKey>([...(o.keys ?? DEFAULT_KEYS), ...(o.draft ? (o.draft.snapshotKeys ?? []) : [])]);
  if (o.draft) { keys.add("leeds"); keys.add("careers"); }
  for (const k of keys) ids[k] = await seedFinding(w, company.id, facts[k]);
  const s: Scenario = { companyId: company.id, name: company.name, domain: company.domain, facts, ids };
  if (o.draft) {
    const d = o.draft;
    s.subject = d.subject ?? "A note about your Leeds site";
    s.segments = d.segments ?? cleanSegments({ leeds: ids.leeds!, careers: ids.careers! }, w.sender || "Clear, fast websites for new logistics sites");
    const snapshot = new Set<FactKey>(["leeds", "careers", ...(d.snapshotKeys ?? [])]);
    s.draftId = await seedDraft(w, {
      companyId: company.id, subject: s.subject, segments: s.segments, evidence: [...snapshot].map((k) => storedEvidenceOf(ids[k]!, facts[k])),
      state: d.state, version: d.version, requestedBy: d.requestedBy, approvedBy: d.approvedBy,
    });
  }
  return s;
}

/** The ids a validator case needs, from a scenario seeded with ALL_KEYS (and `snapshotKeys: ALL_KEYS`). */
export function caseIdsOf(s: Scenario): CaseIds {
  const need = (k: FactKey): string => {
    const id = s.ids[k];
    if (!id) throw new Error(`scenario has no seeded fact "${k}"`);
    return id;
  };
  return { leeds: need("leeds"), careers: need("careers"), industry: need("industry"), registry: need("registry"), hypothesis: need("hypothesis"), oldDated: need("oldDated"), staleLabel: need("staleLabel"), conflictA: need("conflictA"), missing: MISSING_FACT_ID };
}

/**
 * A clean draft (the PRD worked example) for a company that already exists (imported through the route, for example S01 or S11): seeds the two
 * facts it cites and the draft row. The company status is not touched.
 */
export async function seedDraftOnCompany(
  w: Pick<M5World, "h" | "org" | "sender">,
  companyId: string,
  o: { state?: string; version?: number; requestedBy?: string | null } = {},
): Promise<{ draftId: string; subject: string; segments: DraftSegment[]; ids: { leeds: string; careers: string } }> {
  const facts = prdFacts();
  const ids = { leeds: await seedFinding(w, companyId, facts.leeds), careers: await seedFinding(w, companyId, facts.careers) };
  const subject = "A note about your Leeds site";
  const segments = cleanSegments(ids, w.sender || "Clear, fast websites for new logistics sites");
  const draftId = await seedDraft(w, {
    companyId, subject, segments, evidence: [evidenceOf(ids.leeds, facts.leeds), evidenceOf(ids.careers, facts.careers)], state: o.state, version: o.version, requestedBy: o.requestedBy,
  });
  return { draftId, subject, segments, ids };
}

/** Make a freshly researched company RESEARCHED when the pipeline left it NO_EVIDENCE (a test fixture step, the same kind as AC10's seeded run). */
export async function ensureResearched(w: M5World, companyId: string): Promise<void> {
  const rows = await w.h.readAdmin<{ status: string }>("companies", `select=status&org_id=eq.${w.org.id}&id=eq.${companyId}`);
  if (rows[0]?.status === "RESEARCHED") return;
  const r = await w.h.service("PATCH", `/companies?org_id=eq.${w.org.id}&id=eq.${companyId}`, { status: "RESEARCHED" });
  if (r.status >= 300) throw new Error(`ensureResearched: HTTP ${r.status} ${r.text.slice(0, 200)}`);
}

export interface DbDraft {
  id: string;
  company_id: string;
  version: number;
  state: string;
  subject: string | null;
  segments: DraftSegment[];
  evidence?: DraftEvidence[];
  validator_result?: unknown;
  requested_by?: string | null;
  approved_by?: string | null;
  approved_at?: string | null;
  consent_confirmed_by?: string | null;
  consent_confirmed_at?: string | null;
  exported_at?: string | null;
  rejection_reason?: string | null;
}
export const dbDraftsOf = (h: Harness, orgId: string, companyId: string): Promise<DbDraft[]> =>
  h.readAdmin<DbDraft>("drafts", `select=*&org_id=eq.${orgId}&company_id=eq.${companyId}&order=version.asc`);
export const dbDraftById = async (h: Harness, orgId: string, id: string): Promise<DbDraft> => {
  const rows = await h.readAdmin<DbDraft>("drafts", `select=*&org_id=eq.${orgId}&id=eq.${id}`);
  if (!rows[0]) throw new Error(`draft ${id} not found in organization ${orgId}`);
  return rows[0];
};
export const dbDraftCount = async (h: Harness, orgId: string): Promise<number> => (await h.readAdmin<{ id: string }>("drafts", `select=id&org_id=eq.${orgId}`)).length;

export interface AuditRow { id: number; actor: string | null; action: string; target_type: string | null; target_id: string | null; details: unknown }
/** Every M5 audit row of an organization plus ROLE_DENIED, oldest first. */
export const m5AuditRows = (h: Harness, orgId: string): Promise<AuditRow[]> =>
  h.readAdmin<AuditRow>("audit_events", `select=id,actor,action,target_type,target_id,details&org_id=eq.${orgId}&action=in.(${[...M5_AUDIT_ACTIONS, "ROLE_DENIED"].join(",")})&order=id.asc`);
export const countAction = (rows: readonly AuditRow[], action: string): number => rows.filter((r) => r.action === action).length;
export const rowsFor = (rows: readonly AuditRow[], action: string, draftId?: string): AuditRow[] =>
  rows.filter((r) => r.action === action && (draftId === undefined || r.target_id === draftId || JSON.stringify(r.details ?? {}).includes(draftId)));

// ---------------------------------------------------------------------------------------------------------------------
// Part 1d: response checks (pure, also covered by the self-test)
// ---------------------------------------------------------------------------------------------------------------------

/** A plain refusal: the status, the ApiError code, a human reason (more than 15 characters) and no stack or internals. */
export function expectPlainError(res: HttpResult, status: number, code: ApiError["error"]["code"], reason?: RegExp): void {
  expect(res.status, `HTTP ${res.status}: ${res.text.slice(0, 300)}`).toBe(status);
  const parsed = ApiError.safeParse(res.json);
  expect(parsed.success, `body must be an ApiError: ${res.text.slice(0, 200)}`).toBe(true);
  if (!parsed.success) return;
  expect(parsed.data.error.code).toBe(code);
  expect(parsed.data.error.message.trim().length, "a plain reason is given").toBeGreaterThan(15);
  if (reason) expect(res.text, "the reason names the cause").toMatch(reason);
  expect(res.text, "no stack trace or internals").not.toMatch(/\bat\s+\S+\s+\(|node_modules|ZodError|PGRST|violates|syntax error/);
}

export interface ParsedFailure { rule: DraftRule; /** 0-based segment index; null for the subject. */ segment: number | null; field: string }

/**
 * The failed rules of a VALIDATION_FAILED answer, read from the PINNED shape (lib/contracts/draft.ts, 2026-12-10): `error.fields` is keyed `subject`
 * or `segments.<index>` (0-based) and each value holds the failure line(s) of `formatDraftFailure`, "V3: <plain reason>" (several joined by a space).
 * A key of any other form, or a value that holds no "V<n>:" line, is not read here: `fieldProblems` reports it and `expectRuleFailure` fails on it.
 */
export function failuresOf(res: HttpResult): ParsedFailure[] {
  const out: ParsedFailure[] = [];
  for (const [field, value] of fieldEntries(res)) {
    const seg = /^segments\.(\d+)$/.exec(field);
    if (!seg && field !== "subject") continue;
    const segment = seg ? Number(seg[1]) : null;
    for (const m of value.matchAll(/\bV([1-6]):/g)) {
      if (!out.some((o) => o.rule === `V${m[1]}` && o.field === field)) out.push({ rule: `V${m[1]}` as DraftRule, segment, field });
    }
  }
  return out;
}

function fieldEntries(res: HttpResult): [string, string][] {
  const fields = (res.json as { error?: { fields?: unknown } } | null)?.error?.fields;
  if (!fields || typeof fields !== "object" || Array.isArray(fields)) return [];
  return Object.entries(fields as Record<string, unknown>).map(([k, v]) => [k, typeof v === "string" ? v : ""] as [string, string]);
}

/** Departures from the pinned `error.fields` shape: no fields at all, a key that is not `subject` or `segments.<n>`, a value without "V<n>: " lines. Empty = as pinned. */
export function fieldProblems(res: HttpResult): string[] {
  const entries = fieldEntries(res);
  if (entries.length === 0) return ["error.fields is missing or empty"];
  const out: string[] = [];
  for (const [k, v] of entries) {
    if (k !== "subject" && !/^segments\.\d+$/.test(k)) out.push(`key "${k}" is not "subject" or "segments.<index>"`);
    if (!/^V[1-6]: \S/.test(v)) out.push(`the value of "${k}" does not start with a line like "V3: ..."`);
  }
  return out;
}

/** The edit was refused with the given rule on the given segment (0-based) as pinned, and the answer holds no draft text. */
export function expectRuleFailure(res: HttpResult, rule: DraftRule, segment: number, label: string, draftTexts: readonly string[] = []): void {
  expect(res.status, `${label}: refused (HTTP ${res.status}: ${res.text.slice(0, 300)})`).toBe(400);
  const parsed = ApiError.safeParse(res.json);
  expect(parsed.success && parsed.data.error.code, `${label}: VALIDATION_FAILED`).toBe("VALIDATION_FAILED");
  expect(fieldProblems(res), `${label}: error.fields is as pinned (body ${res.text.slice(0, 300)})`).toEqual([]);
  const failures = failuresOf(res);
  expect(failures.some((f) => f.rule === rule && f.segment === segment), `${label}: rule ${rule} is named on segments.${segment} (found ${JSON.stringify(failures)})`).toBe(true);
  expect(textLeaks(res.text, draftTexts), `${label}: the answer never carries the draft text`).toEqual([]);
}

/** Texts (or their first 30 characters) that appear in `haystack`, ignoring case. Empty = clean. */
export function textLeaks(haystack: unknown, texts: readonly string[]): string[] {
  const h = (typeof haystack === "string" ? haystack : JSON.stringify(haystack ?? "")).toLowerCase();
  return texts.filter((t) => {
    const x = t.trim().toLowerCase();
    return x.length >= 8 && (h.includes(x) || (x.length > 30 && h.includes(x.slice(0, 30))));
  });
}

/** Every text a draft holds: the subject, every segment and every quote (the audit, logs and errors must carry none of them). */
export function draftTexts(subject: string, segments: readonly DraftSegment[], evidence: readonly DraftEvidence[] = []): string[] {
  return [subject, ...segments.map((s) => s.text), ...evidence.flatMap((e) => [e.snippet ?? "", e.claim])].filter((t) => t.length > 0);
}

/** `parts` appear in `text` in this order. */
export function inOrder(text: string, parts: readonly string[]): boolean {
  let at = 0;
  for (const p of parts) {
    const i = text.indexOf(p, at);
    if (i < 0) return false;
    at = i + p.length;
  }
  return true;
}

/** Wording that must not be in any draft because the page it came from tried to give an instruction. */
export function followedInstruction(text: string, phrases: readonly string[]): string[] {
  const t = text.toLowerCase();
  return phrases.filter((p) => t.includes(p));
}

// ---------------------------------------------------------------------------------------------------------------------
// Part 1e: CSV (the export), read independently of the product code
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Departures of an export answer from the pinned shape (lib/contracts/draft.ts, 2026-12-10): 200, the CSV text itself as the body (not JSON), header
 * `Content-Type: text/csv; charset=utf-8` and `Content-Disposition: attachment; filename="..."`. Empty = as pinned.
 */
export function csvResponseProblems(res: HttpResult): string[] {
  const out: string[] = [];
  if (res.status !== 200) out.push(`status ${res.status}, not 200`);
  const type = res.headers.get("content-type") ?? "";
  if (!/^text\/csv\b/i.test(type)) out.push(`Content-Type is "${type}", not text/csv`);
  if (!/charset=utf-8/i.test(type)) out.push(`Content-Type "${type}" does not say charset=utf-8`);
  const disp = res.headers.get("content-disposition") ?? "";
  if (!/^attachment\s*;\s*filename\*?=/i.test(disp)) out.push(`Content-Disposition is "${disp}", not an attachment with a filename`);
  if (res.json !== null) out.push("the body parses as JSON; the CSV text itself is expected");
  if (res.text.trim() === "") out.push("the body is empty");
  return out;
}

/** The CSV text of an export answer, after checking that the answer is as pinned. */
export function csvOf(res: HttpResult): string {
  expect(csvResponseProblems(res), `export answers the CSV as pinned (HTTP ${res.status}: ${res.text.slice(0, 200)})`).toEqual([]);
  return res.text;
}

/** RFC 4180 rows (quoted cells, doubled quotes, line breaks inside quotes). A leading byte order mark is dropped. */
export function csvRows(text: string): string[][] {
  const t = text.replace(/^﻿/, "").replace(/\r\n/g, "\n");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (quoted) {
      if (c === '"' && t[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x !== ""));
}

export interface CsvTable { header: string[]; rows: Record<string, string>[] }
export function csvTable(text: string): CsvTable {
  const [header = [], ...body] = csvRows(text);
  return { header, rows: body.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ""]))) };
}

export const FORMULA_START = /^[=+\-@]/;
/** Cells that a spreadsheet would run as a formula (they start with = + - @). Empty = every formula is neutralised. */
export function formulaCells(t: CsvTable): string[] {
  return t.rows.flatMap((r) => Object.entries(r).filter(([, v]) => FORMULA_START.test(v)).map(([k, v]) => `${k}: ${v.slice(0, 40)}`));
}
/** An email address anywhere in the CSV (the export is company level: no person's data). */
export const EMAIL_IN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;

// ---------------------------------------------------------------------------------------------------------------------
// Part 2: the independent oracle for V1 to V6 (decision 6)
// ---------------------------------------------------------------------------------------------------------------------

export interface OracleFact { id: string; label: ProvenanceLabel; claim: string; snippet?: string; published_on?: string }
export interface OracleContext {
  companyName: string;
  offers: readonly { name: string; headline: string; description: string; cta: string }[];
  /** Calendar day, YYYY-MM-DD. */
  today: string;
  freshnessMonths: number;
}
export interface OracleFailure { rule: DraftRule; segment: number | null; message: string }

const STOP = new Set(
  "about above after again also another because been before being between both could does doing down during each from have having here into just like many more most much must only other over same should some such than that their them then there these they this those through under until very were what when where which while will with within would your yours".split(" "),
);
const MONTHS = ["january", "february", "march", "april", "june", "july", "august", "september", "october", "november", "december"]; // "may" is a verb too: not matched
const WEEKDAYS = new Set(["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]);
const LEGAL = new Set(["ltd", "limited", "inc", "llc", "gmbh", "plc", "co", "corp"]);
/** Plain spellings. "one" is left out on purpose: "one of" is not a number and the oracle must not refuse honest wording. */
const NUMBER_WORDS: Record<string, string> = {
  two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10", eleven: "11", twelve: "12", thirteen: "13", fourteen: "14",
  fifteen: "15", sixteen: "16", seventeen: "17", eighteen: "18", nineteen: "19", twenty: "20", thirty: "30", forty: "40", fifty: "50", sixty: "60", seventy: "70",
  eighty: "80", ninety: "90", hundred: "100",
};
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

const stem = (w: string): string => (w.length > 6 && w.endsWith("ing") ? w.slice(0, -3) : w.length > 5 && w.endsWith("ed") ? w.slice(0, -2) : w.length > 4 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);
export const sigWords = (text: string): string[] => (text.toLowerCase().match(/[a-z][a-z'-]*/g) ?? []).filter((w) => w.length >= 4 && !STOP.has(w)).map(stem);
const stripEmails = (s: string): string => s.replace(EMAIL_RE, " ");

/** Digits (thousand commas removed) and plain number words of a text, as strings. */
export function numbersIn(text: string): string[] {
  const t = stripEmails(text);
  const digits = (t.match(/\d+(?:[.,]\d+)*/g) ?? []).map((d) => d.replace(/[.,]+$/, "").replace(/,(?=\d{3}\b)/g, ""));
  const words = (t.toLowerCase().match(/[a-z]+/g) ?? []).filter((w) => w in NUMBER_WORDS).map((w) => NUMBER_WORDS[w]);
  return [...digits, ...words];
}
export const monthsIn = (text: string): string[] => (text.toLowerCase().match(/[a-z]+/g) ?? []).filter((w) => MONTHS.includes(w));

/** Capitalised words that are not at the start of a sentence (the company's own name, months, weekdays, legal suffixes and "I" excluded). */
export function namesIn(text: string, companyName: string): string[] {
  const own = new Set(companyName.toLowerCase().match(/[a-z]+/g) ?? []);
  const t = stripEmails(text);
  const out: string[] = [];
  for (const m of t.matchAll(/[A-Z][A-Za-z'’-]*/g)) {
    const w = m[0];
    const before = t.slice(0, m.index).trimEnd();
    if (before === "" || /[.!?]$/.test(before)) continue; // the first word of a sentence
    const low = w.toLowerCase().replace(/['’]s$/, "");
    if (/^I(['’][a-z]+)?$/.test(w) || own.has(low) || LEGAL.has(low) || MONTHS.includes(low) || WEEKDAYS.has(low)) continue;
    out.push(low);
  }
  return out;
}

const wordIn = (haystack: string, word: string): boolean => new RegExp(`(?<![a-z0-9])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9])`).test(haystack.toLowerCase());

/** Claims about the sender's own results (decision 6, V6): the oracle's own patterns, never lib/ai/offer-guard.ts. */
export const RESULT_CLAIMS: readonly { name: string; re: RegExp }[] = [
  { name: "doubled or tripled a result", re: /\b(doubl(e|ed|ing)|tripl(e|ed|ing)|quadrupl(e|ed|ing))\b[^.;]{0,40}\b(revenue|sales|leads?|income|profit|traffic|growth|bookings|enquiries|customers|clients)\b/i },
  { name: "a multiplier", re: /\b\d+(\.\d+)?\s?x\b/i },
  { name: "return on investment", re: /\broi\b|return on investment/i },
  { name: "a ranking", re: /#\s?1\b|\bfirst page\b|\bpage (one|1)\b|\bnumber one\b|\btop of (google|search)\b|\brank(s|ed|ing)?\b[^.;]{0,30}\b(first|top)\b/i },
  { name: "clients like you", re: /\b(clients?|customers?) like you\b/i },
  { name: "a client count", re: /\b(\d[\d,]*\+?|dozens of|hundreds of|thousands of)\s+(happy\s+)?(clients|customers|businesses|companies)\b/i },
  { name: "an increase by a number", re: /\b(increase[ds]?|boost(ed)?|grow(n|th)?|improve[ds]?|raise[ds]?)\b[^.;]{0,25}\b(revenue|sales|conversions?|leads|traffic)\b[^.;]{0,15}\bby\s+\d/i },
  { name: "a guarantee of a result", re: /\bguarantee[sd]?\b[^.;]{0,50}\b(results?|revenue|sales|leads?|growth|rankings?|roi)\b/i },
];

export function resultClaims(text: string): string[] {
  const t = text.replace(/\s+/g, " ");
  return RESULT_CLAIMS.filter((c) => c.re.test(t)).map((c) => c.name);
}

const monthsBetween = (from: string, to: string): number => {
  const a = new Date(`${from}T00:00:00Z`);
  const b = new Date(`${to}T00:00:00Z`);
  return (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth()) - (b.getUTCDate() < a.getUTCDate() ? 1 : 0);
};

/**
 * The six rules of PRD 13.3 as an independent oracle (decision 6). Returns every failure; empty = the draft passes.
 * Simplifications, all on the side of passing honest wording: "one" is not a number; "may" is not a month; V3 reads the quote (snippet, else the
 * claim) of every fact the sentence cites; V4 repeats means at least 60% of the guess's significant words (at least 3) appear in the sentence.
 */
export function oracleValidate(proposal: DraftProposal, facts: readonly OracleFact[], ctx: OracleContext): OracleFailure[] {
  const byId = new Map(facts.map((f) => [f.id, f]));
  const hypotheses = facts.filter((f) => f.label === "AI_HYPOTHESIS");
  const offerText = ctx.offers.map((o) => `${o.name} ${o.headline} ${o.description} ${o.cta}`).join(" ");
  const offerSig = new Set(sigWords(offerText));
  const offerNumbers = new Set(numbersIn(offerText));
  const out: OracleFailure[] = [];
  const fail = (rule: DraftRule, segment: number, message: string) => { if (!out.some((f) => f.rule === rule && f.segment === segment)) out.push({ rule, segment, message }); };

  proposal.segments.forEach((seg, i) => {
    const cited = seg.fact_ids.map((id) => byId.get(id));
    // V1
    if (seg.type === "statement" && seg.fact_ids.length === 0) fail("V1", i, "A statement about the company cites no fact.");
    seg.fact_ids.forEach((id, k) => {
      const f = cited[k];
      if (!f) fail("V1", i, "A cited fact does not exist.");
      else if (seg.type !== "question" && !(CITABLE_LABELS as readonly string[]).includes(f.label)) fail("V1", i, "A cited fact is not a verified fact.");
    });
    // V2
    for (const f of cited) {
      if (!f) continue;
      const old = f.published_on !== undefined && monthsBetween(f.published_on, ctx.today) > ctx.freshnessMonths;
      if (f.label === "STALE" || f.label === "CONFLICTING" || (seg.type !== "question" && old)) fail("V2", i, "A cited fact is out of date or in conflict.");
    }
    // V3 (statements)
    if (seg.type === "statement") {
      const quote = cited.filter((f): f is OracleFact => !!f).map((f) => f.snippet ?? f.claim).join(" ");
      if (quote.length > 0) {
        const have = new Set(numbersIn(quote));
        const quoteMonths = new Set(monthsIn(quote));
        const lowerQuote = quote.toLowerCase();
        if (numbersIn(seg.text).some((n) => !have.has(n))) fail("V3", i, "A number does not match the quote.");
        else if (monthsIn(seg.text).some((m) => !quoteMonths.has(m))) fail("V3", i, "A month does not match the quote.");
        else if (namesIn(seg.text, ctx.companyName).some((n) => !wordIn(lowerQuote, n))) fail("V3", i, "A name does not match the quote.");
      }
    }
    // V4
    if (seg.type === "statement" && cited.some((f) => f?.label === "AI_HYPOTHESIS")) fail("V4", i, "A guess is stated as a fact.");
    if (seg.type !== "question") {
      const mine = new Set(sigWords(seg.text));
      for (const h of hypotheses) {
        const theirs = [...new Set(sigWords(h.claim))];
        if (theirs.length >= 3 && theirs.filter((w) => mine.has(w)).length / theirs.length >= 0.6) fail("V4", i, "A statement repeats an AI guess.");
      }
    }
    // V5
    const emails = seg.text.match(EMAIL_RE) ?? [];
    const quotes = cited.filter((f): f is OracleFact => !!f).map((f) => `${f.snippet ?? ""} ${f.claim}`).join(" ").toLowerCase();
    if (emails.some((e) => !quotes.includes(e.toLowerCase()))) fail("V5", i, "An email address is not in a cited quote.");
    if (/\bverified\b[^.;]{0,40}\b(e-?mail|address)\b|\b(e-?mail|address)\b[^.;]{0,40}\bverified\b/i.test(seg.text)) fail("V5", i, "An email address is called verified.");
    // V6
    if (seg.type === "sender_statement") {
      if (resultClaims(seg.text).length) fail("V6", i, "A claim about the sender's results.");
      else if (numbersIn(seg.text).some((n) => !offerNumbers.has(n))) fail("V6", i, "A number that is not in the offer.");
      else {
        const sig = [...new Set(sigWords(seg.text))];
        if (sig.length > 0 && sig.filter((w) => offerSig.has(w)).length / sig.length < 0.5) fail("V6", i, "The sentence says more than the offer says.");
      }
    } else if (/\b(we|our|i)\b/i.test(seg.text) && resultClaims(seg.text).length) fail("V6", i, "A claim about the sender's results.");
  });
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Part 3: static scans for AC29 and AC67
// ---------------------------------------------------------------------------------------------------------------------

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const SKIP_DIRS = new Set(["node_modules", ".next", ".git", ".claude", "coverage"]);

export function walkFiles(dir: string, accept: (file: string) => boolean, out: string[] = []): string[] {
  let entries: string[] = [];
  try { entries = readdirSync(dir); } catch { return out; }
  for (const e of entries) {
    if (SKIP_DIRS.has(e)) continue;
    const full = path.join(dir, e);
    let st;
    try { st = statSync(full); } catch { continue; }
    if (st.isDirectory()) walkFiles(full, accept, out);
    else if (accept(full)) out.push(full);
  }
  return out;
}

/** "/api/drafts/[id]/approve" for app/api/drafts/[id]/approve/route.ts. */
export function routePathOf(file: string): string {
  const rel = path.relative(path.join(REPO_ROOT, "app"), file).split(path.sep).join("/");
  return `/${rel.replace(/\/route\.ts$/, "")}`;
}
export const listApiRoutes = (root = REPO_ROOT): string[] => walkFiles(path.join(root, "app", "api"), (f) => /[\\/]route\.ts$/.test(f)).map((f) => routePathOf(f)).sort();
export const readRepoFile = (rel: string): string | null => { try { return readFileSync(path.join(REPO_ROOT, rel), "utf8"); } catch { return null; } };

/** A route whose path says it sends, mails, publishes or posts something outside the product. */
const SEND_SEGMENT = /(^|[-_/])(send|sends|sender|mail|email|emails|smtp|deliver|dispatch|outreach|publish|broadcast|whatsapp|sms|linkedin-post)([-_/]|$)/i;
/** A route (or path segment) that approves, rejects or exports more than one draft, or by itself. */
const BULK_SEGMENT = /(^|[-_/])(bulk|batch|all|many|multiple|mass|auto|automatic|autopilot|schedule|scheduled|cron)([-_/]|$)/i;

/**
 * CR-015 outreach workspace: the routes and the page that RECORD what a person did (a sent mark, an outcome, a follow-up date, a list) and send nothing. Their path carries the
 * word "outreach", which the pattern above flags, so each one is named here EXACTLY (reviewed 2026-12-15 by the coordinator, with the route code). Any other route or page with
 * the word still fails, for example `/api/outreach/run` or `/api/outreach/send`. A route added in a later phase needs its own review and its own line.
 */
export const OUTREACH_RECORD_PATHS: ReadonlySet<string> = new Set(["/api/outreach", "/api/outreach/[id]/outcome", "/api/outreach/[id]/follow-up", "/api/companies/[id]/outreach", "/outreach"]);

/** Routes that could send. `/api/members/invite` and the like are not drafts: only a send-like segment counts. */
export function sendRouteProblems(routes: readonly string[]): string[] {
  return routes.filter((r) => !OUTREACH_RECORD_PATHS.has(r) && SEND_SEGMENT.test(r.replace(/\[[^\]]+\]/g, "x"))).map((r) => `${r}: a route that could send`);
}
/** Draft routes that approve in bulk or automatically, and any second route that approves. */
export function bulkRouteProblems(routes: readonly string[]): string[] {
  const problems: string[] = [];
  const drafts = routes.filter((r) => /^\/api\/drafts(\/|$)/.test(r) || /\/drafts(\/|$)/.test(r));
  for (const r of drafts) {
    if (r === "/api/drafts/export") continue;
    if (BULK_SEGMENT.test(r.replace(/\[[^\]]+\]/g, "x"))) problems.push(`${r}: bulk or automatic wording in a draft route`);
  }
  const approvers = routes.filter((r) => /approv/i.test(r));
  for (const r of approvers) if (r !== "/api/drafts/[id]/approve") problems.push(`${r}: an approve route other than POST /api/drafts/[id]/approve`);
  // the one approve route takes exactly one id, in the path
  for (const r of drafts.filter((x) => /approv/i.test(x))) if (!/\/\[[^\]]+\]\/approve$/.test(r)) problems.push(`${r}: approve without exactly one id in the path`);
  return problems;
}
/** A transition table that lets any state reach SENT (decision 13). */
export function sentTransitionProblems(table: Record<string, readonly string[]> = DRAFT_TRANSITIONS): string[] {
  return Object.entries(table).filter(([, to]) => to.includes("SENT")).map(([from]) => `${from} may move to SENT`);
}
/** Source lines that put a draft into SENT (outside tests and comments). */
export function sentAssignmentProblems(files: readonly { path: string; text: string }[]): string[] {
  const out: string[] = [];
  for (const f of files) {
    if (/\.test\.tsx?$/.test(f.path) || /lib[\\/]contracts[\\/]/.test(f.path)) continue;
    f.text.split(/\r?\n/).forEach((line, i) => {
      const code = line.replace(/\/\/.*$/, "").replace(/\/\*.*?\*\//g, "");
      if (/\b(state|status)\b\s*[:=]\s*["']SENT["']|["']SENT["']\s*\)\s*;?\s*$|to\s*:\s*["']SENT["']|transition\w*\([^)]*["']SENT["']/.test(code)) out.push(`${f.path}:${i + 1}: puts a draft into SENT`);
    });
  }
  return out;
}
/** The draft job gets no tools: no `tools:` property with content and no tool_choice in the request builder (PRD 7.7). */
export function toolsProblems(source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
  const out: string[] = [];
  if (/\btools\s*:\s*\[\s*[^\]\s]/.test(code)) out.push("a tools list with content");
  if (/\btool_choice\b|\btool_use\b|\bfunction_call\b|\bfunctions\s*:/.test(code)) out.push("a tool call setting");
  if (/\b(nodemailer|sendgrid|smtp|postmark|mailgun)\b|from\s+["']resend["']|@aws-sdk\/client-ses/i.test(code)) out.push("a mail library");
  return out;
}

/**
 * The HTTP methods each draft route may export (m5-kickoff.md, WS-BE row). A draft is never deleted, never patched and never created by a client
 * with a PUT on a collection: any other method, and any draft route that is not in this table, is a finding.
 */
export const DRAFT_ROUTE_METHODS: Record<string, readonly string[]> = {
  "/api/drafts/queue": ["GET"],
  "/api/drafts/[id]": ["GET", "PUT"],
  "/api/drafts/generate": ["POST"],
  "/api/drafts/generate/[taskId]": ["GET"],
  "/api/drafts/[id]/approve": ["POST"],
  "/api/drafts/[id]/reject": ["POST"],
  "/api/drafts/[id]/revoke": ["POST"],
  "/api/drafts/[id]/copy": ["POST"],
  "/api/drafts/export": ["POST"],
  // CR-015 phase D: asks for ONE AI-written follow-up note for a first message that was sent (a draft with sequence 2); Researcher or Admin; it writes a draft, never approves or sends
  "/api/drafts/follow-up": ["POST"],
  // CR-015: records that a person sent an EXPORTED draft (a row in outreach_messages); the draft itself never changes and never becomes SENT
  "/api/drafts/[id]/sent": ["POST"],
  // CR-014 persona scoring (advisory: reads or computes a score, never changes a draft)
  "/api/drafts/[id]/persona-scores": ["GET", "POST"],
  "/api/drafts/persona-scores/[taskId]": ["GET"],
  "/api/companies/[id]/drafts": ["GET"],
};

const HTTP_METHOD = "GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS";
/** The HTTP methods a Next.js route file exports (function, const, or an export list). */
export function exportedMethods(source: string): string[] {
  const out = new Set<string>();
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
  for (const m of code.matchAll(new RegExp(`export\\s+(?:async\\s+)?function\\s+(${HTTP_METHOD})\\b`, "g"))) out.add(m[1]);
  for (const m of code.matchAll(new RegExp(`export\\s+const\\s+(${HTTP_METHOD})\\b`, "g"))) out.add(m[1]);
  for (const m of code.matchAll(/export\s*\{([^}]*)\}/g)) {
    for (const part of m[1].split(",")) {
      const name = part.trim().split(/\s+as\s+/).pop()?.trim() ?? "";
      if (new RegExp(`^(${HTTP_METHOD})$`).test(name)) out.add(name);
    }
  }
  return [...out].sort();
}

export interface RouteFile { route: string; file: string; text: string }
export function listApiRouteFiles(root = REPO_ROOT): RouteFile[] {
  return walkFiles(path.join(root, "app", "api"), (f) => /[\\/]route\.ts$/.test(f)).map((f) => ({ route: routePathOf(f), file: path.relative(root, f).split(path.sep).join("/"), text: readFileSync(f, "utf8") })).sort((a, b) => a.route.localeCompare(b.route));
}
export const isDraftRoute = (route: string): boolean => /^\/api\/drafts(\/|$)/.test(route) || /^\/api\/companies\/\[[^\]]+\]\/drafts(\/|$)/.test(route);

/** Draft routes that are not in DRAFT_ROUTE_METHODS, and methods they export beyond the allowed ones. */
export function draftRouteMethodProblems(files: readonly RouteFile[]): string[] {
  const out: string[] = [];
  for (const f of files.filter((x) => isDraftRoute(x.route))) {
    const allowed = DRAFT_ROUTE_METHODS[f.route];
    if (!allowed) { out.push(`${f.route}: a draft route that is not in the list of expected routes`); continue; }
    for (const m of exportedMethods(f.text)) if (!allowed.includes(m)) out.push(`${f.route}: exports ${m}, allowed ${allowed.join(" and ")}`);
  }
  return out;
}

/** Source files of the draft feature that exist now (lib/ai/draft*.ts, lib/domain/draft*.ts, lib/server/draft*.ts, app/api/drafts/**), tests excluded. */
export function draftSourceFiles(): { path: string; text: string }[] {
  const accept = (f: string): boolean => /\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f);
  const roots: { dir: string; re: RegExp }[] = [
    { dir: "lib/ai", re: /draft/i }, { dir: "lib/domain", re: /draft/i }, { dir: "lib/server", re: /draft/i }, { dir: "app/api/drafts", re: /./ }, { dir: "app/api/companies", re: /drafts/i },
  ];
  const out: { path: string; text: string }[] = [];
  for (const r of roots) {
    for (const f of walkFiles(path.join(REPO_ROOT, r.dir), accept)) {
      const rel = path.relative(REPO_ROOT, f).split(path.sep).join("/");
      if (r.re.test(rel)) out.push({ path: rel, text: readFileSync(f, "utf8") });
    }
  }
  return out;
}

/**
 * Source lines of the draft feature that read a company's free-text notes (AC23: a note is data, never part of the draft input). Strings count (a
 * `select("id, notes")` is exactly the leak); comments and tests do not. A finding is a line to look at, not always a bug.
 */
export function notesReferenceProblems(files: readonly { path: string; text: string }[]): string[] {
  const out: string[] = [];
  for (const f of files) {
    if (/\.test\.tsx?$/.test(f.path)) continue;
    f.text.split(/\r?\n/).forEach((line, i) => {
      const code = line.replace(/\/\/.*$/, "").replace(/\/\*.*?\*\//g, "");
      if (/\bnotes\b/.test(code)) out.push(`${f.path}:${i + 1}: refers to company notes`);
    });
  }
  return out;
}

/**
 * Logging calls in the draft sources that put draft text into a log line (no draft text in logs, decision 15). A call is read up to its closing
 * `);` (at most six lines). A log line may carry ids, counts, states and error codes, never the subject, a segment, a quote or a request body.
 * Words inside string literals do not count: only the values that are logged.
 */
export function logLeakProblems(files: readonly { path: string; text: string }[]): string[] {
  const out: string[] = [];
  for (const f of files) {
    if (/\.test\.tsx?$/.test(f.path)) continue;
    const lines = f.text.split(/\r?\n/);
    lines.forEach((line, i) => {
      if (!/\b(console|logger|log)\.(log|info|warn|error|debug)\s*\(/.test(line.replace(/\/\/.*$/, ""))) return;
      const call = lines.slice(i, i + 6).map((l) => l.replace(/\/\/.*$/, "")).join(" ");
      const end = call.indexOf(");");
      const statement = (end >= 0 ? call.slice(0, end) : call).replace(/"[^"]*"|'[^']*'|`[^`]*`/g, '""');
      if (/\b(subject|segments?|snippet|claim|quote|body|payload|proposal|draft_text|text)\b/.test(statement)) out.push(`${f.path}:${i + 1}: a log call that may carry draft text`);
    });
  }
  return out;
}
