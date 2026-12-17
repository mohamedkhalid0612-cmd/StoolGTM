/**
 * The Replies client against the practice-mode server (lib/ui/mocks/replies.ts), which follows lib/contracts/replies.ts: Reviewer and Admin read the list and press "I dealt with this"; a
 * Researcher gets 403 on both; "Needs you" is the replies waiting for a person, "All" is every reply; the list is newest first and read a page at a time with a cursor; the one change is
 * HANDED_OVER to CLOSED; another reply or an unknown id is refused with a plain sentence; every sample set is valid for the contract. Nothing here talks to LinkedIn. Owner: WS-FE.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupServer } from "msw/node";
import { ReplyList, ReplyView, REPLY_CLASSES, REPLY_STATES, HAND_OVER_REASONS } from "@/lib/contracts/replies";
import type { Role } from "@/lib/contracts/status";
import { ApiClientError, setApiBaseUrl } from "./api";
import { repliesApi } from "./api-replies";
import { createHandlers } from "./mocks/handlers";
import { REPLY_CURSOR_MESSAGE, REPLY_NOT_WAITING_MESSAGE } from "./mocks/replies";
import { seedReplies } from "./mocks/replies-seed";
import { createMockDb } from "./mocks/state";

const db = createMockDb({ signedIn: true });
const server = setupServer(...createHandlers(db));

beforeAll(() => {
  setApiBaseUrl("http://localhost:3000");
  server.listen({ onUnhandledRequest: "error" });
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function fresh(seed: string, roles: Role[] = ["admin"]) {
  Object.assign(db, createMockDb({ signedIn: true, roles }));
  db.linkedin = undefined; // Object.assign keeps keys the new database does not have
  db.autopilot = undefined;
  db.replies = undefined;
  db.drafts = [];
  seedReplies(db, seed);
}
beforeEach(() => fresh("replies"));

const refusal = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof ApiClientError) return e;
    throw e;
  }
  throw new Error("expected the call to be refused");
};

describe("reading", () => {
  it("'Needs you' is the replies waiting for a person, newest first, in the shape of the contract", async () => {
    const page = ReplyList.parse(await repliesApi.list({ filter: "needs_you" }));
    expect(page.total).toBe(10);
    expect(page.items.every((r) => r.state === "HANDED_OVER")).toBe(true);
    expect(page.items.map((r) => r.received_at)).toEqual([...page.items.map((r) => r.received_at)].sort().reverse());
    expect(page.next_cursor).toBeNull();
  });

  it("'needs_you' is the default", async () => {
    expect((await repliesApi.list()).total).toBe(10);
  });

  it("'All' has every stored reply, every class, every state and every hand-over reason on at least one", async () => {
    const all = ReplyList.parse(await repliesApi.list({ filter: "all", limit: 50 }));
    expect(all.total).toBe(all.items.length);
    expect(new Set(all.items.map((r) => r.class))).toEqual(new Set([...REPLY_CLASSES, null]));
    expect(new Set(all.items.map((r) => r.state))).toEqual(new Set(REPLY_STATES));
    const reasons = new Set(all.items.flatMap((r) => r.hand_over));
    for (const reason of HAND_OVER_REASONS) expect(reasons.has(reason), reason).toBe(true);
  });

  it("one reply has no text any more (removed after 30 days) and one holds tags that the page must show as words", async () => {
    const all = await repliesApi.list({ filter: "all", limit: 50 });
    expect(all.items.some((r) => r.text === null && new Date(r.expires_at).getTime() < Date.now())).toBe(true);
    expect(all.items.some((r) => r.text?.includes("<script>"))).toBe(true);
  });

  it("some replies have an answer draft (a draft of sequence 3 in the same set)", async () => {
    const all = await repliesApi.list({ filter: "all", limit: 50 });
    const withAnswer = all.items.filter((r) => r.answer_draft_id !== null);
    expect(withAnswer.length).toBeGreaterThanOrEqual(3);
    for (const r of withAnswer) expect(db.drafts.find((d) => d.id === r.answer_draft_id)?.sequence).toBe(3);
  });

  it("is read a page at a time, and the pages add up to the whole list without repeats", async () => {
    fresh("replies-many");
    const first = await repliesApi.list({ filter: "needs_you", limit: 20 });
    expect(first.items).toHaveLength(20);
    expect(first.total).toBe(45);
    const ids = [...first.items.map((r) => r.id)];
    let cursor = first.next_cursor;
    let guard = 0;
    while (cursor && guard++ < 10) {
      const page = await repliesApi.list({ filter: "needs_you", limit: 20, cursor });
      ids.push(...page.items.map((r) => r.id));
      cursor = page.next_cursor;
    }
    expect(ids).toHaveLength(45);
    expect(new Set(ids).size).toBe(45);
  });

  it("a cursor that is not one of ours is refused (400) with the server's sentence on the field", async () => {
    const err = await refusal(repliesApi.list({ cursor: "not-a-number" }));
    expect(err.status).toBe(400);
    expect(err.message).toBe("Some filters are invalid.");
    expect(err.fields.cursor).toBe(REPLY_CURSOR_MESSAGE);
  });

  it("the empty set has no reply under either switch, and the quiet set has none that waits", async () => {
    fresh("replies-empty");
    expect((await repliesApi.list({ filter: "all" })).total).toBe(0);
    fresh("replies-quiet");
    expect((await repliesApi.list({ filter: "needs_you" })).total).toBe(0);
    expect((await repliesApi.list({ filter: "all", limit: 50 })).total).toBeGreaterThan(5);
  });
});

describe("roles", () => {
  it("a Reviewer reads and marks; a Researcher gets 403 on both and nothing changes", async () => {
    fresh("replies", ["reviewer"]);
    const [first] = (await repliesApi.list()).items;
    expect(ReplyView.parse(await repliesApi.markHandled(first.id)).state).toBe("CLOSED");

    fresh("replies", ["researcher"]);
    expect((await refusal(repliesApi.list())).status).toBe(403);
    const waiting = db.replies!.find((r) => r.state === "HANDED_OVER")!;
    expect((await refusal(repliesApi.markHandled(waiting.id))).status).toBe(403);
    expect(waiting.state).toBe("HANDED_OVER");
  });

  it("a signed-out person gets 401", async () => {
    db.signedIn = false;
    expect((await refusal(repliesApi.list())).status).toBe(401);
  });
});

describe("I dealt with this on LinkedIn", () => {
  it("closes a reply that waits and answers with it; it leaves 'Needs you' and stays under 'All'", async () => {
    const before = await repliesApi.list({ filter: "needs_you" });
    const target = before.items[0];
    const closed = ReplyView.parse(await repliesApi.markHandled(target.id));
    expect(closed).toMatchObject({ id: target.id, state: "CLOSED" });
    const after = await repliesApi.list({ filter: "needs_you" });
    expect(after.total).toBe(before.total - 1);
    expect(after.items.some((r) => r.id === target.id)).toBe(false);
    expect((await repliesApi.list({ filter: "all", limit: 50 })).items.find((r) => r.id === target.id)?.state).toBe("CLOSED");
  });

  // The rules of app/api/replies/[id]/route.ts and lib/server/replies-service.ts: HANDED_OVER to CLOSED; CLOSED answers the same view again (200); any other state is 409; an unknown id is 404.
  it("a reply in a state that does not wait for a person is refused with the server's sentence (409), and nothing changes", async () => {
    const other = db.replies!.find((r) => r.state !== "HANDED_OVER" && r.state !== "CLOSED")!;
    const err = await refusal(repliesApi.markHandled(other.id));
    expect(err.status).toBe(409);
    expect(err.message).toBe(REPLY_NOT_WAITING_MESSAGE);
    expect(REPLY_NOT_WAITING_MESSAGE).toBe("This reply is not waiting for a person.");
    expect(other.state).not.toBe("CLOSED");
  });

  it("a reply that is already closed answers 200 with the same view again, and nothing changes (the same call twice is harmless)", async () => {
    const closed = db.replies!.find((r) => r.state === "CLOSED")!;
    const again = ReplyView.parse(await repliesApi.markHandled(closed.id));
    expect(again).toMatchObject({ id: closed.id, state: "CLOSED" });
    const target = db.replies!.find((r) => r.state === "HANDED_OVER")!;
    const first = ReplyView.parse(await repliesApi.markHandled(target.id));
    expect(ReplyView.parse(await repliesApi.markHandled(target.id))).toEqual(first);
  });

  it("an unknown id is a 404 with the server's bare words, and a body that breaks the contract is a 400 before the id is looked up", async () => {
    const err = await refusal(repliesApi.markHandled("00000000-0000-4000-c000-999999999999"));
    expect(err.status).toBe(404);
    expect(err.message).toBe("Not found");
    const res = await fetch("http://localhost:3000/api/replies/00000000-0000-4000-c000-999999999999", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "REOPEN" }) });
    expect(res.status).toBe(400);
  });

  it("the refusal carries no name and no text of the reply", async () => {
    const other = db.replies!.find((r) => r.state !== "HANDED_OVER" && r.state !== "CLOSED" && r.text)!;
    const err = await refusal(repliesApi.markHandled(other.id));
    expect(err.message).not.toContain(other.contact_name);
    expect(err.message).not.toContain(other.text!);
  });
});
