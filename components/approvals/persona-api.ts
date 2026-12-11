/**
 * Typed client for the three CR-014 routes (route table and pinned answers: lib/contracts/persona-score.ts, design: project-docs/cr014-persona-scoring.md §5).
 * Every JSON answer is checked with the contract schemas by the shared `request`; anything else becomes an ApiClientError.
 *
 *   GET  /api/drafts/[id]/persona-scores        PersonaScoreView (all roles; another organization's draft is a 404)
 *   POST /api/drafts/[id]/persona-scores        201 PersonaScoreView | 202 PersonaScorePending (development queue); 409 not scoreable or already pending; 429 no scorings left
 *   GET  /api/drafts/persona-scores/[taskId]    PersonaTaskStatus (development queue only)
 *
 * Advisory only: nothing here can change a draft or its decision. There is no function that approves, rejects or sends.
 */
import { z } from "zod";
import { PersonaScorePending, PersonaScoreView, PersonaTaskStatus } from "@/lib/contracts/persona-score";
import { request } from "@/lib/ui/api";

const enc = encodeURIComponent;

export const personaApi = {
  /** The scoring of this draft version: the latest result (kept while a newer attempt is pending or failed) and the state of the latest attempt. */
  get: (draftId: string) => request("GET", `/api/drafts/${enc(draftId)}/persona-scores`, PersonaScoreView),
  /** Starts (or repeats) a scoring. The body is empty (`{}`). 201 answers at once; 202 means the AI step waits in the development queue. */
  score: (draftId: string) => request("POST", `/api/drafts/${enc(draftId)}/persona-scores`, z.union([PersonaScoreView, PersonaScorePending]), {}),
  /** Development queue only. */
  getTask: (taskId: string) => request("GET", `/api/drafts/persona-scores/${enc(taskId)}`, PersonaTaskStatus),
};

export type PersonaApi = typeof personaApi;
