/**
 * CR-012 notifications (the bell), route tests: kickoff decisions 3 and 4, plan 4.3, AC68 (API half).
 * Offline: the fake store, no database, no network. Each person has their own unread count; marking one or all as read never moves the
 * cursor back; a key from another organization is 404 with the same body as an unknown key, writes nothing and is audited
 * CROSS_ORG_ACCESS_DENIED; validation; 401 and 404 ORG_NOT_FOUND.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ApiError as ApiErrorBody, NotificationList, NotificationReadResult, type NotificationItem } from "@/lib/contracts";
import { GET as listRoute } from "@/app/api/notifications/route";
import { POST as readRoute } from "@/app/api/notifications/read/route";
import { POST as readAllRoute } from "@/app/api/notifications/read-all/route";
import { setDeps } from "./deps";
import { fakeDeps, FakeStore } from "./fake-store";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const ORG_B = "bbbbbbbb-0000-4000-8000-000000000002";
const ADMIN = "11111111-0000-4000-8000-000000000001";
const RESEARCHER = "11111111-0000-4000-8000-000000000002";
const REVIEWER = "11111111-0000-4000-8000-000000000003";
const ADMIN_B = "22222222-0000-4000-8000-000000000001";
const NEWBIE = "33333333-0000-4000-8000-000000000001";
const GONE = "33333333-0000-4000-8000-000000000002";
const UNKNOWN = "99999999-0000-4000-8000-000000000009";

let store: FakeStore;
const as = (id: string | null) => setDeps(fakeDeps(store, id ? { id, email: `${id}@example.test` } : null));
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const DAY = 24 * 60;

const list = (query = "") => listRoute(new Request(`http://x/api/notifications${query}`));
const read = (body: unknown) => readRoute(new Request("http://x/api/notifications/read", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }));
const readAll = (body?: unknown) => readAllRoute(new Request("http://x/api/notifications/read-all", { method: "POST", ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }) }));
const bell = async (query = "") => {
  const res = await list(query);
  expect(res.status).toBe(200);
  return NotificationList.parse(await res.json());
};
const result = async (res: Response) => {
  expect(res.status).toBe(200);
  return NotificationReadResult.parse(await res.json());
};
const errorOf = async (res: Response) => ApiErrorBody.parse(await res.json()).error;
const written = () => JSON.stringify([store.notificationCursors, store.notificationReads]);
const crossOrgAudits = () => store.audits.filter((a) => a.action === "CROSS_ORG_ACCESS_DENIED");

// ---------- seed: rows of the business tables (the columns the FakeStore does not keep yet are put on the row) ----------
let n = 0;
const nextId = (prefix: string) => store.id(prefix);
function company(org: string, name: string): string {
  n += 1;
  const id = nextId("cccccccc");
  store.companies.push({ org_id: org, id, name, domain: `c${n}.example`, company_number: null, country: "GB", employees: 50, status: "IMPORTED", hold_reason: null, possible_duplicate_of: null, created_at: ago(DAY), source_of_record: "test", collected_on: "2026-11-01", notes: null });
  return id;
}
function run(org: string, companyId: string, status: string, endedAt: string | null): string {
  const id = nextId("0b1b1b1b");
  store.runs.push({ org_id: org, id, company_id: companyId, status: status as never, message: "", pages_fetched: 1, attempts: 1, cancel_requested: false, partial: false, started_at: null, ended_at: endedAt, created_at: ago(DAY) });
  return id;
}
function search(org: string, by: string, status: "SEARCHING" | "SHORTLISTED" | "CONFIRMED" | "FAILED", at: { created: string; finished?: string | null; confirmed?: string | null }, shortlisted = 0): string {
  const id = nextId("0d1d1d1d");
  const row = { org_id: org, created_by: by, id, icp_version: 1, offer_id: UNKNOWN, status, queries: [], signals: [], counts: { raw: 0, not_a_company: 0, own_domain: 0, excluded: 0, no_quote: 0, duplicates_in_run: 0, shortlisted }, message: null, created_at: at.created, confirmed_at: at.confirmed ?? null, finished_at: at.finished ?? null };
  store.discoveryRuns.push(row as FakeStore["discoveryRuns"][number]);
  return id;
}
function importJob(org: string, by: string, status: "processing" | "completed" | "failed", createdAt: string, fileName = "leads.csv"): string {
  const id = nextId("0d0d0d0d");
  const row = { org_id: org, id, file_name: fileName, status, counts: { total: 3, accepted: 2, rejected_invalid: 1, duplicate: 0, suppressed: 0, blocked_existing_client: 0, on_hold: 0 }, attested_at: createdAt, created_at: createdAt, attested_by: by };
  store.importJobs.push(row as FakeStore["importJobs"][number]);
  return id;
}
function hold(org: string, companyId: string, reason: "MANUAL" | "PERSONAL_DATA_RISK", by: string, placedAt: string, released?: { by: string; at: string }): string {
  const id = nextId("0f0f0f0f");
  const row = { id, org_id: org, company_id: companyId, reason, note: null, placed_by: by, prior_status: "IMPORTED", released_at: released?.at ?? null, released_by: released?.by ?? null, placed_at: placedAt };
  store.holds.push(row as FakeStore["holds"][number]);
  return id;
}
function selection(org: string, by: string, at: string, kinds: ("NO_BRAINER_A" | "NO_BRAINER_B" | "REGULAR")[]): string[] {
  return kinds.map((kind) => {
    const id = nextId("0e0e0e0e");
    store.selections.push({ org_id: org, id, icp_version: 1, offer_id: UNKNOWN, offer_kind: kind, selected_by: by, selected_at: at });
    return id;
  });
}

let seed: {
  run1: string; cancelled: string; old: string; search1: string; search2: string; import1: string; import2: string; hold1: string; autoHold: string; selection: string[];
  runB: string; holdB: string;
};

beforeEach(() => {
  n = 0;
  store = new FakeStore();
  store.addOrg(ORG, "Org A");
  store.addOrg(ORG_B, "Org B");
  store.addMember(ORG, ADMIN, ["admin"]);
  store.addMember(ORG, RESEARCHER, ["researcher"]);
  store.addMember(ORG, REVIEWER, ["reviewer"]);
  store.addMember(ORG, GONE, ["researcher"], "removed");
  store.addMember(ORG_B, ADMIN_B, ["admin"]);
  const draycott = company(ORG, "Draycott Chilled Foods");
  const inchmore = company(ORG, "Inchmore Freight");
  const auto = company(ORG, "Auto Held Ltd");
  const other = company(ORG_B, "Org B Secret Co");
  seed = {
    run1: run(ORG, draycott, "RESEARCHED", ago(10)),
    cancelled: run(ORG, draycott, "CANCELLED", ago(5)),
    old: run(ORG, inchmore, "FAILED", ago(31 * DAY)),
    search1: search(ORG, ADMIN, "CONFIRMED", { created: ago(60), finished: ago(59), confirmed: ago(30) }, 22),
    search2: search(ORG, RESEARCHER, "FAILED", { created: ago(20) }),
    import1: importJob(ORG, RESEARCHER, "completed", ago(50), "trade-show-leads.csv"),
    import2: importJob(ORG, ADMIN, "failed", ago(45)),
    hold1: hold(ORG, inchmore, "MANUAL", ADMIN, ago(25), { by: RESEARCHER, at: ago(15) }),
    autoHold: hold(ORG, auto, "PERSONAL_DATA_RISK", ADMIN, ago(24)),
    selection: selection(ORG, ADMIN, ago(35), ["REGULAR", "NO_BRAINER_A"]),
    runB: run(ORG_B, other, "RESEARCHED", ago(3)),
    holdB: hold(ORG_B, other, "MANUAL", ADMIN_B, ago(4)),
  };
  importJob(ORG, ADMIN, "processing", ago(2));
  as(ADMIN);
});
afterEach(() => setDeps(null));

const ALL_KEYS = () => [
  `research_finished:${seed.run1}`,
  `hold_released:${seed.hold1}`,
  `discovery_failed:${seed.search2}`,
  `hold_placed:${seed.hold1}`,
  `discovery_confirmed:${seed.search1}`,
  `offer_selected:${[...seed.selection].sort()[0]}`,
  `import_failed:${seed.import2}`,
  `import_finished:${seed.import1}`,
  `discovery_finished:${seed.search1}`,
];
const byKey = (items: NotificationItem[], key: string) => items.find((i) => i.key === key)!;

describe("GET /api/notifications: the organization's events of the last 30 days", () => {
  it("lists every event of the business tables newest first, as contract items, with the 30-day window and the unread count", async () => {
    const b = await bell();
    expect(b.notifications.map((i) => i.key)).toEqual(ALL_KEYS());
    expect(b.unread_count).toBe(9);
    expect(b.notifications.every((i) => !i.read)).toBe(true);
    expect(b.window_days).toBe(30);
    expect(b.next_cursor).toBeNull();
    expect(Date.parse(b.as_of)).toBeLessThanOrEqual(Date.now());
    const research = byKey(b.notifications, `research_finished:${seed.run1}`);
    expect(research).toMatchObject({ kind: "research_finished", actor: null, outcome: "RESEARCHED", run_id: seed.run1, company: { name: "Draycott Chilled Foods" } });
    expect(byKey(b.notifications, ALL_KEYS()[5])).toMatchObject({ kind: "offer_selected", actor: "you", icp_version: 1, offer_kinds: ["NO_BRAINER_A", "REGULAR"] });
    expect(byKey(b.notifications, `import_finished:${seed.import1}`)).toMatchObject({ file_name: "trade-show-leads.csv", counts: { total: 3, accepted: 2 } });
  });

  it("leaves out cancelled runs, running imports, automatic import holds and anything older than 30 days", async () => {
    const keys = (await bell()).notifications.map((i) => i.key).join(" ");
    for (const id of [seed.cancelled, seed.old, seed.autoHold]) expect(keys).not.toContain(id);
  });

  it("the actor is seen from the viewer: you, a teammate, or not recorded", async () => {
    const mine = (await bell()).notifications;
    as(RESEARCHER);
    const theirs = (await bell()).notifications;
    expect(byKey(mine, `discovery_finished:${seed.search1}`).actor).toBe("you");
    expect(byKey(theirs, `discovery_finished:${seed.search1}`).actor).toBe("teammate");
    expect(byKey(theirs, `import_finished:${seed.import1}`).actor).toBe("you");
    expect(byKey(theirs, `hold_released:${seed.hold1}`).actor).toBe("you");
    expect(byKey(mine, `hold_released:${seed.hold1}`).actor).toBe("teammate");
    expect(byKey(mine, `discovery_confirmed:${seed.search1}`).actor).toBeNull();
  });

  it("every role sees the bell; another organization's events never appear", async () => {
    for (const who of [RESEARCHER, REVIEWER]) {
      as(who);
      expect((await bell()).notifications).toHaveLength(9);
    }
    as(ADMIN_B);
    const b = await bell();
    expect(b.notifications.map((i) => i.key)).toEqual([`research_finished:${seed.runB}`, `hold_placed:${seed.holdB}`]);
    expect(JSON.stringify(b)).not.toContain("Draycott");
    as(ADMIN);
    expect(JSON.stringify(await bell())).not.toContain("Org B Secret Co");
  });

  it("pages with limit and next_cursor, and unread_only keeps the unread ones (the count stays the whole window's)", async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: NotificationList = await bell(`?limit=4${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
      expect(page.notifications.length).toBeLessThanOrEqual(4);
      expect(page.unread_count).toBe(9);
      seen.push(...page.notifications.map((i) => i.key));
      cursor = page.next_cursor;
    } while (cursor);
    expect(seen).toEqual(ALL_KEYS());

    await result(await read({ keys: ALL_KEYS().slice(0, 7) }));
    const unread = await bell("?unread_only=true");
    expect(unread.notifications.map((i) => i.key)).toEqual(ALL_KEYS().slice(7));
    expect(unread.unread_count).toBe(2);
  });

  it("validation: limit 1 to 50, a cursor this server made, unread_only true or false", async () => {
    for (const q of ["?limit=0", "?limit=51", "?limit=abc", "?unread_only=maybe", "?cursor=%25%25%25", "?cursor=bm90LWEtY3Vyc29y"]) {
      const res = await list(q);
      expect(res.status, q).toBe(400);
      expect((await errorOf(res)).code).toBe("VALIDATION_FAILED");
    }
    const bad = await errorOf(await list("?cursor=bm90LWEtY3Vyc29y"));
    expect(Object.keys(bad.fields ?? {})).toEqual(["cursor"]);
  });
});

describe("read state per person (AC68)", () => {
  it("each person has their own unread count: marking as read changes only the caller's", async () => {
    const r = await result(await read({ keys: [`research_finished:${seed.run1}`, `hold_placed:${seed.hold1}`, `offer_selected:${[...seed.selection].sort()[0]}`] }));
    expect(r).toEqual({ unread_count: 6, read_all_at: null });
    const mine = await bell();
    expect(mine.unread_count).toBe(6);
    expect(byKey(mine.notifications, `research_finished:${seed.run1}`).read).toBe(true);
    expect(byKey(mine.notifications, `hold_released:${seed.hold1}`).read).toBe(false);
    for (const who of [RESEARCHER, REVIEWER]) {
      as(who);
      expect((await bell()).unread_count).toBe(9);
    }
    as(RESEARCHER);
    expect(await result(await readAll())).toMatchObject({ unread_count: 0 });
    expect((await bell()).unread_count).toBe(0);
    as(ADMIN);
    expect((await bell()).unread_count).toBe(6);
    as(REVIEWER);
    expect((await bell()).unread_count).toBe(9);
    expect(store.notificationReads.every((x) => x.org_id === ORG && x.user_id === ADMIN)).toBe(true);
    expect(store.notificationCursors).toEqual([{ org_id: ORG, user_id: RESEARCHER, read_all_at: expect.any(String) }]);
  });

  it("marking the same event twice writes one mark; an event already covered by the cursor gets none", async () => {
    const key = `research_finished:${seed.run1}`;
    await result(await read({ keys: [key, key] }));
    await result(await read({ keys: [key] }));
    expect(store.notificationReads).toHaveLength(1);
    await result(await readAll());
    expect(store.notificationReads).toHaveLength(0);
    await result(await read({ keys: [`import_finished:${seed.import1}`] }));
    expect(store.notificationReads).toHaveLength(0);
  });

  it("a research run tried again keeps its key but shows as unread again with its new result", async () => {
    const key = `research_finished:${seed.run1}`;
    await result(await read({ keys: [key] }));
    expect(byKey((await bell()).notifications, key).read).toBe(true);
    const row = store.runs.find((r) => r.id === seed.run1)!;
    Object.assign(row, { status: "QUEUED", ended_at: null }); // retry clears ended_at
    expect((await bell()).notifications.map((i) => i.key)).not.toContain(key);
    Object.assign(row, { status: "NO_EVIDENCE", ended_at: ago(1) });
    const b = await bell();
    expect(byKey(b.notifications, key)).toMatchObject({ read: false, outcome: "NO_EVIDENCE" });
    expect(b.unread_count).toBe(9);
    await result(await read({ keys: [key] }));
    expect(store.notificationReads).toHaveLength(1);
    expect(byKey((await bell()).notifications, key).read).toBe(true);
  });
});

describe("POST /api/notifications/read-all: the cursor never moves back (AC68)", () => {
  it("moves to the earlier of up_to and now, ignores an earlier up_to, and deletes read marks at or before the cursor", async () => {
    await result(await read({ keys: [`research_finished:${seed.run1}`, `hold_released:${seed.hold1}`] })); // 10 and 15 minutes ago
    expect(store.notificationReads).toHaveLength(2);

    const upTo = ago(12);
    const first = await result(await readAll({ up_to: upTo }));
    expect(first).toEqual({ unread_count: 0, read_all_at: upTo }); // everything older is covered; the run 10 minutes ago has its own mark
    expect(store.notificationReads.map((r) => r.event_key)).toEqual([`research_finished:${seed.run1}`]); // the 15-minute mark is covered by the cursor now

    // Moving back to 60 minutes ago would make the 8 events between 12 and 60 minutes unread again: it must change nothing.
    const back = await result(await readAll({ up_to: ago(60) }));
    expect(back).toEqual(first);
    expect(store.notificationCursors).toEqual([{ org_id: ORG, user_id: ADMIN, read_all_at: upTo }]);
    expect((await bell()).unread_count).toBe(0);

    const marked = await result(await read({ keys: [`research_finished:${seed.run1}`] }));
    expect(marked.read_all_at).toBe(first.read_all_at);

    const all = await result(await readAll({}));
    expect(Date.parse(all.read_all_at!)).toBeGreaterThan(Date.parse(first.read_all_at!));
    expect(all.unread_count).toBe(0);
    expect(store.notificationReads).toHaveLength(0);
    const again = await result(await readAll({ up_to: ago(30) }));
    expect(again.read_all_at).toBe(all.read_all_at);
  });

  it("an up_to ahead of the server clock is cut to the server clock", async () => {
    const before = Date.now();
    const r = await result(await readAll({ up_to: "2099-01-01T00:00:00.000Z" }));
    expect(Date.parse(r.read_all_at!)).toBeGreaterThanOrEqual(before);
    expect(Date.parse(r.read_all_at!)).toBeLessThanOrEqual(Date.now());
  });

  it("accepts an empty body as {} and refuses anything but up_to", async () => {
    expect((await result(await readAll())).unread_count).toBe(0);
    for (const body of [{ up_to: "yesterday" }, { org_id: ORG_B }, { user_id: RESEARCHER }, { up_to: ago(1), extra: 1 }, "not json", "[]"]) {
      const res = await readAll(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect((await errorOf(res)).code).toBe("VALIDATION_FAILED");
    }
  });
});

describe("POST /api/notifications/read: unknown and cross-organization keys (AC68)", () => {
  it("a key from another organization is 404 with the same body as an unknown key, writes nothing and is audited CROSS_ORG_ACCESS_DENIED", async () => {
    const before = written();
    const foreign = await read({ keys: [`research_finished:${seed.runB}`] });
    const unknown = await read({ keys: [`research_finished:${UNKNOWN}`] });
    expect(foreign.status).toBe(404);
    expect(unknown.status).toBe(404);
    const fb = await foreign.json();
    expect(fb).toEqual(await unknown.json());
    expect(ApiErrorBody.parse(fb).error.code).toBe("NOT_FOUND");
    expect(JSON.stringify(fb)).not.toContain(seed.runB);
    expect(written()).toBe(before);
    expect(crossOrgAudits()).toEqual([{ orgId: ORG, actor: ADMIN, action: "CROSS_ORG_ACCESS_DENIED", targetType: "notification", targetId: `research_finished:${seed.runB}` }]);
  });

  it("one foreign key among good ones: 404, none of the good ones is marked", async () => {
    const before = written();
    const res = await read({ keys: [`research_finished:${seed.run1}`, `hold_placed:${seed.holdB}`, `import_failed:${seed.import2}`] });
    expect(res.status).toBe(404);
    expect(written()).toBe(before);
    expect(crossOrgAudits().map((a) => a.targetId)).toEqual([`hold_placed:${seed.holdB}`]);
    expect((await bell()).unread_count).toBe(9);
  });

  it("the key's kind names the table that is checked; own-organization keys that are no event are 404 without an audit", async () => {
    expect((await read({ keys: [`hold_released:${seed.runB}`] })).status).toBe(404); // a run id under a hold kind: not in holds of any org
    expect(crossOrgAudits()).toHaveLength(0);
    for (const key of [`hold_placed:${seed.autoHold}`, `research_finished:${seed.old}`, `research_finished:${seed.cancelled}`, `hold_released:${seed.holdB.replace(/.$/, "f")}`, `discovery_confirmed:${seed.search2}`]) {
      const res = await read({ keys: [key] });
      expect(res.status, key).toBe(404);
      expect(await res.json()).toEqual({ error: { code: "NOT_FOUND", message: "Not found" } });
    }
    expect(crossOrgAudits()).toHaveLength(0);
    expect(store.notificationReads).toHaveLength(0);
    expect((await read({ keys: [`hold_released:${seed.holdB}`] })).status).toBe(404); // org B's hold, never released: still another organization's row
    expect(crossOrgAudits()).toHaveLength(1);
  });

  it("validation: 1 to 50 keys of the kind:uuid form and nothing else in the body", async () => {
    const good = `research_finished:${seed.run1}`;
    const cases: unknown[] = [{ keys: [] }, { keys: ["research_finished:run_1"] }, { keys: [good.toUpperCase()] }, { keys: Array.from({ length: 51 }, () => good) }, { keys: [good], user_id: RESEARCHER }, { keys: [good], org_id: ORG_B }, {}, "not json"];
    for (const body of cases) {
      const res = await read(body);
      expect(res.status, JSON.stringify(body).slice(0, 60)).toBe(400);
      expect((await errorOf(res)).code).toBe("VALIDATION_FAILED");
    }
    expect((await errorOf(await read({ keys: [] }))).fields).toEqual({ keys: "Choose at least one notification" });
    expect(written()).toBe("[[],[]]");
  });
});

describe("guard: 401 without a session, 404 ORG_NOT_FOUND without an active membership", () => {
  it("every route", async () => {
    const calls = () => [list(), read({ keys: [`research_finished:${seed.run1}`] }), readAll({})];
    as(null);
    for (const res of await Promise.all(calls())) {
      expect(res.status).toBe(401);
      expect((await errorOf(res)).code).toBe("UNAUTHENTICATED");
    }
    for (const who of [NEWBIE, GONE]) {
      as(who);
      for (const res of await Promise.all(calls())) {
        expect(res.status).toBe(404);
        expect((await errorOf(res)).code).toBe("ORG_NOT_FOUND");
      }
    }
    expect(written()).toBe("[[],[]]");
  });

  it("the request can never choose the organization or the person", async () => {
    await result(await readAllRoute(new Request(`http://x/api/notifications/read-all?org_id=${ORG_B}&user_id=${RESEARCHER}`, { method: "POST", body: "{}" })));
    expect(store.notificationCursors.map((c) => [c.org_id, c.user_id])).toEqual([[ORG, ADMIN]]);
    const b = await bell(`?org_id=${ORG_B}`);
    expect(b.notifications.map((i) => i.key)).toEqual(ALL_KEYS());
  });
});
