/**
 * CR-018 phase F3: the replies screen's data (contract lib/contracts/replies.ts, `ReplyQuery`, `ReplyList`, `ReplyPatch`, `ReplyView`).
 *   GET /api/replies?filter=&limit=&cursor=   the organization's replies, newest first (`needs_you`: only the ones handed to a person)
 *   PUT /api/replies/[id]                     a person says "I dealt with this on LinkedIn": a reply that waits for a person is closed
 * Reviewer and Admin only (a Researcher is 403 and the refusal is audited as ROLE_DENIED by `requireRole`): a reply's text and the contact's name are personal data and this is the one place they
 * are shown. The organization comes from the session, never from the request; another organization's reply is 404 with the body of an unknown id, and the attempt is audited as
 * CROSS_ORG_ACCESS_DENIED (ids only).
 *
 * PRIVACY (binding): the audit row of a change holds the reply id and nothing else. No text, name or link is written to an audit row, a log line or an error text. After the retention time `text`
 * is null; the class, the state and the times stay.
 *
 * What a person may change: only the state HANDED_OVER, to CLOSED. A reply that is already CLOSED answers the same view again (the same call twice changes nothing and writes nothing more).
 * A reply in any other state is not waiting for a person: 409.
 */
import { REPLY_CLASSES, type ReplyList, type ReplyQuery, type ReplyView } from "@/lib/contracts";
import { DRAFT_REVIEWER_ROLES } from "@/lib/domain/draft-states";
import { hasAnyRole } from "@/lib/domain/roles";
import type { SessionContext } from "./auth";
import { getDeps } from "./deps";
import { ApiError, notFound } from "./errors";
import { linkedinNow } from "./linkedin-clock";
import { decodeReplyCursor, type ReplyJoined } from "./reply-store";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FORBIDDEN_MESSAGE = "Only a Reviewer or an Admin can see the replies.";
export const REPLY_NOT_WAITING_MESSAGE = "This reply is not waiting for a person.";

const iso = (s: string): string => new Date(s).toISOString();

/** The screen's form of a stored reply. The text is null once its retention time has passed. */
export function toReplyView(r: ReplyJoined): ReplyView {
  return {
    id: r.id,
    company: { id: r.company_id, name: r.company_name },
    contact_id: r.contact_id,
    contact_name: r.contact_name,
    received_at: iso(r.received_at),
    text: r.text,
    state: r.state,
    class: r.class !== null && (REPLY_CLASSES as readonly string[]).includes(r.class) ? r.class : null,
    hand_over: [...r.hand_over],
    answer_draft_id: r.answer_draft_id,
    expires_at: iso(r.expires_at),
  };
}

function requireReviewer(ctx: SessionContext): void {
  // `requireRole` in the route already refused everybody else; this keeps the service safe when it is called from somewhere else.
  if (!hasAnyRole(ctx.roles, DRAFT_REVIEWER_ROLES)) throw new ApiError("FORBIDDEN", FORBIDDEN_MESSAGE);
}

/** GET /api/replies. Paged, newest first, with the full total of the filter. */
export async function listRepliesForPerson(ctx: SessionContext, query: ReplyQuery): Promise<ReplyList> {
  requireReviewer(ctx);
  if (query.cursor !== undefined && decodeReplyCursor(query.cursor) === null) {
    throw new ApiError("VALIDATION_FAILED", "Some filters are invalid.", { cursor: "This page marker is not valid. Start from the first page." });
  }
  const { store } = await getDeps();
  const page = await store.listReplies(ctx.org.id, { filter: query.filter, limit: query.limit, cursor: query.cursor });
  return { items: page.rows.map(toReplyView), next_cursor: page.next_cursor, total: page.total };
}

/** PUT /api/replies/[id]: the person dealt with the reply on LinkedIn (the route has already checked that the body is `{ action: "HANDLED" }`, the only change the contract allows). */
export async function handleReply(ctx: SessionContext, id: string): Promise<ReplyView> {
  requireReviewer(ctx);
  const { store } = await getDeps();
  if (!UUID.test(id)) throw notFound();
  const reply = await store.getReply(ctx.org.id, id);
  if (!reply) {
    if (await store.existsInOtherOrg("reply", id, ctx.org.id)) {
      await store.audit({ orgId: ctx.org.id, actor: ctx.user.id, action: "CROSS_ORG_ACCESS_DENIED", targetType: "reply", targetId: id });
    }
    throw notFound();
  }
  if (reply.state === "CLOSED") return toReplyView(reply); // already dealt with: the same answer again, nothing written
  if (reply.state !== "HANDED_OVER") throw new ApiError("CONFLICT", REPLY_NOT_WAITING_MESSAGE);

  const closed = await store.updateReply(ctx.org.id, id, "HANDED_OVER", { state: "CLOSED" }, linkedinNow().toISOString());
  if (!closed) {
    // Somebody else changed it a moment ago: answer what it is now (closed by the other person: the same view; anything else: not waiting).
    const now = await store.getReply(ctx.org.id, id);
    if (now?.state === "CLOSED") return toReplyView(now);
    throw new ApiError("CONFLICT", REPLY_NOT_WAITING_MESSAGE);
  }
  await store.audit({ orgId: ctx.org.id, actor: ctx.user.id, action: "REPLY_HANDLED", targetType: "reply", targetId: id, details: { reply_id: id } });
  return toReplyView({ ...reply, ...closed });
}
