import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setupServer } from "msw/node";
import { http, HttpResponse } from "msw";
import { DRAFT_CSV_COLUMNS, DRAFT_FOOTER_REMINDER } from "@/lib/contracts/draft";
import type { Role } from "@/lib/contracts/status";
import { ApiClientError, setApiBaseUrl } from "./api";
import { draftsApi } from "./api-m5";
import { approveRequest, reasonsFromError } from "./approvals";
import { generateDraftAndWait, pendingDraftTask, resumeDraftTask } from "./drafts-generate";
import { createHandlers } from "./mocks/handlers";
import { CONSENT_REFUSAL, csvCell, NEWER_VERSION, seedM5, WRITE_REFUSAL } from "./mocks/drafts";
import { createMockDb } from "./mocks/state";

const db = createMockDb({ signedIn: true });
const server = setupServer(...createHandlers(db));

beforeAll(() => {
  setApiBaseUrl("http://localhost:3000");
  server.listen({ onUnhandledRequest: "error" });
});
afterEach(() => {
  server.resetHandlers();
  vi.unstubAllGlobals();
});
afterAll(() => server.close());
beforeEach(() => {
  Object.assign(db, createMockDb({ signedIn: true, roles: ["admin"] satisfies Role[] }));
  seedM5(db, "approvals");
});

const company = (part: string) => {
  const c = db.companies.find((x) => x.domain.includes(part));
  if (!c) throw new Error(`no sample company for ${part}`);
  return c;
};
const versions = async (part: string) => (await draftsApi.getCompanyDrafts(company(part).id)).drafts;
const newest = async (part: string) => (await versions(part))[0];
const viewOf = async (part: string) => draftsApi.getDraft((await newest(part)).id);
const asReviewer = () => void (db.roles = ["reviewer"]);
const asResearcher = () => void (db.roles = ["researcher"]);

async function failure(p: Promise<unknown>): Promise<ApiClientError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ApiClientError) return e;
    throw e;
  }
  throw new Error("expected the call to fail");
}

/** A tiny in-memory sessionStorage, as the browser has it. */
function stubStorage() {
  const store = new Map<string, string>();
  vi.stubGlobal("sessionStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
  return store;
}

describe("the approval queue (AC26)", () => {
  it("lists only the newest version of each draft that is waiting, with its flags and counts", async () => {
    const q = await draftsApi.getQueue();
    expect(q.items.map((i) => i.company_name).sort()).toEqual(["Dunmore Cold Storage", "Falke Logistik GmbH", "Lumen Wholesale", "Northwind Logistics"]);
    // Northwind's version 1 was rejected: only version 2 is waiting. Approved, exported and "needs a person" drafts are not in the queue.
    expect(q.items.find((i) => i.company_name === "Northwind Logistics")?.version).toBe(2);
    expect(q.items.every((i) => i.state === "DRAFT_READY")).toBe(true);
    expect(q.counts).toEqual({ all: 4, warnings: 2, de: 1 });
    const flags = Object.fromEntries(q.items.map((i) => [i.company_name, i.flags]));
    expect(flags["Lumen Wholesale"]).toEqual(["WARNINGS", "INJECTION"]);
    expect(flags["Falke Logistik GmbH"]).toEqual(["DE_CONSENT"]);
    expect(flags["Northwind Logistics"]).toEqual([]);
  });

  it("every role may read it (a Researcher sees the queue, read only)", async () => {
    asResearcher();
    expect((await draftsApi.getQueue()).items).toHaveLength(4);
  });

  it("an empty queue is an empty list, not an error", async () => {
    Object.assign(db, createMockDb({ signedIn: true }));
    seedM5(db, "approvals-empty");
    expect(await draftsApi.getQueue()).toEqual({ items: [], counts: { all: 0, warnings: 0, de: 0 } });
  });

  it("a signed-out visitor gets 401", async () => {
    db.signedIn = false;
    const e = await failure(draftsApi.getQueue());
    expect([e.status, e.code]).toEqual([401, "UNAUTHENTICATED"]);
  });
});

describe("the approval view (AC28, AC63)", () => {
  it("carries the message sentence by sentence, each with its evidence, and the server's footer reminder", async () => {
    const v = await viewOf("northwind");
    expect(v.version).toBe(2);
    expect(v.footer).toBe(DRAFT_FOOTER_REMINDER);
    expect(v.segments.length).toBeGreaterThan(1);
    const statements = v.segments.filter((s) => s.type === "statement");
    expect(statements.length).toBeGreaterThan(0);
    for (const s of statements) {
      expect(s.evidence.length).toBeGreaterThan(0);
      for (const ev of s.evidence) expect(ev).toMatchObject({ fact_id: expect.any(String), label: "VERIFIED_SOURCE", snippet: expect.any(String), source_url: expect.stringMatching(/^https?:\/\//), retrieved_at: expect.any(String) });
    }
    expect(v.can).toMatchObject({ approve: true, reject: true, edit: true, revoke: false });
  });

  it("an older version cannot be acted on: every button is off", async () => {
    const [, older] = await versions("northwind");
    const v = await draftsApi.getDraft(older.id);
    expect(v.version).toBe(1);
    expect(Object.values(v.can).every((x) => x === false)).toBe(true);
  });

  it("a Researcher can read a draft but every action is off", async () => {
    asResearcher();
    const v = await viewOf("northwind");
    expect(Object.values(v.can).every((x) => x === false)).toBe(true);
  });

  it("warnings: instruction-like text, Germany, self-approval, research updated", async () => {
    expect((await viewOf("lumen")).warnings).toContain("INJECTION_TEXT_DETECTED");
    const de = await viewOf("falke");
    expect(de.warnings).toContain("DE_CONSENT_REQUIRED");
    expect(de.consent_required).toBe(true);
    const own = await viewOf("dunmore");
    expect(own.requested_by_you).toBe(true);
    expect(own.warnings).toEqual(expect.arrayContaining(["SELF_APPROVAL", "RESEARCH_UPDATED"]));
    asResearcher();
    expect((await viewOf("dunmore")).warnings).not.toContain("SELF_APPROVAL"); // a Researcher cannot approve, so there is nothing to warn about
  });

  it("a hold on the company turns Approve off and says so", async () => {
    company("northwind").status = "ON_HOLD";
    const v = await viewOf("northwind");
    expect(v.warnings).toContain("COMPANY_ON_HOLD");
    expect(v.can.approve).toBe(false);
    expect((await failure(draftsApi.approve(v.id))).message).toMatch(/on hold/);
  });

  it("a draft that failed its checks twice needs a person: not ready, no actions", async () => {
    const v = await viewOf("guess");
    expect(v.state).toBe("NEEDS_RESOLUTION");
    expect(v.validation?.passed).toBe(false);
    expect(v.validation?.failures.length).toBeGreaterThan(0);
    expect(Object.values(v.can).every((x) => x === false)).toBe(true);
    expect((await draftsApi.getQueue()).items.some((i) => i.company_name === "Guesswork Transport")).toBe(false);
    expect((await failure(draftsApi.approve(v.id))).status).toBe(409);
  });
});

describe("Approve, Germany and permissions (F5, F8)", () => {
  it("Germany: Approve without the confirmation is refused with the plain reason and nothing changes", async () => {
    const id = (await newest("falke")).id;
    const e = await failure(draftsApi.approve(id));
    expect([e.status, e.code, e.message]).toEqual([409, "CONFLICT", CONSENT_REFUSAL]);
    expect((await draftsApi.getDraft(id)).state).toBe("DRAFT_READY");
  });

  it("Germany: with the box ticked the request carries consent_confirmed: true and the draft is approved", async () => {
    const view = await viewOf("falke");
    const body = approveRequest(view, true);
    expect(body).toEqual({ consent_confirmed: true });
    const approved = await draftsApi.approve(view.id, body);
    expect(approved.state).toBe("APPROVED");
    expect(approved.consent_confirmed).toBe(true);
    expect(approved.approved_at).not.toBeNull();
  });

  it("a company outside Germany needs no consent", async () => {
    const view = await viewOf("northwind");
    expect(view.consent_required).toBe(false);
    expect((await draftsApi.approve(view.id, approveRequest(view, false))).state).toBe("APPROVED");
  });

  it("F8: a reviewer may approve a draft they asked for", async () => {
    asReviewer();
    const own = await viewOf("dunmore");
    expect(own.requested_by_you).toBe(true);
    expect(own.can.approve).toBe(true);
    expect((await draftsApi.approve(own.id)).state).toBe("APPROVED");
  });

  it("a Researcher gets 403 on every action and nothing changes", async () => {
    asResearcher();
    const id = (await newest("northwind")).id;
    for (const act of [() => draftsApi.approve(id), () => draftsApi.reject(id, { reason: "Not good enough." }), () => draftsApi.revoke(id), () => draftsApi.copy(id, "email"), () => draftsApi.exportCsv([id]), () => draftsApi.edit(id, { subject: "x", segments: [{ type: "question", text: "Hello?", fact_ids: [] }] })]) {
      const e = await failure(act());
      expect([e.status, e.code]).toEqual([403, "FORBIDDEN"]);
    }
    db.roles = ["admin"];
    expect((await draftsApi.getDraft(id)).state).toBe("DRAFT_READY");
  });

  it("only the newest version can be approved: an older one is refused", async () => {
    const [, older] = await versions("northwind");
    const e = await failure(draftsApi.approve(older.id));
    expect([e.status, e.message]).toEqual([409, NEWER_VERSION]);
  });
});

describe("Reject needs a reason", () => {
  it("a reason that is too short is refused and the draft stays in the queue", async () => {
    const id = (await newest("northwind")).id;
    const e = await failure(draftsApi.reject(id, { reason: "no" }));
    expect([e.status, e.code]).toEqual([400, "VALIDATION_FAILED"]);
    expect((await draftsApi.getDraft(id)).state).toBe("DRAFT_READY");
  });

  it("with a reason the draft is rejected and the reason is kept", async () => {
    const id = (await newest("northwind")).id;
    const v = await draftsApi.reject(id, { reason: "Too general." });
    expect([v.state, v.rejection_reason]).toEqual(["REJECTED", "Too general."]);
    expect((await draftsApi.getQueue()).items.some((i) => i.company_name === "Northwind Logistics")).toBe(false);
  });
});

describe("Edit makes a new version; a failed edit saves nothing", () => {
  const base = async () => {
    const v = await viewOf("northwind");
    return { v, segments: v.segments.map((s) => ({ type: s.type, text: s.text, fact_ids: s.fact_ids })) };
  };

  it("saves a new version and keeps the old one as history", async () => {
    const { v, segments } = await base();
    segments[2] = { type: "question", text: "Is the new depot changing your plans for next year?", fact_ids: [] };
    const next = await draftsApi.edit(v.id, { subject: "A question about Leeds", segments });
    expect(next.version).toBe(3);
    expect(next.state).toBe("DRAFT_READY");
    expect(next.subject).toBe("A question about Leeds");
    expect((await versions("northwind")).map((x) => x.version)).toEqual([3, 2, 1]);
    expect((await draftsApi.getDraft(v.id)).can.approve).toBe(false); // version 2 is history now
  });

  it("a statement without a source is refused with the plain reason for that sentence, and nothing is saved", async () => {
    const { v, segments } = await base();
    segments[0] = { type: "statement", text: "You are the biggest depot operator in the north.", fact_ids: [] };
    const e = await failure(draftsApi.edit(v.id, { subject: v.subject, segments }));
    expect([e.status, e.code]).toEqual([400, "VALIDATION_FAILED"]);
    expect(Object.keys(e.fields)).toEqual(["segments.0"]);
    expect(e.fields["segments.0"]).toMatch(/^V1: .*cites no source/);
    expect((await versions("northwind")).map((x) => x.version)).toEqual([2, 1]);
    expect((await draftsApi.getDraft(v.id)).state).toBe("DRAFT_READY");
  });

  it("a number that is not in the quote is refused; a guess cited as a fact is refused; an email address is refused", async () => {
    const { v, segments } = await base();
    const bad = (i: number, text: string, fact_ids: string[]) => failure(draftsApi.edit(v.id, { subject: v.subject, segments: segments.map((s, j) => (j === i ? { type: "statement" as const, text, fact_ids } : s)) }));
    const first = segments[0].fact_ids;
    expect((await bad(0, "You are opening 47 new depots early next year.", first)).fields["segments.0"]).toMatch(/^V3: .*number/i);
    expect((await bad(1, "Write to hr@northwind.example about your careers page.", segments[1].fact_ids)).fields["segments.1"]).toMatch(/^V5: .*email/i);
    expect((await versions("northwind")).map((x) => x.version)).toEqual([2, 1]);
  });

  it("the pinned shape: the failure lines of one sentence share its key, joined by a space, in the contract's 'V<n>: message' format", async () => {
    const { v, segments } = await base();
    // One sentence that fails twice: a number that is not in its quote (V3) and an email address (V5).
    segments[0] = { type: "statement", text: "You are opening 47 new depots and write to hr@northwind.example.", fact_ids: segments[0].fact_ids };
    const e = await failure(draftsApi.edit(v.id, { subject: v.subject, segments }));
    expect(Object.keys(e.fields)).toEqual(["segments.0"]);
    expect(e.fields["segments.0"]).toMatch(/^V3: [\s\S]*number[\s\S]* V5: [\s\S]*email/i);
    const reasons = reasonsFromError(e.message, e.fields);
    expect(reasons.map((r) => r.where)).toEqual(["Sentence 1", "Sentence 1"]);
    expect(reasons.every((r) => !/^V\d:/.test(r.text))).toBe(true);
  });

  it("an answer that is not the new version (a DraftView) is an unexpected response, not a guess; extra fields in a good answer are ignored", async () => {
    const { v, segments } = await base();
    const good = await draftsApi.getDraft(v.id);
    server.use(http.put("*/api/drafts/:id", () => HttpResponse.json({ ok: true })));
    expect((await failure(draftsApi.edit(v.id, { subject: v.subject, segments }))).code).toBe("INVALID_RESPONSE");
    server.use(http.put("*/api/drafts/:id", () => HttpResponse.json({ ...good, version: 3, something_new_on_the_server: 1 })));
    expect((await draftsApi.edit(v.id, { subject: v.subject, segments })).version).toBe(3);
  });
});

describe("Approve, Revoke, Copy (decision 12)", () => {
  it("Revoke takes an approval back before anything was copied", async () => {
    const id = (await newest("northwind")).id;
    await draftsApi.approve(id);
    const v = await draftsApi.revoke(id);
    expect([v.state, v.approved_at]).toEqual(["DRAFT_READY", null]);
  });

  it("the email copy is subject, message and footer; the LinkedIn copy is the message only; the first copy ends revoke", async () => {
    const id = (await newest("northwind")).id;
    const before = await draftsApi.approve(id);
    const message = before.segments.map((s) => s.text).join(" ");

    const linkedin = await draftsApi.copy(id, "linkedin");
    expect(linkedin.text).toBe(message);
    expect(linkedin.text).not.toContain(DRAFT_FOOTER_REMINDER);
    expect(linkedin.draft.state).toBe("EXPORTED");

    const email = await draftsApi.copy(id, "email"); // copying an exported draft again is allowed
    expect(email.text).toBe(`Subject: ${before.subject}\n\n${message}\n\n${DRAFT_FOOTER_REMINDER}`);
    expect(email.draft.state).toBe("EXPORTED");

    const e = await failure(draftsApi.revoke(id));
    expect(e.status).toBe(409);
    expect((await draftsApi.getDraft(id)).state).toBe("EXPORTED");
  });

  it("a draft that was not approved cannot be copied", async () => {
    expect((await failure(draftsApi.copy((await newest("northwind")).id, "email"))).status).toBe(409);
  });

  it("an exported draft stays copyable for a reviewer and shows its copy buttons as on", async () => {
    const v = await viewOf("kestrel");
    expect(v.state).toBe("EXPORTED");
    expect(v.can).toMatchObject({ copy: true, export: true, revoke: false, approve: false });
  });
});

describe("Export CSV", () => {
  it("exports one approved draft with the contract's columns, the footer, and moves it to Exported", async () => {
    const id = (await newest("brightfield-packaging")).id;
    const out = await draftsApi.exportCsv([id]);
    expect(out.filename).toBe("approved-drafts.csv");
    const [header, row] = out.csv.split("\n");
    expect(header).toBe(DRAFT_CSV_COLUMNS.join(","));
    expect(row).toContain("Brightfield Packaging");
    expect(row).toContain(DRAFT_FOOTER_REMINDER.replace(/"/g, '""'));
    expect((await draftsApi.getDraft(id)).state).toBe("EXPORTED");
  });

  it("refuses a draft that is not approved and exports nothing", async () => {
    const id = (await newest("northwind")).id;
    const e = await failure(draftsApi.exportCsv([id]));
    expect([e.status, e.message]).toEqual([409, "Only approved drafts can be exported. Nothing was exported."]);
    expect((await draftsApi.getDraft(id)).state).toBe("DRAFT_READY");
  });

  it("neutralises a cell that would run as a spreadsheet formula (decision 12)", () => {
    expect(csvCell("=HYPERLINK(\"http://evil.example\")")).toBe("\"'=HYPERLINK(\"\"http://evil.example\"\")\"");
    for (const lead of ["=", "+", "-", "@"]) expect(csvCell(`${lead}1+1`).startsWith("'")).toBe(true);
    expect(csvCell("plain text")).toBe("plain text");
    expect(csvCell("a, b")).toBe('"a, b"');
  });

  it("the answer is the CSV text itself: the file name comes from Content-Disposition, with a plain default when it is missing", async () => {
    const id = "00000000-0000-4000-8000-000000000007";
    server.use(http.post("*/api/drafts/export", () => new HttpResponse("company\nAcme", { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="stoolgtm-drafts.csv"' } })));
    expect(await draftsApi.exportCsv([id])).toEqual({ csv: "company\nAcme", filename: "stoolgtm-drafts.csv" });
    server.use(http.post("*/api/drafts/export", () => new HttpResponse("company\nAcme", { headers: { "Content-Type": "text/csv" } })));
    expect(await draftsApi.exportCsv([id])).toEqual({ csv: "company\nAcme", filename: "drafts.csv" });
  });

  it("an empty body is an unexpected response, not an empty file", async () => {
    server.use(http.post("*/api/drafts/export", () => new HttpResponse("", { headers: { "Content-Type": "text/csv" } })));
    expect((await failure(draftsApi.exportCsv(["00000000-0000-4000-8000-000000000007"]))).code).toBe("INVALID_RESPONSE");
  });
});

describe("approve, reject and revoke answer with the updated draft", () => {
  it("an answer that is not a DraftView is an unexpected response; extra fields are ignored", async () => {
    const id = (await newest("northwind")).id;
    const good = await draftsApi.getDraft(id);
    server.use(http.post("*/api/drafts/:id/approve", () => HttpResponse.json({ ok: true })));
    expect((await failure(draftsApi.approve(id))).code).toBe("INVALID_RESPONSE");
    server.use(http.post("*/api/drafts/:id/reject", () => HttpResponse.json({ ...good, state: "REJECTED", rejection_reason: "Too general.", something_new_on_the_server: 1 })));
    expect((await draftsApi.reject(id, { reason: "Too general." })).state).toBe("REJECTED");
  });
});

describe("the company page: the draft list and 'Write a draft'", () => {
  it("lists the versions newest first, and an empty list for a company with no draft", async () => {
    expect((await versions("northwind")).map((v) => [v.version, v.state])).toEqual([
      [2, "DRAFT_READY"],
      [1, "REJECTED"],
    ]);
    expect(await versions("marlow")).toEqual([]);
  });

  it("an unknown company is a plain 404", async () => {
    const e = await failure(draftsApi.getCompanyDrafts("00000000-0000-4000-8000-0000000000ff"));
    expect(e.status).toBe(404);
  });

  it("production: the draft comes back at once (201) and is ready for review", async () => {
    const draft = await generateDraftAndWait(company("oakmere").id);
    expect(draft.state).toBe("DRAFT_READY");
    expect(draft.version).toBe(1);
    expect((await versions("oakmere")).map((v) => v.id)).toEqual([draft.id]);
  });

  it("writing again makes version 2 and leaves version 1 as history", async () => {
    await generateDraftAndWait(company("oakmere").id);
    const second = await generateDraftAndWait(company("oakmere").id);
    expect(second.version).toBe(2);
    expect((await versions("oakmere")).map((v) => v.version)).toEqual([2, 1]);
  });

  it("writing is for a Researcher or Admin (PRD 5.2): a person who holds only the Reviewer role gets 403 and nothing is written", async () => {
    asReviewer();
    const c = company("oakmere");
    const e = await failure(draftsApi.generate(c.id));
    expect([e.status, e.code, e.message]).toEqual([403, "FORBIDDEN", WRITE_REFUSAL]);
    db.roles = ["admin"];
    expect(await versions("oakmere")).toEqual([]);
    for (const roles of [["researcher"], ["admin"], ["reviewer", "researcher"]] as Role[][]) {
      db.roles = roles;
      db.drafts = db.drafts.filter((d) => d.company_id !== c.id);
      expect(await draftsApi.generate(c.id)).toMatchObject({ state: "DRAFT_READY" });
    }
  });

  it("is refused with a plain reason, and nothing is written, when the newest version is approved or exported", async () => {
    for (const part of ["brightfield-packaging", "kestrel"]) {
      const before = (await versions(part)).length;
      const e = await failure(draftsApi.generate(company(part).id));
      expect(e.status).toBe(409);
      expect(e.message).toMatch(/approved|copied or exported/);
      expect(await versions(part)).toHaveLength(before);
    }
  });

  it("is refused for a company that is not researched or is on hold, before the AI is asked", async () => {
    company("oakmere").status = "ON_HOLD";
    expect((await failure(draftsApi.generate(company("oakmere").id))).message).toMatch(/on hold/);
    company("oakmere").status = "IMPORTED";
    expect((await failure(draftsApi.generate(company("oakmere").id))).message).toMatch(/researched company/);
    expect(await versions("oakmere")).toEqual([]);
  });

  it("is refused until an offer is selected", async () => {
    db.offerSelections = {};
    const e = await failure(draftsApi.generate(company("oakmere").id));
    expect(e.status).toBe(409);
    expect(e.message).toMatch(/offer/);
  });

  it("a draft that fails its checks twice comes back as needing a person, never as ready", async () => {
    // Guesswork has its newest version in NEEDS_RESOLUTION, so it may be written again; the sample AI makes the same mistake again.
    const again = await generateDraftAndWait(company("guess").id);
    expect(again.state).toBe("NEEDS_RESOLUTION");
    expect(again.can.approve).toBe(false);
  });
});

describe("the AI step is waiting (202): polling GET /api/drafts/generate/[taskId]", () => {
  const instant = { intervalMs: 0, sleep: async () => {} };

  it("reports the waiting state with its task, polls until done, and remembers the task only while it waits", async () => {
    const store = stubStorage();
    const c = company("marlow-queue");
    const seen: string[] = [];
    const during: (string | null)[] = [];
    const draft = await generateDraftAndWait(
      c.id,
      (w) => {
        seen.push(w.taskId);
        during.push(pendingDraftTask(c.id));
      },
      instant,
    );
    expect(draft.state).toBe("DRAFT_READY");
    expect(draft.company_name).toBe("Marlow Dairy");
    expect(seen.length).toBeGreaterThanOrEqual(2); // the first answer and at least one more poll said "waiting"
    expect(new Set(seen).size).toBe(1);
    expect(during.every((t) => t === seen[0])).toBe(true);
    expect(pendingDraftTask(c.id)).toBeNull();
    expect(store.size).toBe(0);
    expect((await versions("marlow-queue")).map((v) => v.id)).toEqual([draft.id]);
  });

  it("a reload picks the task up again instead of starting a second draft", async () => {
    stubStorage();
    const c = company("marlow-queue");
    const first = await draftsApi.generate(c.id);
    if (!("task_id" in first)) throw new Error("expected the waiting answer");
    globalThis.sessionStorage.setItem(`draft-pending-task:${c.id}`, first.task_id);
    const draft = await resumeDraftTask(c.id, undefined, instant);
    expect(draft?.state).toBe("DRAFT_READY");
    expect(await versions("marlow-queue")).toHaveLength(1);
    expect(pendingDraftTask(c.id)).toBeNull();
  });

  it("with nothing to resume, or a task the server no longer knows, resume gives null and forgets it", async () => {
    stubStorage();
    const c = company("marlow-queue");
    expect(await resumeDraftTask(c.id, undefined, instant)).toBeNull();
    globalThis.sessionStorage.setItem(`draft-pending-task:${c.id}`, "00000000-0000-4000-8000-0000000000aa");
    expect(await resumeDraftTask(c.id, undefined, instant)).toBeNull();
    expect(pendingDraftTask(c.id)).toBeNull();
  });

  it("a failed task is reported with the server's plain reason", async () => {
    stubStorage();
    server.use(http.get("*/api/drafts/generate/:taskId", () => HttpResponse.json({ status: "failed", error: { code: "VALIDATION_FAILED", message: "The AI answer could not be used." } })));
    const e = await failure(generateDraftAndWait(company("marlow-queue").id, undefined, instant));
    expect([e.status, e.code, e.message]).toEqual([422, "VALIDATION_FAILED", "The AI answer could not be used."]);
    expect(pendingDraftTask(company("marlow-queue").id)).toBeNull();
  });

  it("gives up after the time limit with a plain sentence, and a rejected last answer is passed on", async () => {
    stubStorage();
    const lastErrors: (string | undefined)[] = [];
    server.use(http.get("*/api/drafts/generate/:taskId", ({ params }) => HttpResponse.json({ status: "waiting_for_ai", task_id: params.taskId, message: "Waiting for the AI step.", last_error: "Sentence 2 had no source." })));
    const e = await failure(generateDraftAndWait(company("marlow-queue").id, (w) => lastErrors.push(w.lastError), { ...instant, maxMs: -1 }));
    expect(e.message).toMatch(/Still waiting for the AI/);
    expect(lastErrors).toContain("Sentence 2 had no source.");
  });

  it("a task that finishes as NEEDS_RESOLUTION is returned as that, not as a ready draft", async () => {
    stubStorage();
    const guess = company("guess");
    const view = await viewOf("guess");
    server.use(
      http.post("*/api/drafts/generate", () => HttpResponse.json({ status: "waiting_for_ai", task_id: "00000000-0000-4000-8000-0000000000bb", message: "Waiting for the AI step." }, { status: 202 })),
      http.get("*/api/drafts/generate/:taskId", () => HttpResponse.json({ status: "done", draft: view })),
    );
    const draft = await generateDraftAndWait(guess.id, undefined, instant);
    expect(draft.state).toBe("NEEDS_RESOLUTION");
  });
});
