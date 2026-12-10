/**
 * Typed API client for the M1 routes (route table: lib/contracts/org.ts). Owner: WS-FE.
 * Every response is validated with the contract schemas; anything else becomes an ApiClientError.
 * Cross-organization access is a plain 404 (NOT_FOUND) and is shown like any missing record.
 */
import { z } from "zod";
import { ApiError, CreateOrgInput, InviteInput, Member, MemberList, MeResponse, UpdateRolesInput } from "@/lib/contracts/org";
import { EditOfferInput, GenerateOffersInput, GenerateOffersPending, GenerateOffersResponse, LeadGenContext, Offer, OffersState, OffersTaskStatus, SelectOfferInput } from "@/lib/contracts/offers";
import { ConfirmShortlistResponse, DiscoveryState, type StartDiscoveryInput } from "@/lib/contracts/discovery";
import { GenerateIcpInput, GenerateIcpPending, GenerateIcpResponse, IcpInput, IcpState, IcpTaskStatus, IcpVersion, type SaveIcpInput } from "@/lib/contracts/icp";
import {
  CompanyDetail,
  CompanyList,
  CreateImportInput,
  HoldInput,
  ImportDetail,
  ImportList,
  ImportSummary,
  ListEntries,
  ListUploadResult,
  ManualCompanyInput,
  ManualCompanyResult,
  UploadListInput,
} from "@/lib/contracts/company";
import { LatestRun, RunDetail, RunSummary } from "@/lib/contracts/run";
import { FindingList, ScoreResult, type ResolutionInput } from "@/lib/contracts/evidence";
import { MentionList } from "@/lib/contracts/mentions";
import type { CompanyStatus } from "@/lib/contracts/status";

export type ClientErrorCode = ApiError["error"]["code"] | "NETWORK" | "INVALID_RESPONSE";

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: ClientErrorCode;
  readonly fields: Record<string, string>;
  constructor(status: number, code: ClientErrorCode, message: string, fields: Record<string, string> = {}) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

let baseUrl = "";
/** Tests run in Node, where fetch needs an absolute URL; browsers use same-origin relative paths. */
export function setApiBaseUrl(url: string): void {
  baseUrl = url;
}

let onUnauthenticated: (() => void) | null = null;
/** The app shell registers a handler that sends the user to sign-in when a session has expired (T-M1-04). */
export function setUnauthenticatedHandler(handler: (() => void) | null): void {
  onUnauthenticated = handler;
}

const FALLBACK_MESSAGES: Record<number, string> = {
  401: "Your session has ended. Please sign in again.",
  403: "Your role does not allow this action.",
  404: "We could not find that.",
  409: "That conflicts with the current state. Refresh and try again.",
  429: "Too many requests. Please wait a moment and try again.",
};

/** Exported (CR-012) so the new route clients in `lib/ui/api-cr012-*.ts` reuse the same validation and 401 handling. */
export async function request<S extends z.ZodType>(method: string, path: string, schema: S | null, body?: unknown): Promise<z.infer<S>> {
  let res: Response;
  try {
    res = await fetch(`${baseUrl}${path}`, {
      method,
      credentials: "same-origin",
      headers: body === undefined ? { Accept: "application/json" } : { Accept: "application/json", "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiClientError(0, "NETWORK", "We could not reach the server. Check your connection and try again.");
  }

  if (res.ok) {
    if (schema === null || res.status === 204) return undefined as z.infer<S>;
    const parsed = schema.safeParse(await res.json().catch(() => undefined));
    if (!parsed.success) throw new ApiClientError(res.status, "INVALID_RESPONSE", "The server sent an unexpected response. Please try again.");
    return parsed.data;
  }

  return failWith(res);
}

/** Turns a non-2xx answer into an ApiClientError (the ApiError body when there is one, a plain fallback otherwise). */
async function failWith(res: Response): Promise<never> {
  const payload = ApiError.safeParse(await res.json().catch(() => undefined));
  if (res.status === 401) onUnauthenticated?.();
  if (payload.success) {
    const { code, message, fields } = payload.data.error;
    throw new ApiClientError(res.status, code, message, fields ?? {});
  }
  throw new ApiClientError(
    res.status,
    res.status >= 500 ? "INTERNAL" : "VALIDATION_FAILED",
    FALLBACK_MESSAGES[res.status] ?? "Something went wrong. Please try again.",
  );
}

/**
 * M5: for the one route that answers with a file, not JSON (POST /api/drafts/export, a CSV). Same errors as `request`; a good answer is
 * the body text and the file name from Content-Disposition (null when the server sent none).
 */
export async function requestText(method: string, path: string, body?: unknown): Promise<{ text: string; filename: string | null; contentType: string }> {
  let res: Response;
  try {
    res = await fetch(`${baseUrl}${path}`, {
      method,
      credentials: "same-origin",
      headers: body === undefined ? { Accept: "text/csv, application/json" } : { Accept: "text/csv, application/json", "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiClientError(0, "NETWORK", "We could not reach the server. Check your connection and try again.");
  }
  if (!res.ok) return failWith(res);
  const disposition = res.headers.get("content-disposition") ?? "";
  const named = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition)?.[1] ?? null;
  return { text: await res.text(), filename: named ? decodeURIComponent(named) : null, contentType: res.headers.get("content-type") ?? "" };
}

/** M2 query string for GET /api/companies (route table: lib/contracts/company.ts). Empty values are left out. */
export function companiesQuery(q: { status?: CompanyStatus; q?: string; page?: number; page_size?: number }): string {
  const p = new URLSearchParams();
  if (q.status) p.set("status", q.status);
  if (q.q?.trim()) p.set("q", q.q.trim());
  if (q.page && q.page > 1) p.set("page", String(q.page));
  if (q.page_size) p.set("page_size", String(q.page_size));
  const s = p.toString();
  return s ? `?${s}` : "";
}

export const api = {
  me: () => request("GET", "/api/me", MeResponse),
  createOrg: (input: CreateOrgInput) => request("POST", "/api/org", MeResponse, input),
  listMembers: () => request("GET", "/api/members", MemberList),
  invite: (input: InviteInput) => request("POST", "/api/members/invite", Member, input),
  updateRoles: (userId: string, input: UpdateRolesInput) => request("PATCH", `/api/members/${encodeURIComponent(userId)}`, Member, input),
  removeMember: (userId: string) => request("DELETE", `/api/members/${encodeURIComponent(userId)}`, null),
  getIcp: () => request("GET", "/api/icp", IcpState),
  /** CR-007: a SaveIcpInput (criteria, profile, base_version); the old body (an IcpInput) is still accepted. The server sets every label. */
  saveIcp: (input: SaveIcpInput | IcpInput) => request("POST", "/api/icp", IcpVersion, input),
  /** Reads the client's own website and saves a new ICP version (CR-003). An empty input uses the website saved at sign-up. */
  generateIcp: (input: GenerateIcpInput = {}) => request("POST", "/api/icp/generate", z.union([GenerateIcpResponse, GenerateIcpPending]), input),
  /** Development queue only (CR-004): status of an ICP task that Claude Code is processing. */
  getIcpTask: (taskId: string) => request("GET", `/api/icp/generate/${encodeURIComponent(taskId)}`, IcpTaskStatus),

  // ---- Milestone 2: data intake ----
  /** CSV text goes inside JSON. `attested` must be true or the server answers 400 (AC04). */
  createImport: (input: CreateImportInput) => request("POST", "/api/imports", ImportSummary, input),
  listImports: () => request("GET", "/api/imports", ImportList),
  getImport: (id: string) => request("GET", `/api/imports/${encodeURIComponent(id)}`, ImportDetail),
  /** Manual entry: same rules as one CSV row (FR-IMP-2). */
  createCompany: (input: ManualCompanyInput) => request("POST", "/api/companies", ManualCompanyResult, input),
  listCompanies: (query: { status?: CompanyStatus; q?: string; page?: number; page_size?: number } = {}) =>
    request("GET", `/api/companies${companiesQuery(query)}`, CompanyList),
  getCompany: (id: string) => request("GET", `/api/companies/${encodeURIComponent(id)}`, CompanyDetail),
  placeHold: (id: string, input: HoldInput = {}) => request("POST", `/api/companies/${encodeURIComponent(id)}/hold`, CompanyDetail, input),
  releaseHold: (id: string) => request("DELETE", `/api/companies/${encodeURIComponent(id)}/hold`, CompanyDetail),
  listSuppression: () => request("GET", "/api/lists/suppression", ListEntries),
  uploadSuppression: (input: UploadListInput) => request("POST", "/api/lists/suppression", ListUploadResult, input),
  removeSuppression: (id: string) => request("DELETE", `/api/lists/suppression/${encodeURIComponent(id)}`, null),
  listClients: () => request("GET", "/api/lists/clients", ListEntries),
  uploadClients: (input: UploadListInput) => request("POST", "/api/lists/clients", ListUploadResult, input),
  removeClient: (id: string) => request("DELETE", `/api/lists/clients/${encodeURIComponent(id)}`, null),

  // ---- Milestone 3: research runs (route table: lib/contracts/run.ts) ----
  /** 202 a new run is queued, 200 the company already has an active run (returned as is). 409 carries the plain reason. */
  startResearch: (companyId: string) => request("POST", `/api/companies/${encodeURIComponent(companyId)}/research`, RunSummary),
  /** `run` is null until the company has had a first run. */
  getLatestRun: (companyId: string) => request("GET", `/api/companies/${encodeURIComponent(companyId)}/research`, LatestRun),
  getRun: (runId: string) => request("GET", `/api/runs/${encodeURIComponent(runId)}`, RunDetail),
  cancelRun: (runId: string) => request("POST", `/api/runs/${encodeURIComponent(runId)}/cancel`, RunSummary),
  retryRun: (runId: string) => request("POST", `/api/runs/${encodeURIComponent(runId)}/retry`, RunSummary),

  // ---- Milestone 4: findings, score, conflict resolution (route table: lib/contracts/evidence.ts) ----
  /** Findings of the latest finished run. Another organization's company is a 404. */
  /** CR-008: the social links and public mentions the latest finished run collected (company level; links and search snippets only). */
  getMentions: (companyId: string) => request("GET", `/api/companies/${encodeURIComponent(companyId)}/mentions`, MentionList),
  getFindings: (companyId: string) => request("GET", `/api/companies/${encodeURIComponent(companyId)}/findings`, FindingList),
  getScore: (companyId: string) => request("GET", `/api/companies/${encodeURIComponent(companyId)}/score`, ScoreResult),
  /** Admin and reviewer only. 409 when nothing is left to resolve. Returns the new score. */
  resolveConflict: (companyId: string, input: ResolutionInput) => request("POST", `/api/companies/${encodeURIComponent(companyId)}/resolution`, ScoreResult, input),

  // ---- Milestone 4d: offers (route table: lib/contracts/offers.ts) ----
  getOffers: () => request("GET", "/api/offers", OffersState),
  /** Admin. `kinds` absent = all three; one kind = regenerate that offer only. 201 answers at once, 202 means the dev queue is working. */
  generateOffers: (input: GenerateOffersInput = {}) => request("POST", "/api/offers/generate", z.union([GenerateOffersResponse, GenerateOffersPending]), input),
  /** Development queue only (CR-004). */
  getOffersTask: (taskId: string) => request("GET", `/api/offers/generate/${encodeURIComponent(taskId)}`, OffersTaskStatus),
  /** Admin. An unsafe edit is refused (400) with a plain reason in the error message. */
  editOffer: (id: string, input: EditOfferInput) => request("PUT", `/api/offers/${encodeURIComponent(id)}`, Offer, input),
  /** Admin. `confirm` must be true, so the page asks first. The page reloads the state afterwards. */
  selectOffer: (input: SelectOfferInput) => request("POST", "/api/offers/select", null, input),
  /** 409 "Choose an offer first" until an offer is selected for the current ICP version. */
  getSelectedOffer: () => request("GET", "/api/offers/selected", LeadGenContext),

  // ---- Milestone 4b: lead discovery (route table: lib/contracts/discovery.ts) ----
  /** The latest run with its shortlist, `runs_today` and `stale`. All roles. */
  getDiscovery: () => request("GET", "/api/discovery", DiscoveryState),
  /** Admin. Starts a run from the ICP and the signals chosen for this search (0 to 2). 409 "Choose an offer first" without a selected offer; refused with a plain message at the daily cap. The page reloads the state afterwards. */
  startDiscovery: (input: StartDiscoveryInput = { signals: [] }) => request("POST", "/api/discovery/runs", null, input),
  /** Admin. Remove a company from the shortlist, or bring it back, before confirming. The page updates its own copy afterwards. */
  setCandidateRemoved: (runId: string, candidateId: string, removed: boolean) =>
    request("PUT", `/api/discovery/runs/${encodeURIComponent(runId)}/candidates/${encodeURIComponent(candidateId)}`, null, { removed }),
  /** Admin (CR-009). Checks the companies already on the shortlist for a contact route (no new search); companies with none are removed, and the Laya estimate is added when it is on. Returns the new state. */
  checkReachability: (runId: string) => request("POST", `/api/discovery/runs/${encodeURIComponent(runId)}/reachability`, DiscoveryState),
  /** Admin. `confirm` must be true, so the page asks first. Creates the companies through the gates and starts research for the ones created. */
  confirmDiscovery: (runId: string) => request("POST", `/api/discovery/runs/${encodeURIComponent(runId)}/confirm`, ConfirmShortlistResponse, { confirm: true }),
};
