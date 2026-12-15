/**
 * Typed API client for the CR-015 phase D follow-up route (route table and pinned answers: lib/contracts/followup.ts, decisions in project-docs/cr015-kickoff.md).
 * Owner: WS-FE. Every answer is validated with the contract schemas through the shared `request`; anything else becomes an ApiClientError.
 *
 *   POST /api/drafts/follow-up      { outreach_id } -> DraftView (201) | GenerateDraftPending (202, development queue)   Researcher or Admin only
 *   GET  /api/drafts/generate/[taskId]               the existing poll route: a follow-up task answers like a first-draft task (draftsApi.getTask)
 *
 * The request names the SENT FIRST MESSAGE (`OutreachMessageView.id`), never a company: the server finds the company and the facts itself. A call while the
 * newest follow-up version is waiting, approved or exported is a 409 with a plain reason; a call while it is ready, rejected, revoked, voided or needs a
 * person writes a NEW version (Write again). To wait for a 202 answer use `requestFollowUpAndWait` (lib/ui/drafts-generate.ts), which polls like a first draft.
 */
import { z } from "zod";
import { DraftView, GenerateDraftPending } from "@/lib/contracts/draft";
import type { FollowUpDraftInput } from "@/lib/contracts/followup";
import { request } from "./api";

export const followUpApi = {
  /** 201 the follow-up draft is there at once; 202 the AI step is waiting in the development queue. 403 for a person who holds only the Reviewer role. */
  request: (outreachId: string) => request("POST", "/api/drafts/follow-up", z.union([DraftView, GenerateDraftPending]), { outreach_id: outreachId } satisfies FollowUpDraftInput),
};
