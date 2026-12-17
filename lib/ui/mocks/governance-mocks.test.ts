/**
 * The practice-mode server for Milestone 6, checked against lib/contracts/governance.ts: every sample set answers in the contract's shapes; only an Admin reads the audit log, cancels, undoes and
 * erases; cancelling needs the typed phrase; a cancelled organization refuses every write with ORG_READ_ONLY while reads and the undo still work; an audit row never holds a key the contract's
 * pattern refuses; erasing removes the contact and its tasks, objects suppress the company and an unknown contact is a plain 404. Owner: WS-FE.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { setupServer } from "msw/node";
import { AUDIT_DETAIL_KEY_RE, AuditPage, CANCEL_PHRASE, CancellationView, CAP_METRICS, EraseContactResult, UsageView } from "@/lib/contracts/governance";
import type { Role } from "@/lib/contracts/status";
import { ApiClientError, setApiBaseUrl } from "../api";
import { governanceApi } from "../api-governance";
import { createHandlers } from "./handlers";
import { governanceState } from "./governance";
import { seedLinkedin } from "./linkedin-seed";
import { createMockDb, type MockDb } from "./state";

const server = setupServer();
beforeAll(() => {
  setApiBaseUrl("http://localhost:3000");
  server.listen({ onUnhandledRequest: "error" });
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

/** A fresh practice organization for one test, with the named sample set. */
function fresh(seed: string, roles: Role[] = ["admin"]): MockDb {
  const db = createMockDb({ signedIn: true, roles });
  governanceState(db, seed);
  server.resetHandlers(...createHandlers(db));
  return db;
}
const refusal = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof ApiClientError) return e;
    throw e;
  }
  throw new Error("expected the call to be refused");
};

describe("usage", () => {
  it("answers every sample set with the five limits in the contract's shape", async () => {
    for (const seed of ["governance", "governance-warning", "governance-reached", "governance-cancelled", "governance-empty"]) {
      fresh(seed);
      const view = UsageView.parse(await governanceApi.usage());
      expect(view.lines.map((l) => l.metric).sort(), seed).toEqual([...CAP_METRICS].sort());
    }
  });

  it("is OK in the default set, warns at 85% and refuses at the limit", async () => {
    fresh("governance");
    expect((await governanceApi.usage()).lines.every((l) => l.state === "OK")).toBe(true);
    fresh("governance-warning");
    const warn = await governanceApi.usage();
    expect(warn.lines.find((l) => l.metric === "drafts")?.state).toBe("WARNING");
    fresh("governance-reached");
    const reached = await governanceApi.usage();
    expect(reached.lines.find((l) => l.metric === "drafts")?.state).toBe("REACHED");
    expect(reached.lines.find((l) => l.metric === "research_runs")?.state).toBe("REACHED");
  });

  it("every role may read it", async () => {
    for (const role of ["admin", "reviewer", "researcher"] as const) {
      fresh("governance", [role]);
      await expect(governanceApi.usage()).resolves.toBeTruthy();
    }
  });
});

describe("the audit log", () => {
  it("is for an Admin: a Reviewer and a Researcher get 403", async () => {
    for (const role of ["reviewer", "researcher"] as const) {
      fresh("governance", [role]);
      const e = await refusal(governanceApi.audit());
      expect(e.status).toBe(403);
    }
  });

  it("pages newest first with a cursor and ends with a null cursor", async () => {
    fresh("governance");
    const first = AuditPage.parse(await governanceApi.audit({ limit: 25 }));
    expect(first.rows).toHaveLength(25);
    expect(first.next_cursor).not.toBeNull();
    expect(first.rows[0].id).toBeGreaterThan(first.rows[24].id);
    const second = await governanceApi.audit({ limit: 25, cursor: first.next_cursor });
    expect(second.rows[0].id).toBeLessThan(first.rows[24].id);
    const last = await governanceApi.audit({ limit: 100, cursor: second.next_cursor });
    expect(last.next_cursor).toBeNull();
  });

  it("filters by action and by date, and an empty log answers no rows", async () => {
    fresh("governance");
    const capped = await governanceApi.audit({ limit: 100, action: "CAP_REACHED" });
    expect(capped.rows.length).toBeGreaterThan(0);
    expect(capped.rows.every((r) => r.action === "CAP_REACHED")).toBe(true);
    const future = await governanceApi.audit({ from: "2999-01-01" });
    expect(future.rows).toHaveLength(0);
    fresh("governance-empty");
    expect((await governanceApi.audit()).rows).toHaveLength(0);
  });

  it("never lets a key the contract refuses leave, whatever the stored row holds", async () => {
    const db = fresh("governance");
    governanceState(db).audit[0].details = { contact_name: "x", profile_url: "y", metric: "drafts", used: 3 };
    const page = await governanceApi.audit({ limit: 5 });
    for (const r of page.rows) for (const k of Object.keys(r.details)) expect(AUDIT_DETAIL_KEY_RE.test(k), k).toBe(false);
    expect(page.rows[0].details).toEqual({ metric: "drafts", used: 3 });
  });
});

describe("cancelling", () => {
  it("needs the exact phrase; a wrong one is a 400 with the contract's sentence", async () => {
    fresh("governance");
    const e = await refusal(governanceApi.cancel("cancel my organization"));
    expect(e.status).toBe(400);
    expect(e.message).toContain(CANCEL_PHRASE);
    expect((await governanceApi.cancellation()).state).toBe("ACTIVE");
  });

  it("only an Admin cancels or undoes", async () => {
    fresh("governance", ["reviewer"]);
    expect((await refusal(governanceApi.cancel(CANCEL_PHRASE))).status).toBe(403);
    expect((await refusal(governanceApi.undoCancel())).status).toBe(403);
    expect((await governanceApi.cancellation()).state).toBe("ACTIVE");
  });

  it("cancels for 30 days, refuses every write with ORG_READ_ONLY, keeps reads and the export, and can be undone", async () => {
    fresh("governance");
    const view = CancellationView.parse(await governanceApi.cancel(CANCEL_PHRASE));
    expect(view.state).toBe("READ_ONLY");
    const days = (new Date(view.delete_after!).getTime() - new Date(view.cancelled_at!).getTime()) / 86_400_000;
    expect(Math.round(days)).toBe(30);
    // A write is refused with the product's code; a read is not.
    const write = await fetch("http://localhost:3000/api/companies/manual", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    expect(write.status).toBe(409);
    expect((await write.json()).error.code).toBe("ORG_READ_ONLY");
    await expect(governanceApi.usage()).resolves.toBeTruthy();
    await expect(governanceApi.audit()).resolves.toBeTruthy();
    const undone = await governanceApi.undoCancel();
    expect(undone).toEqual({ state: "ACTIVE", cancelled_at: null, delete_after: null });
  });

  it("the cancelled sample set starts read-only with 24 days left, and an undo of an active organization is a 409", async () => {
    fresh("governance-cancelled");
    const v = await governanceApi.cancellation();
    expect(v.state).toBe("READ_ONLY");
    expect(Math.round((new Date(v.delete_after!).getTime() - Date.now()) / 86_400_000)).toBe(24);
    await governanceApi.undoCancel();
    expect((await refusal(governanceApi.undoCancel())).status).toBe(409);
  });

  it("writes one audit row for the cancellation, with no personal detail", async () => {
    fresh("governance");
    await governanceApi.cancel(CANCEL_PHRASE);
    const page = await governanceApi.audit({ limit: 1 });
    expect(page.rows[0].action).toBe("ORG_CANCELLED");
    expect(page.rows[0].details).toEqual({});
  });
});

describe("erasing a contact", () => {
  const contactId = (db: MockDb) => db.linkedin!.contacts[0].id;

  function withContacts(roles: Role[] = ["admin"]) {
    const db = fresh("governance", roles);
    seedLinkedin(db, "linkedin");
    return db;
  }

  it("is for an Admin", async () => {
    const db = withContacts(["reviewer"]);
    expect((await refusal(governanceApi.eraseContact(contactId(db), "DELETION"))).status).toBe(403);
    expect(db.linkedin!.contacts.length).toBeGreaterThan(0);
  });

  it("a deletion removes the contact and its tasks, counts only, and leaves the company alone", async () => {
    const db = withContacts();
    const id = contactId(db);
    const company = db.companies.find((c) => c.id === db.linkedin!.contacts[0].company_id)!;
    const before = company.status;
    const result = EraseContactResult.parse(await governanceApi.eraseContact(id, "DELETION"));
    expect(result.contact_removed).toBe(true);
    expect(result.company_suppressed).toBe(false);
    expect(db.linkedin!.contacts.some((c) => c.id === id)).toBe(false);
    expect(db.linkedin!.tasks.some((t) => t.contact_id === id)).toBe(false);
    expect(company.status).toBe(before);
    const row = (await governanceApi.audit({ limit: 1 })).rows[0];
    expect(row.action).toBe("CONTACT_ERASED");
    expect(JSON.stringify(row)).not.toMatch(/Okafor|Maya|linkedin\.com/);
  });

  it("an objection also suppresses the company", async () => {
    const db = withContacts();
    const company = db.companies.find((c) => c.id === db.linkedin!.contacts[0].company_id)!;
    const result = await governanceApi.eraseContact(contactId(db), "OBJECTION");
    expect(result.company_suppressed).toBe(true);
    expect(company.status).toBe("SUPPRESSED");
  });

  it("an unknown contact is a plain 404", async () => {
    withContacts();
    expect((await refusal(governanceApi.eraseContact("00000000-0000-4000-8000-000000000000", "DELETION"))).status).toBe(404);
  });
});
