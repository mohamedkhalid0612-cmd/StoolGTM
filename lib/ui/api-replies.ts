/**
 * Typed API client for the CR-018 Replies routes (route table, roles and the fixed sentences: lib/contracts/replies.ts; design in project-docs/cr018-kickoff.md). Owner: WS-FE. Every answer is
 * validated with the contract schemas through the shared `request`; anything else becomes an ApiClientError that carries the server's own sentence, which the screen shows as it is.
 *
 *   GET /api/replies?filter=&limit=&cursor=   ReplyList   (Reviewer or Admin; a Researcher gets 403: a reply names a person)
 *   PUT /api/replies/:id  { action: "HANDLED" }   ReplyView   (Reviewer or Admin; the only change a person may make)
 *
 * A reply's text and the contact's name are personal data: this client passes them to the screen and keeps no copy and writes no log. There is no function here that writes to LinkedIn.
 */
import { ReplyList, ReplyView, type ReplyQuery } from "@/lib/contracts/replies";
import { request } from "./api";

const enc = encodeURIComponent;

export const repliesApi = {
  /** One page of replies, newest first. `needs_you` is the replies a person must act on; `all` is every stored reply. `cursor` is the previous answer's `next_cursor`. */
  list: (q: { filter?: ReplyQuery["filter"]; limit?: number; cursor?: string | null } = {}) => {
    const p = new URLSearchParams();
    if (q.filter) p.set("filter", q.filter);
    if (q.limit !== undefined) p.set("limit", String(q.limit));
    if (q.cursor) p.set("cursor", q.cursor);
    const s = p.toString();
    return request("GET", `/api/replies${s ? `?${s}` : ""}`, ReplyList);
  },
  /** "I dealt with this on LinkedIn": the server closes the reply and answers with it. The screen waits for this answer; it never shows the change before. */
  markHandled: (id: string) => request("PUT", `/api/replies/${enc(id)}`, ReplyView, { action: "HANDLED" as const }),
};
