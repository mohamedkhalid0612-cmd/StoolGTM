/**
 * CR-018 phase F3, API half of the replies screen: GET /api/replies and PUT /api/replies/[id] (contract lib/contracts/replies.ts; kickoff project-docs/cr018-kickoff.md). Offline: the fake store, the
 * real route handlers called directly, no database, no network. The replies are seeded straight into the fake store (the reading and classifying are proved in cr018-replies-f3.test.ts).
 *
 * Proved here: only a Reviewer or an Admin gets in (a Researcher gets 403 and the refusal is audited as ROLE_DENIED, nobody signed in gets 401); the list is the organization's own, newest first, paged
 * by a cursor with the full total, filtered by `needs_you` (the default) or `all`, and refuses a bad query or a cursor that is not ours; the view carries exactly the contract's fields (the text and
 * the contact's name are shown here and nowhere else; the text is null after the retention time); HANDLED closes a reply that waits for a person and writes one audit row with the reply id only, twice
 * is the same answer, any other state is 409, a bad action or body is 400; another organization's reply is 404 with the body of an unknown id and is audited CROSS_ORG_ACCESS_DENIED; and the
 * personal data (text, name, link) never reaches an audit row or a log line.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HAND_OVER_REASONS, ReplyList, ReplyView, REPLY_LIST_MAX } from "@/lib/contracts";
import { GET as getReplies } from "@/app/api/replies/route";
import { PUT as putReply } from "@/app/api/replies/[id]/route";
import { GET as getBell } from "@/app/api/notifications/route";
import type { ContactRow } from "@/lib/domain/linkedin";
import {
  ADMIN,
  ADMIN_B,
  CONTACT_NAME,
  CONTACT_SLUG,
  CONTACT_URL,
  DAY,
  ORG,
  ORG_B,
  RESEARCHER,
  REVIEWER,
  UNKNOWN_ID,
  as,
  auditText,
  auditsOf,
  idp,
  newWorld,
  request,
  resetWorld,
  seedCompany,
  seedContact,
  type World,
} from "../../tests/support/cr016";
import type { FakeStore } from "./fake-store";
import { decodeReplyCursor, encodeReplyCursor, type ReplyRow } from "./reply-store";

const NOT_FOUND = { error: { code: "NOT_FOUND", message: "Not found" } };
const TEXT = "Please call my lawyer before we go on. zq-api-reply-text";
const SECRET_COMPANY = "ORG-B-SECRET-COMPANY";

let w: World;
let store: FakeStore;
let spies: ReturnType<typeof vi.spyOn>[] = [];

const list = (query = "") => getReplies(request("GET", undefined, `http://x/api/replies${query}`));
const handled = (id: string, body: unknown = { action: "HANDLED" }) => putReply(request("PUT", body, `http://x/api/replies/${id}`), idp(id));
const listed = async (query = "") => {
  const res = await list(query);
  expect(res.status).toBe(200);
  return ReplyList.parse(await res.json());
};
const stateOf = (id: string) => store.replies.find((r) => r.id === id)!.state;
const iso = (t: number) => new Date(t).toISOString();

interface Seed {
  companyId: string;
  contact: ContactRow;
}
async function seedPerson(org: string, name = "Acme Clinics"): Promise<Seed> {
  const companyId = await seedCompany(store, org, name);
  return { companyId, contact: seedContact(store, org, companyId, { name: CONTACT_NAME, slug: CONTACT_SLUG }) };
}

/** Stores one reply (as the real read does) and moves it to `state` through the store's own compare-and-set. */
async function seedReply(org: string, s: Seed, o: { text?: string; received_at?: string; state?: "NEW" | "CLASSIFIED" | "HANDED_OVER" | "CLOSED"; hand_over?: ReplyRow["hand_over"]; expires_at?: string } = {}): Promise<ReplyRow> {
  const received_at = o.received_at ?? w.now().toISOString();
  const text = o.text ?? `${TEXT} ${store.replies.length}`;
  const [row] = await store.insertReplies(org, [{ company_id: s.companyId, contact_id: s.contact.id, outreach_id: null, text, text_hash: `hash-${store.replies.length}-${received_at}`, received_at, expires_at: o.expires_at ?? iso(Date.parse(received_at) + 30 * DAY) }], received_at);
  const at = w.now().toISOString();
  const state = o.state ?? "HANDED_OVER";
  if (state !== "NEW") {
    const first = await store.updateReply(org, row!.id, "NEW", { state: state === "CLASSIFIED" ? "CLASSIFIED" : "HANDED_OVER", class: "OTHER", class_source: "rule", hand_over: o.hand_over ?? (state === "HANDED_OVER" ? ["LEGAL_OR_PRIVACY"] : []) }, at);
    if (!first) throw new Error("the seed move failed");
    if (state === "CLOSED") await store.updateReply(org, row!.id, "HANDED_OVER", { state: "CLOSED" }, at);
  }
  return store.replies.find((r) => r.id === row!.id)!;
}

beforeEach(() => {
  w = newWorld();
  store = w.store;
  spies = [vi.spyOn(console, "warn").mockImplementation(() => undefined), vi.spyOn(console, "error").mockImplementation(() => undefined), vi.spyOn(console, "log").mockImplementation(() => undefined)];
});
afterEach(() => {
  for (const s of spies) s.mockRestore();
  resetWorld();
});

describe("who may call", () => {
  it("Admin and Reviewer get the list; a Researcher gets 403 and the refusal is audited as ROLE_DENIED with no change; nobody signed in gets 401", async () => {
    const s = await seedPerson(ORG);
    const r = await seedReply(ORG, s);
    for (const who of [ADMIN, REVIEWER]) {
      as(store, who);
      expect((await list()).status, who).toBe(200);
    }
    as(store, RESEARCHER);
    expect((await list()).status).toBe(403);
    expect((await handled(r.id)).status).toBe(403);
    expect(stateOf(r.id)).toBe("HANDED_OVER");
    expect(auditsOf(store, "ROLE_DENIED")).toHaveLength(2);
    expect(auditsOf(store, "REPLY_HANDLED")).toHaveLength(0);
    as(store, null);
    expect((await list()).status).toBe(401);
    expect((await handled(r.id)).status).toBe(401);
  });
});

describe("GET /api/replies", () => {
  it("lists the organization's HANDED_OVER replies by default, newest first, with exactly the contract's fields; `all` lists every state; the total is the filter's full count", async () => {
    const s = await seedPerson(ORG, "Marigold Dental");
    const t = w.now().getTime();
    const old = await seedReply(ORG, s, { received_at: iso(t - 3 * DAY), state: "CLOSED" });
    const waiting = await seedReply(ORG, s, { received_at: iso(t - 2 * DAY), state: "CLASSIFIED" });
    const first = await seedReply(ORG, s, { received_at: iso(t - 1 * DAY), hand_over: ["PRICE_OR_CONTRACT", "LEGAL_OR_PRIVACY"] });
    const second = await seedReply(ORG, s, { received_at: iso(t - 1000) });
    const body = await listed();
    expect(body.items.map((i) => i.id)).toEqual([second.id, first.id]);
    expect(body.total).toBe(2);
    expect(body.next_cursor).toBeNull();
    const item = body.items[1]!;
    expect(Object.keys(item).sort()).toEqual(["answer_draft_id", "class", "company", "contact_id", "contact_name", "expires_at", "hand_over", "id", "received_at", "state", "text"]);
    expect(item).toMatchObject({
      id: first.id,
      company: { id: s.companyId, name: "Marigold Dental" },
      contact_id: s.contact.id,
      contact_name: CONTACT_NAME,
      text: first.text,
      state: "HANDED_OVER",
      class: "OTHER",
      hand_over: ["PRICE_OR_CONTRACT", "LEGAL_OR_PRIVACY"],
      answer_draft_id: null,
      received_at: first.received_at,
      expires_at: first.expires_at,
    });
    expect(ReplyView.safeParse(item).success).toBe(true);

    const all = await listed("?filter=all");
    expect(all.items.map((i) => i.id)).toEqual([second.id, first.id, waiting.id, old.id]);
    expect(all.total).toBe(4);
    expect(all.items.map((i) => i.state)).toEqual(["HANDED_OVER", "HANDED_OVER", "CLASSIFIED", "CLOSED"]);
    expect((await listed("?filter=needs_you")).items.map((i) => i.id)).toEqual([second.id, first.id]);
  });

  it("every hand-over reason of the contract comes through the store and the view unchanged, the ones the answer step adds (NOT_ALLOWED, CANNOT_RECORD, ANSWERING_OFF) included", async () => {
    const s = await seedPerson(ORG);
    await seedReply(ORG, s, { hand_over: [...HAND_OVER_REASONS] });
    const [item] = (await listed()).items;
    expect(item!.hand_over).toEqual([...HAND_OVER_REASONS]);
    expect(item!.hand_over).toEqual(expect.arrayContaining(["NOT_ALLOWED", "CANNOT_RECORD", "ANSWERING_OFF"]));
    expect(ReplyView.safeParse(item).success).toBe(true);
  });

  it("pages by a cursor: no row is skipped or repeated, the total stays the full count, and the last page has no cursor", async () => {
    const s = await seedPerson(ORG);
    const t = w.now().getTime();
    const ids: string[] = [];
    for (let i = 0; i < 5; i += 1) ids.push((await seedReply(ORG, s, { received_at: iso(t - (5 - i) * 1000) })).id);
    const newestFirst = [...ids].reverse();
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const body: ReplyList = await listed(`?limit=2${cursor ? `&cursor=${cursor}` : ""}`);
      expect(body.total).toBe(5);
      seen.push(...body.items.map((i) => i.id));
      cursor = body.next_cursor;
      pages += 1;
    } while (cursor !== null && pages < 10);
    expect(pages).toBe(3);
    expect(seen).toEqual(newestFirst);
    // a row that arrives between two pages never repeats or skips the rest
    const first = await listed("?limit=2");
    await seedReply(ORG, s, { received_at: iso(t + 5000) });
    const next = await listed(`?limit=2&cursor=${first.next_cursor}`);
    expect(next.items.map((i) => i.id)).toEqual(newestFirst.slice(2, 4));
  });

  it("refuses a bad query: a limit outside 1 to 50, a filter that is not one of the two, a query word the contract does not know, a cursor that is not ours", async () => {
    await seedReply(ORG, await seedPerson(ORG));
    for (const query of ["?limit=0", `?limit=${REPLY_LIST_MAX + 1}`, "?limit=abc", "?filter=everything", "?org_id=" + ORG_B, "?cursor="]) {
      const res = await list(query);
      expect(res.status, query).toBe(400);
    }
    for (const cursor of ["not-a-cursor", Buffer.from("no-separator", "utf8").toString("base64url"), Buffer.from("not a time|0e1e1e1e-0000-4000-8000-000000000001", "utf8").toString("base64url"), "x".repeat(201)]) {
      const res = await list(`?cursor=${encodeURIComponent(cursor)}`);
      expect(res.status, cursor).toBe(400);
    }
    expect(decodeReplyCursor(encodeReplyCursor({ received_at: w.now().toISOString(), id: "0e1e1e1e-0000-4000-8000-000000000001" }))).toEqual({ received_at: w.now().toISOString(), id: "0e1e1e1e-0000-4000-8000-000000000001" });
  });

  it("a cursor is a strict ISO 8601 time and a lower-case uuid; anything that could reach a filter as more than a value is refused with the same 400 (review fix 10)", async () => {
    await seedReply(ORG, await seedPerson(ORG));
    const id = "0e1e1e1e-0000-4000-8000-000000000001";
    const at = "2026-12-16T09:00:00.000Z";
    const make = (time: string, rowId: string) => Buffer.from(`${time}|${rowId}`, "utf8").toString("base64url");
    const bad: [string, string][] = [
      [`${at}",id.eq.x`, id],
      ["2026-12-16T09:00:00.000Z,id.neq.0", id],
      [`${at}),or(id.gt.0`, id],
      ["Dec 16 2026", id],
      ["2026-12-16", id],
      ["2026-12-16 09:00:00", id],
      ["2026-12-16T09:00:00", id], // no zone
      ["2026-13-16T09:00:00Z", id],
      ["2026-12-16T25:00:00Z", id],
      ["2026-12-16T09:00:00.1234567Z", id],
      [`${at}\n`, id],
      [at, `${id}",id.eq.${id}`],
      [at, "not-a-uuid-at-all"],
      [at, id.toUpperCase()],
      [at, "0e1e1e1e-0000-4000-8000-0000000000"],
      [at, `x,id.eq.${id}`],
      [at, `${id} `],
      [at, "reply000-0000-4000-8000-000000000001"], // not hex
    ];
    for (const [time, rowId] of bad) {
      expect(decodeReplyCursor(make(time, rowId)), `${time} | ${rowId}`).toBeNull();
      const res = await list(`?cursor=${encodeURIComponent(make(time, rowId))}`);
      expect(res.status, `${time} | ${rowId}`).toBe(400);
    }
    // what the database writes, and what toISOString writes, still work
    for (const ok of [at, "2026-12-16T09:00:00+00:00", "2026-12-16T09:00:00.123456+00:00", "2026-12-16T10:00:00+01:00", "2026-12-16T09:00:00Z"]) {
      expect(decodeReplyCursor(make(ok, id)), ok).toEqual({ received_at: ok, id });
      expect((await list(`?cursor=${encodeURIComponent(make(ok, id))}`)).status, ok).toBe(200);
    }
  });

  it("never shows another organization's replies or names, and a query that names another organization is refused", async () => {
    const mine = await seedPerson(ORG);
    const theirs = await seedPerson(ORG_B, SECRET_COMPANY);
    const own = await seedReply(ORG, mine);
    const foreign = await seedReply(ORG_B, theirs);
    const text = JSON.stringify([await (await list("?filter=all")).json()]);
    expect(text).toContain(own.id);
    expect(text).not.toContain(foreign.id);
    expect(text).not.toContain(SECRET_COMPANY);
    as(store, ADMIN_B);
    const b = await listed("?filter=all");
    expect(b.items.map((i) => i.id)).toEqual([foreign.id]);
    expect(b.total).toBe(1);
  });

  it("the text is null once the retention time has passed (the class, the state and the times stay), and the list never carries the hash, the class source or the organization", async () => {
    const s = await seedPerson(ORG);
    const r = await seedReply(ORG, s, { expires_at: iso(w.now().getTime() - 1000) });
    expect(await store.purgeExpiredReplies(w.now().toISOString(), 10)).toBe(1);
    const [item] = (await listed()).items;
    expect(item).toMatchObject({ id: r.id, text: null, state: "HANDED_OVER", class: "OTHER" });
    const raw = JSON.stringify(await (await list("?filter=all")).json());
    for (const hidden of ["text_hash", "class_source", "org_id", "classify_attempts", "hash-"]) expect(raw, hidden).not.toContain(hidden);
  });
});

describe("PUT /api/replies/[id]", () => {
  it("HANDLED closes a reply that waits for a person, writes one audit row with the reply id only, and takes it off the needs-you list and out of the bell", async () => {
    const s = await seedPerson(ORG);
    const r = await seedReply(ORG, s);
    const bellBefore = await (await getBell(new Request("http://x/api/notifications"))).json();
    expect(JSON.stringify(bellBefore)).toContain(`reply_needs_you:${r.id}`);

    as(store, REVIEWER);
    const res = await handled(r.id);
    expect(res.status).toBe(200);
    const view = ReplyView.parse(await res.json());
    expect(view).toMatchObject({ id: r.id, state: "CLOSED", contact_name: CONTACT_NAME, text: r.text });
    expect(stateOf(r.id)).toBe("CLOSED");
    expect(auditsOf(store, "REPLY_HANDLED")).toEqual([{ orgId: ORG, actor: REVIEWER, action: "REPLY_HANDLED", targetType: "reply", targetId: r.id, details: { reply_id: r.id } }]);
    expect((await listed()).items).toEqual([]);
    expect((await listed("?filter=all")).items.map((i) => i.state)).toEqual(["CLOSED"]);
    as(store, ADMIN);
    expect(JSON.stringify(await (await getBell(new Request("http://x/api/notifications"))).json())).not.toContain(`reply_needs_you:${r.id}`);
    // the contact is untouched: closing a reply does not stop the person or close the thread
    expect(store.linkedinContacts.find((c) => c.id === s.contact.id)).toMatchObject({ do_not_contact: false, thread_closed_at: null });
  });

  it("the same call twice is the same answer and writes nothing more; a reply that is not waiting for a person (NEW, CLASSIFIED) is 409 and unchanged", async () => {
    const s = await seedPerson(ORG);
    const r = await seedReply(ORG, s);
    expect((await handled(r.id)).status).toBe(200);
    const again = await handled(r.id);
    expect(again.status).toBe(200);
    expect(ReplyView.parse(await again.json()).state).toBe("CLOSED");
    expect(auditsOf(store, "REPLY_HANDLED")).toHaveLength(1);

    for (const state of ["NEW", "CLASSIFIED"] as const) {
      const other = await seedReply(ORG, s, { state });
      const res = await handled(other.id);
      expect(res.status, state).toBe(409);
      expect(await res.json()).toEqual({ error: { code: "CONFLICT", message: "This reply is not waiting for a person." } });
      expect(stateOf(other.id)).toBe(state);
    }
    expect(auditsOf(store, "REPLY_HANDLED")).toHaveLength(1);
  });

  it("a reply that changed while the call was running is answered as it is now: closed by somebody else is the same view, anything else is 409", async () => {
    const s = await seedPerson(ORG);
    const r = await seedReply(ORG, s);
    const real = store.updateReply;
    store.updateReply = async (...a) => {
      await real(a[0], a[1], "HANDED_OVER", { state: "CLOSED" }, a[4]); // somebody else closed it first
      return real(...a);
    };
    const res = await handled(r.id);
    expect(res.status).toBe(200);
    expect(ReplyView.parse(await res.json()).state).toBe("CLOSED");
    expect(auditsOf(store, "REPLY_HANDLED")).toHaveLength(0); // that person's call wrote it, not this one
  });

  it("refuses a body that is not exactly { action: \"HANDLED\" }: another action, an extra field (state, text, org_id), no body, a body that is not JSON", async () => {
    const r = await seedReply(ORG, await seedPerson(ORG));
    for (const body of [{ action: "CLOSE" }, { action: "HANDLED", state: "NEW" }, { action: "HANDLED", text: "x" }, { action: "HANDLED", org_id: ORG_B }, {}, { action: null }, []]) {
      expect((await handled(r.id, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await putReply(new Request("http://x/api/replies/x", { method: "PUT", body: "not json" }), idp(r.id))).status).toBe(400);
    expect((await putReply(new Request("http://x/api/replies/x", { method: "PUT" }), idp(r.id))).status).toBe(400);
    expect(stateOf(r.id)).toBe("HANDED_OVER");
  });

  it("another organization's reply is 404 with the body of an unknown id, changes nothing, and is audited CROSS_ORG_ACCESS_DENIED with the id only; an id that is not a uuid is 404 and not audited", async () => {
    const theirs = await seedPerson(ORG_B, SECRET_COMPANY);
    const foreign = await seedReply(ORG_B, theirs);
    const a = await handled(foreign.id);
    const b = await handled(UNKNOWN_ID);
    expect(a.status).toBe(404);
    expect(await a.json()).toEqual(NOT_FOUND);
    expect(await b.json()).toEqual(NOT_FOUND);
    expect(stateOf(foreign.id)).toBe("HANDED_OVER");
    expect(auditsOf(store, "CROSS_ORG_ACCESS_DENIED")).toEqual([{ orgId: ORG, actor: ADMIN, action: "CROSS_ORG_ACCESS_DENIED", targetType: "reply", targetId: foreign.id }]);
    expect((await handled("not-a-uuid")).status).toBe(404);
    expect(auditsOf(store, "CROSS_ORG_ACCESS_DENIED")).toHaveLength(1);
    expect(auditsOf(store, "REPLY_HANDLED")).toHaveLength(0);
  });
});

describe("privacy", () => {
  it("the reply text, the contact's name and the profile link are in the screen's answers and nowhere else: not in an audit row, not in a log line, not in an error body", async () => {
    const theirs = await seedPerson(ORG_B, SECRET_COMPANY);
    const foreign = await seedReply(ORG_B, theirs);
    const s = await seedPerson(ORG);
    const r = await seedReply(ORG, s);
    const errors = [await handled(foreign.id), await handled("nope"), await list("?limit=0"), await list("?cursor=bad")];
    expect((await handled(r.id)).status).toBe(200);
    const sink = `${auditText(store)}${JSON.stringify(spies.map((x) => x.mock.calls))}${(await Promise.all(errors.map((e) => e.text()))).join("")}`;
    for (const secret of ["zq-api-reply-text", "lawyer", CONTACT_NAME, "Zephyrwood", CONTACT_SLUG, CONTACT_URL, SECRET_COMPANY]) expect(sink, secret).not.toContain(secret);
  });
});
