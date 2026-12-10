/**
 * Typed API client for the Milestone 5 routes (route table and pinned answers: lib/contracts/draft.ts, decisions in project-docs/m5-kickoff.md).
 * Owner: WS-FE. Every JSON answer is validated with the contract schemas through the shared `request`; anything else becomes an ApiClientError.
 * Unknown extra fields in an answer are ignored (the schemas are not strict).
 *
 *   GET  /api/drafts/queue                    DraftQueue
 *   GET  /api/drafts/[id]                     DraftView
 *   GET  /api/companies/[id]/drafts           CompanyDrafts (newest version first)
 *   POST /api/drafts/generate                 DraftView (201) | GenerateDraftPending (202, development queue); Researcher or Admin only
 *   GET  /api/drafts/generate/[taskId]        DraftTaskStatus
 *   PUT  /api/drafts/[id]                     EditDraftInput -> 200 the NEW version as a DraftView; a failed edit is 400 VALIDATION_FAILED and saves nothing
 *   POST /api/drafts/[id]/approve|reject|revoke   ApproveDraftInput | RejectDraftInput | {}  -> 200 the updated DraftView
 *   POST /api/drafts/[id]/copy                CopyDraftInput -> CopyDraftResponse
 *   POST /api/drafts/export                   ExportDraftsInput -> 200 the CSV text (text/csv, Content-Disposition attachment), not JSON
 *
 * There is no bulk approve here and no send: this client has no function for either (AC29, AC67).
 */
import { z } from "zod";
import {
  ApproveDraftInput,
  CompanyDrafts,
  CopyDraftResponse,
  DraftQueue,
  DraftTaskStatus,
  DraftView,
  GenerateDraftPending,
  type DraftCopyFormat,
  type EditDraftInput,
  type RejectDraftInput,
} from "@/lib/contracts/draft";
import { ApiClientError, request, requestText } from "./api";

const enc = encodeURIComponent;

export const draftsApi = {
  /** Drafts waiting for a decision. Every role may read it; every action in it is for a reviewer or admin. */
  getQueue: () => request("GET", "/api/drafts/queue", DraftQueue),
  getDraft: (id: string) => request("GET", `/api/drafts/${enc(id)}`, DraftView),
  /** The versions of a company's draft, newest first. */
  getCompanyDrafts: (companyId: string) => request("GET", `/api/companies/${enc(companyId)}/drafts`, CompanyDrafts),

  /**
   * Researcher or Admin only (PRD 5.2): a person who holds only the Reviewer role gets 403. 201 the draft is there at once; 202 the AI step is
   * waiting in the development queue. 409 carries the plain reason nothing was written.
   */
  generate: (companyId: string) => request("POST", "/api/drafts/generate", z.union([DraftView, GenerateDraftPending]), { company_id: companyId }),
  /** Development queue only (CR-004). `done` carries the draft; a draft that failed its checks twice is `done` with state NEEDS_RESOLUTION. */
  getTask: (taskId: string) => request("GET", `/api/drafts/generate/${enc(taskId)}`, DraftTaskStatus),

  /**
   * An edit makes a new version and answers with it. A failed edit is a 400 VALIDATION_FAILED whose `fields` are keyed `subject` or `segments.<n>`
   * (0-based), and nothing is saved (m5-kickoff decision 9).
   */
  edit: (id: string, input: EditDraftInput) => request("PUT", `/api/drafts/${enc(id)}`, DraftView, input),

  /** `consent_confirmed: true` is required for a company in Germany (F5); the server refuses without it (409). */
  approve: (id: string, input: ApproveDraftInput = {}) => request("POST", `/api/drafts/${enc(id)}/approve`, DraftView, input),
  /** Asks for a reason (3 to 500 characters). */
  reject: (id: string, input: RejectDraftInput) => request("POST", `/api/drafts/${enc(id)}/reject`, DraftView, input),
  /** Only while the draft is APPROVED (before the first copy or export). */
  revoke: (id: string) => request("POST", `/api/drafts/${enc(id)}/revoke`, DraftView, {}),
  /** The text for the clipboard. The first copy of an APPROVED draft moves it to EXPORTED. */
  copy: (id: string, format: DraftCopyFormat) => request("POST", `/api/drafts/${enc(id)}/copy`, CopyDraftResponse, { format }),

  /**
   * A CSV of the chosen approved drafts of this organization. The approval view sends one id (its own draft), never a list of everything.
   * The answer is the CSV text itself; the file name comes from the Content-Disposition header.
   */
  async exportCsv(ids: string[]): Promise<{ csv: string; filename: string }> {
    const out = await requestText("POST", "/api/drafts/export", { draft_ids: ids });
    if (out.text.trim().length === 0) throw new ApiClientError(200, "INVALID_RESPONSE", "The server sent an unexpected response. Please try again.");
    return { csv: out.text, filename: out.filename ?? "drafts.csv" };
  },
};
