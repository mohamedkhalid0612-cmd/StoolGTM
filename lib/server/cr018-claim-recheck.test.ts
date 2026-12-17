/**
 * CR-018 review fix: the companion's claim checks a task the SYSTEM queued against the company again, for every kind (not only the people search). A connection request, a message and a conversation read
 * that the Autopilot queued is cancelled with the fixed code COMPANY_BLOCKED when the company is on hold, suppressed or gone, when it is in Germany (the system never confirms consent) or when it has no
 * known country; a task a PERSON queued is the person's decision for Germany and for a missing country, but a blocked company stops it too (as before). Offline: the fake store, the real claim route
 * with a device token, no database, no network, no LinkedIn. No name or link reaches an audit row or a log line.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TaskKind } from "@/lib/contracts";
import type { FakeStore } from "./fake-store";
import { ORG, REVIEWER, Companion, enableCompanion, newWorld, pairDevice, resetWorld, seedCompany, seedContact, seedDraft, seedTask, type World } from "../../tests/support/cr016";

let w: World;
let store: FakeStore;
let dev: Companion;
let consoleSpies: ReturnType<typeof vi.spyOn>[] = [];

beforeEach(async () => {
  w = newWorld();
  store = w.store;
  consoleSpies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
  await enableCompanion(store, { window_start: "00:00", window_end: "23:59", weekdays_only: false });
  dev = await pairDevice(store);
});
afterEach(() => {
  const logged = consoleSpies.flatMap((s) => s.mock.calls);
  consoleSpies.forEach((s) => s.mockRestore());
  resetWorld();
  expect(logged, "nothing here logs").toEqual([]);
});

const companyOf = (id: string) => store.companies.find((c) => c.id === id)!;

/** A company, a contact in the state the kind needs, and ONE queued task of this kind (queued by the system unless `by` says a person). */
async function queued(kind: TaskKind & ("CONNECT" | "MESSAGE" | "CHECK_REPLY"), by: string | null = null) {
  const company = await seedCompany(store, ORG, "Marigold Dental");
  const contact = seedContact(store, ORG, company, { state: kind === "CONNECT" ? "REQUEST_QUEUED" : "CONNECTED" });
  const draft = kind === "MESSAGE" ? seedDraft(store, ORG, company, { state: "APPROVED" }) : null;
  const task = seedTask(store, ORG, { kind, state: "QUEUED", company_id: company, contact_id: contact.id, draft, queued_by: by });
  return { company, contact, task };
}
const taskRow = (id: string) => store.linkedinTasks.find((t) => t.id === id)!;

const KINDS = ["CONNECT", "MESSAGE", "CHECK_REPLY"] as const;

describe.each(KINDS)("the claim of a %s task the system queued", (kind) => {
  it("is handed out for a company in good standing in the UK (the control case)", async () => {
    const { task } = await queued(kind);
    expect((await dev.claimed()).task?.task_id).toBe(task.id);
  });

  it.each([["Germany", "DE"], ["Germany in small letters", "de"], ["Germany with spaces around", " DE "], ["no known country", "  "]])("is cancelled (COMPANY_BLOCKED) for a company with %s", async (_label, country) => {
    const { company, task } = await queued(kind);
    companyOf(company).country = country;
    expect((await dev.claimed()).task).toBeNull();
    expect(taskRow(task.id)).toMatchObject({ state: "CANCELLED", result_code: "COMPANY_BLOCKED" });
  });

  it.each(["ON_HOLD", "SUPPRESSED", "BLOCKED_EXISTING_CLIENT", "DUPLICATE"] as const)("is cancelled (COMPANY_BLOCKED) for a company that is %s", async (status) => {
    const { company, task } = await queued(kind);
    companyOf(company).status = status;
    expect((await dev.claimed()).task).toBeNull();
    expect(taskRow(task.id)).toMatchObject({ state: "CANCELLED", result_code: "COMPANY_BLOCKED" });
  });

  it("is cancelled (COMPANY_BLOCKED) when the company is gone", async () => {
    const { company, task } = await queued(kind);
    store.companies.splice(store.companies.findIndex((c) => c.id === company), 1);
    expect((await dev.claimed()).task).toBeNull();
    expect(taskRow(task.id)).toMatchObject({ state: "CANCELLED", result_code: "COMPANY_BLOCKED" });
  });
});

describe.each(KINDS)("the claim of a %s task a PERSON queued", (kind) => {
  it("is still cancelled (COMPANY_BLOCKED) for a company that is on hold", async () => {
    const { company, task } = await queued(kind, REVIEWER);
    companyOf(company).status = "ON_HOLD";
    expect((await dev.claimed()).task).toBeNull();
    expect(taskRow(task.id)).toMatchObject({ state: "CANCELLED", result_code: "COMPANY_BLOCKED" });
  });

  it("is handed out for a company in Germany (the person's own decision, with the consent the person gave)", async () => {
    const { company, task } = await queued(kind, REVIEWER);
    companyOf(company).country = "DE";
    expect((await dev.claimed()).task?.task_id).toBe(task.id);
  });
});

describe("the system's own connection checks", () => {
  it("are not Autopilot work: a check of a pending request is handed out whatever the company's country", async () => {
    const company = await seedCompany(store, ORG, "Marigold Dental");
    companyOf(company).country = "DE";
    const contact = seedContact(store, ORG, company, { state: "REQUEST_PENDING" });
    const task = seedTask(store, ORG, { kind: "CHECK_CONNECTION", state: "QUEUED", company_id: company, contact_id: contact.id, queued_by: null });
    const claimed = await dev.claimed();
    expect(claimed.task?.task_id ?? null).toBe(task.id);
  });
});
