/**
 * Organization, membership and API-error contracts for Milestone 1. Owner: coordinator.
 *
 * M1 API surface (WS-BE implements, WS-FE consumes; all JSON; all organization-scoped by the session):
 *   POST   /api/org                     CreateOrgInput  -> MeResponse   (first sign-in: creates org, caller becomes admin)
 *   GET    /api/me                      -               -> MeResponse   (404 ORG_NOT_FOUND if the user has no organization yet)
 *   GET    /api/members                 -               -> MemberList   (admin)
 *   POST   /api/members/invite          InviteInput     -> Member       (admin)
 *   PATCH  /api/members/[userId]        UpdateRolesInput-> Member       (admin)
 *   DELETE /api/members/[userId]        -               -> 204          (admin; access ends immediately)
 *   GET    /api/icp                     -               -> IcpState     (all roles)
 *   POST   /api/icp                     IcpInput        -> IcpVersion   (admin; always creates a new version)
 *   POST   /api/icp/generate            GenerateIcpInput-> GenerateIcpResponse (201) | GenerateIcpPending (202, development queue) (admin; CR-003, CR-004)
 *   GET    /api/icp/generate/[taskId]   -               -> IcpTaskStatus (admin; development queue only; another organization's task is 404)
 * Errors always use ApiError. Another organization's resources return 404 (NOT_FOUND), never 403 (NFR-SEC-2).
 */
import { z } from "zod";
import { Role } from "./status";

export const CreateOrgInput = z.object({
  name: z.string().trim().min(1, "Organization name is required").max(200),
  /** The client's own website (CR-003): the ICP is created from it automatically. Optional here so older callers still work. */
  website_url: z.string().trim().min(3).max(300).optional(),
});
export type CreateOrgInput = z.infer<typeof CreateOrgInput>;

export const Roles = z.array(Role).min(1, "Choose at least one role").refine((r) => new Set(r).size === r.length, "Duplicate roles");

export const MeResponse = z.object({
  user: z.object({ id: z.string().min(1), email: z.string().min(1) }),
  org: z.object({ id: z.string().min(1), name: z.string().min(1) }),
  roles: Roles,
});
export type MeResponse = z.infer<typeof MeResponse>;

export const Member = z.object({
  user_id: z.string().min(1),
  email: z.string().min(1),
  roles: Roles,
  status: z.enum(["active", "invited", "removed"]),
});
export type Member = z.infer<typeof Member>;

export const MemberList = z.object({ members: z.array(Member) });
export type MemberList = z.infer<typeof MemberList>;

export const InviteInput = z.object({ email: z.string().trim().toLowerCase().email().max(320), roles: Roles });
export type InviteInput = z.infer<typeof InviteInput>;

export const UpdateRolesInput = z.object({ roles: Roles });
export type UpdateRolesInput = z.infer<typeof UpdateRolesInput>;

/** Error codes shared by every API route. Messages are plain English and safe to show to users. */
export const ApiErrorCode = z.enum([
  "UNAUTHENTICATED", // 401: no or expired session
  "FORBIDDEN", // 403: signed in, but the role does not allow this action
  "NOT_FOUND", // 404: missing OR belongs to another organization (never reveal which)
  "ORG_NOT_FOUND", // 404: signed in but no organization yet
  "VALIDATION_FAILED", // 400
  "CONFLICT", // 409
  "RATE_LIMITED", // 429
  "AI_NOT_CONFIGURED", // 503: the AI or the page reader has no key on this server (CR-003)
  "SITE_NOT_READABLE", // 422: the website could not be read (blocked by robots.txt, not public, or unreachable)
  "ICP_NOT_ENOUGH_INFO", // 422: the website does not say enough to tell who the customers are
  "AUTOPILOT_CONFIRMATION_REQUIRED", // 409: CR-018, Autopilot cannot be switched on without the typed phrase
  "CAP_REACHED", // 409: M6, a monthly or size cap is reached; new work is refused, started work finishes
  "ORG_READ_ONLY", // 409: M6, the organization was cancelled and is read-only for 30 days
  "AUTOPILOT_TICK_NOT_CONFIGURED", // 503: CR-018, the tick secret is not set on this server (only the secret-protected tick route answers it)
  "INTERNAL", // 500
]);
export type ApiErrorCode = z.infer<typeof ApiErrorCode>;

export const ApiError = z.object({
  error: z.object({
    code: ApiErrorCode,
    message: z.string().min(1),
    fields: z.record(z.string(), z.string()).optional(), // field name -> message, for VALIDATION_FAILED
  }),
});
export type ApiError = z.infer<typeof ApiError>;

/** Audit actions written by M1 routes (insert-only audit_events; PRD FR-LOG-1). */
export const M1_AUDIT_ACTIONS = ["ORG_CREATED", "MEMBER_INVITED", "ROLES_CHANGED", "MEMBER_REMOVED", "ICP_SAVED", "ICP_AUTO_GENERATED", "ICP_GENERATION_FAILED", "ROLE_DENIED", "CROSS_ORG_ACCESS_DENIED"] as const;
