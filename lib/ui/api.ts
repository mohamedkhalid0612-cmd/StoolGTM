/**
 * Typed API client for the M1 routes (route table: lib/contracts/org.ts). Owner: WS-FE.
 * Every response is validated with the contract schemas; anything else becomes an ApiClientError.
 * Cross-organization access is a plain 404 (NOT_FOUND) and is shown like any missing record.
 */
import { z } from "zod";
import { ApiError, CreateOrgInput, InviteInput, Member, MemberList, MeResponse, UpdateRolesInput } from "@/lib/contracts/org";
import { GenerateIcpInput, GenerateIcpPending, GenerateIcpResponse, IcpInput, IcpState, IcpTaskStatus, IcpVersion } from "@/lib/contracts/icp";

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

async function request<S extends z.ZodType>(method: string, path: string, schema: S | null, body?: unknown): Promise<z.infer<S>> {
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

export const api = {
  me: () => request("GET", "/api/me", MeResponse),
  createOrg: (input: CreateOrgInput) => request("POST", "/api/org", MeResponse, input),
  listMembers: () => request("GET", "/api/members", MemberList),
  invite: (input: InviteInput) => request("POST", "/api/members/invite", Member, input),
  updateRoles: (userId: string, input: UpdateRolesInput) => request("PATCH", `/api/members/${encodeURIComponent(userId)}`, Member, input),
  removeMember: (userId: string) => request("DELETE", `/api/members/${encodeURIComponent(userId)}`, null),
  getIcp: () => request("GET", "/api/icp", IcpState),
  saveIcp: (input: IcpInput) => request("POST", "/api/icp", IcpVersion, input),
  /** Reads the client's own website and saves a new ICP version (CR-003). An empty input uses the website saved at sign-up. */
  generateIcp: (input: GenerateIcpInput = {}) => request("POST", "/api/icp/generate", z.union([GenerateIcpResponse, GenerateIcpPending]), input),
  /** Development queue only (CR-004): status of an ICP task that Claude Code is processing. */
  getIcpTask: (taskId: string) => request("GET", `/api/icp/generate/${encodeURIComponent(taskId)}`, IcpTaskStatus),
};
