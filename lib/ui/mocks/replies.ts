/**
 * Mock Replies routes (CR-018 phases F3 and F4), following lib/contracts/replies.ts:
 *   GET /api/replies?filter=&limit=&cursor=   -> ReplyList
 *   PUT /api/replies/:id  { action: "HANDLED" } -> ReplyView
 *
 * The real rules live in lib/server (WS-BE). This mock imitates their SHAPE so the Replies page can be seen without the server. Only a Reviewer or an Admin reads or changes a reply (a
 * Researcher gets 403: a reply holds a person's name and words). "Needs you" is the replies in the state HANDED_OVER; "All" is every stored reply. Newest first. The cursor is the number of
 * rows already read (anything that is not a whole number is refused). The one change a person may make is "I dealt with this on LinkedIn": a reply that waits for a person is closed; any other
 * reply is refused with a plain sentence (409), an unknown id is a 404. Nothing is ever written to LinkedIn.
 *
 * Agrees with app/api/replies/** and lib/server/replies-service.ts: a Researcher is 403 "Your role does not allow this action."; a bad filter or page marker is 400 "Some filters are invalid."
 * with the field named; the body of a change is checked first (400 "Some fields are missing or invalid."), then the id (404 "Not found"); a reply that is already CLOSED answers 200 with the same
 * view again and changes nothing (the same call twice is harmless); a reply in any other state is 409 "This reply is not waiting for a person.".
 *
 * Privacy: a reply's text is personal data. The mock keeps it only in the sample set (mocks/replies-seed.ts) and in the answer to a list request. It is never logged and never put into an error text.
 *
 * Sample sets: `?mock-seed=replies`, `replies-empty`, `replies-quiet`, `replies-many` (see mocks/replies-seed.ts).
 */
import { http, HttpResponse } from "msw";
import { ReplyPatch, ReplyQuery, type ReplyList, type ReplyView } from "@/lib/contracts/replies";
import type { ApiErrorCode } from "@/lib/contracts/org";
import type { Role } from "@/lib/contracts/status";
import { saveMockDb, type MockDb } from "./state";

function fail(status: number, code: ApiErrorCode, message: string, fields?: Record<string, string>) {
  return HttpResponse.json({ error: { code, message, ...(fields ? { fields } : {}) } }, { status });
}

/** The server's 409 when a reply that does not wait for a person (and is not closed) is marked as dealt with (fixed words, no name and no text). The same words as lib/server/replies-service.ts. */
export const REPLY_NOT_WAITING_MESSAGE = "This reply is not waiting for a person.";
/** The page marker the server refuses (its own sentence). */
export const REPLY_CURSOR_MESSAGE = "This page marker is not valid. Start from the first page.";

/** The stored replies of the mock organization (stored state written before CR-018 has none). */
export const repliesOf = (db: MockDb): ReplyView[] => (db.replies ??= []);

export function repliesHandlers(db: MockDb) {
  const deny = () => {
    if (!db.signedIn) return fail(401, "UNAUTHENTICATED", "Your session has ended. Please sign in again.");
    if (!db.hasOrg) return fail(404, "ORG_NOT_FOUND", "You do not have an organization yet.");
    const allowed: Role[] = ["admin", "reviewer"];
    if (!db.roles.some((r) => allowed.includes(r))) return fail(403, "FORBIDDEN", "Your role does not allow this action.");
    return null;
  };
  const invalid = (issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }>, message = "Some fields are missing or invalid.") => {
    const fields: Record<string, string> = {};
    for (const i of issues) fields[i.path.length ? i.path.join(".") : "_"] ??= i.message;
    return fail(400, "VALIDATION_FAILED", message, fields);
  };

  return [
    http.get("*/api/replies", ({ request }) => {
      const denied = deny();
      if (denied) return denied;
      const parsed = ReplyQuery.safeParse(Object.fromEntries(new URL(request.url).searchParams));
      if (!parsed.success) return invalid(parsed.error.issues, "Some filters are invalid.");
      const all = [...repliesOf(db)].sort((a, b) => b.received_at.localeCompare(a.received_at));
      const kept = parsed.data.filter === "needs_you" ? all.filter((r) => r.state === "HANDED_OVER") : all;
      const start = parsed.data.cursor === undefined ? 0 : /^\d{1,6}$/.test(parsed.data.cursor) ? Number(parsed.data.cursor) : -1;
      if (start < 0) return fail(400, "VALIDATION_FAILED", "Some filters are invalid.", { cursor: REPLY_CURSOR_MESSAGE });
      const items = kept.slice(start, start + parsed.data.limit).map((r) => ({ ...r, hand_over: [...r.hand_over], company: { ...r.company } }));
      const next = start + items.length;
      const body: ReplyList = { items, next_cursor: next < kept.length ? String(next) : null, total: kept.length };
      return HttpResponse.json(body);
    }),

    http.put("*/api/replies/:id", async ({ params, request }) => {
      const denied = deny();
      if (denied) return denied;
      // The server checks the body before it looks for the id.
      const parsed = ReplyPatch.safeParse(await request.json().catch(() => ({})));
      if (!parsed.success) return invalid(parsed.error.issues);
      const reply = repliesOf(db).find((r) => r.id === params.id);
      if (!reply) return fail(404, "NOT_FOUND", "Not found");
      if (reply.state !== "CLOSED") {
        if (reply.state !== "HANDED_OVER") return fail(409, "CONFLICT", REPLY_NOT_WAITING_MESSAGE);
        reply.state = "CLOSED";
        saveMockDb();
      }
      return HttpResponse.json({ ...reply, hand_over: [...reply.hand_over], company: { ...reply.company } });
    }),
  ];
}
