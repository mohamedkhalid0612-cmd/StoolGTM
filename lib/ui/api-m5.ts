/**
 * Typed API client for the Milestone 5 routes (route table: lib/contracts/draft.ts, decisions in project-docs/m5-kickoff.md). Owner: WS-FE.
 * Every JSON answer is validated with the contract schemas through the shared `request`; anything else becomes an ApiClientError.
 *
 *   GET  /api/drafts/queue                    DraftQueue
 *   GET  /api/drafts/[id]                     DraftView
 *   GET  /api/companies/[id]/drafts           CompanyDrafts (newest version first)
 *   POST /api/drafts/generate                 DraftView (201) | GenerateDraftPending (202, development queue)
 *   GET  /api/drafts/generate/[taskId]        DraftTaskStatus
 *   PUT  /api/drafts/[id]                     EditDraftInput  -> the new version (a failed edit is VALIDATION_FAILED and saves nothing)
 *   POST /api/drafts/[id]/approve|reject|revoke   ApproveDraftInput | RejectDraftInput | {}
 *   POST /api/drafts/[id]/copy                CopyDraftInput -> CopyDraftResponse
 *   POST /api/drafts/export                   ExportDraftsInput -> a CSV
 *
 * Not in the contract, so handled defensively (listed as open questions in the WS-FE report):
 *   - What PUT, approve, reject and revoke answer with. The client tries to read a DraftView from the answer and otherwise asks
 *     GET /api/drafts/[id] (or the company's draft list for an edit), so it works with either.
 *   - The body of the export answer. It is read as the CSV text, or as JSON `{ csv, filename }` when the server sends JSON.
 *   There is no bulk approve here and no send: this client has no function for either (AC29, AC67).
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

/** The draft view in an answer, or null when the answer is something else (the caller then re-reads the draft). */
function asDraftView(value: unknown): DraftView | null {
  const parsed = DraftView.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export const draftsApi = {
  /** Drafts waiting for a decision. Every role may read it; every action in it is for a reviewer or admin. */
  getQueue: () => request("GET", "/api/drafts/queue", DraftQueue),
  getDraft: (id: string) => request("GET", `/api/drafts/${enc(id)}`, DraftView),
  /** The versions of a company's draft, newest first. */
  getCompanyDrafts: (companyId: string) => request("GET", `/api/companies/${enc(companyId)}/drafts`, CompanyDrafts),

  /** 201 the draft is there at once; 202 the AI step is waiting in the development queue. 409 carries the plain reason nothing was written. */
  generate: (companyId: string) => request("POST", "/api/drafts/generate", z.union([DraftView, GenerateDraftPending]), { company_id: companyId }),
  /** Development queue only (CR-004). `done` carries the draft; a draft that failed its checks twice is `done` with state NEEDS_RESOLUTION. */
  getTask: (taskId: string) => request("GET", `/api/drafts/generate/${enc(taskId)}`, DraftTaskStatus),

  /**
   * An edit makes a new version. A failed edit is a 400 VALIDATION_FAILED with the plain reasons and nothing is saved (m5-kickoff decision 9).
   * Returns the new version when the server sends it, otherwise the newest version of the company's drafts.
   */
  async edit(draft: { id: string; company_id: string }, input: EditDraftInput): Promise<DraftView> {
    const answer = await request("PUT", `/api/drafts/${enc(draft.id)}`, z.unknown(), input);
    const view = asDraftView(answer);
    if (view) return view;
    const list = await draftsApi.getCompanyDrafts(draft.company_id);
    const newest = list.drafts[0];
    if (!newest) throw new ApiClientError(0, "INVALID_RESPONSE", "The server sent an unexpected response. Please try again.");
    return draftsApi.getDraft(newest.id);
  },

  /** `consent_confirmed: true` is required for a company in Germany (F5); the server refuses without it (409). */
  async approve(id: string, input: ApproveDraftInput = {}): Promise<DraftView> {
    const answer = await request("POST", `/api/drafts/${enc(id)}/approve`, z.unknown(), input);
    return asDraftView(answer) ?? draftsApi.getDraft(id);
  },
  /** Asks for a reason (3 to 500 characters). */
  async reject(id: string, input: RejectDraftInput): Promise<DraftView> {
    const answer = await request("POST", `/api/drafts/${enc(id)}/reject`, z.unknown(), input);
    return asDraftView(answer) ?? draftsApi.getDraft(id);
  },
  /** Only while the draft is APPROVED (before the first copy or export). */
  async revoke(id: string): Promise<DraftView> {
    const answer = await request("POST", `/api/drafts/${enc(id)}/revoke`, z.unknown(), {});
    return asDraftView(answer) ?? draftsApi.getDraft(id);
  },
  /** The text for the clipboard. The first copy of an APPROVED draft moves it to EXPORTED. */
  copy: (id: string, format: DraftCopyFormat) => request("POST", `/api/drafts/${enc(id)}/copy`, CopyDraftResponse, { format }),

  /** A CSV of the chosen approved drafts of this organization. The approval view sends one id (its own draft), never a list of everything. */
  async exportCsv(ids: string[]): Promise<{ csv: string; filename: string }> {
    const out = await requestText("POST", "/api/drafts/export", { draft_ids: ids });
    if (out.contentType.includes("json")) {
      const parsed = z.object({ csv: z.string().min(1), filename: z.string().optional() }).safeParse(safeJson(out.text));
      if (!parsed.success) throw new ApiClientError(200, "INVALID_RESPONSE", "The server sent an unexpected response. Please try again.");
      return { csv: parsed.data.csv, filename: parsed.data.filename ?? out.filename ?? "drafts.csv" };
    }
    if (out.text.trim().length === 0) throw new ApiClientError(200, "INVALID_RESPONSE", "The server sent an unexpected response. Please try again.");
    return { csv: out.text, filename: out.filename ?? "drafts.csv" };
  },
};

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
