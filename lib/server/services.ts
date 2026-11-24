/**
 * Business operations behind the M1 routes. Route handlers stay thin: guard -> validate -> one service call.
 * Every function takes the SessionContext from the guard; the organization id is never read from input.
 */
import type { CreateOrgInput, GenerateIcpInput, GenerateIcpPending, GenerateIcpResponse, IcpTaskStatus, IcpEvidence, IcpInput, IcpSource, IcpVersion, InviteInput, Member, MeResponse, Role } from "@/lib/contracts";
import { nextIcpVersion, toIcpState, toVersion } from "@/lib/domain/icp";
import { normalizeRoles, wouldLeaveNoAdmin } from "@/lib/domain/roles";
import type { SessionContext } from "./auth";
import { getDeps } from "./deps";
import { ApiError, notFound } from "./errors";
import { IcpGenerationError, verifyIcpProposal } from "@/lib/ai/icp";
import { countEvidence, logEvent, queueRoot, readResult, readTask, rejectResult, updateTask } from "./dev-ai-queue";
import { generateIcpFromWebsite, IcpPendingError } from "./icp-generation";
import { resolveIcpDeps } from "./icp-deps";
import { normalizeAndValidateDomain } from "@/lib/research/domain";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function me(ctx: SessionContext): MeResponse {
  return { user: { id: ctx.user.id, email: ctx.user.email }, org: ctx.org, roles: ctx.roles };
}

/** POST /api/org: first sign-in creates the organization; the caller becomes its admin (FR-ORG-1). */
export async function createOrganization(user: { id: string; email: string }, input: CreateOrgInput): Promise<MeResponse> {
  const { store } = await getDeps();
  if (await store.findOwnMembership(user.id)) throw new ApiError("CONFLICT", "You already belong to an organization.");
  let websiteUrl: string | undefined;
  if (input.website_url) {
    const v = normalizeAndValidateDomain(input.website_url);
    if (!v.ok) throw new ApiError("VALIDATION_FAILED", "Enter your website address, like yourcompany.com.", { website_url: "Enter a website address, like yourcompany.com" });
    websiteUrl = `https://${v.domain}`;
  }
  const created = await store.createOrganization(user.id, input.name, websiteUrl);
  if (created === "exists") throw new ApiError("CONFLICT", "You already belong to an organization.");
  await store.audit({ orgId: created.orgId, actor: user.id, action: "ORG_CREATED", targetType: "organization", targetId: created.orgId });
  return { user: { id: user.id, email: user.email }, org: { id: created.orgId, name: input.name }, roles: ["admin"] };
}

export async function listMembers(ctx: SessionContext): Promise<{ members: Member[] }> {
  const { store } = await getDeps();
  const rows = await store.listMembers(ctx.org.id);
  const emails = await store.emailsFor(rows.map((r) => r.user_id));
  return {
    members: rows
      .filter((r) => r.status !== "removed")
      .map((r) => ({ user_id: r.user_id, email: emails[r.user_id] ?? "", roles: normalizeRoles(r.roles), status: r.status })),
  };
}

export async function inviteMember(ctx: SessionContext, input: InviteInput): Promise<Member> {
  const { store } = await getDeps();
  const roles = normalizeRoles(input.roles);
  const result = await store.inviteMember(ctx.org.id, input.email, roles);
  if (result === "taken") throw new ApiError("CONFLICT", "This person already belongs to an organization.");
  await store.audit({
    orgId: ctx.org.id,
    actor: ctx.user.id,
    action: "MEMBER_INVITED",
    targetType: "membership",
    targetId: result.userId,
    details: { roles },
  });
  return { user_id: result.userId, email: input.email, roles, status: "invited" };
}

/** Resolves a target member inside the caller's organization; anything else is 404 (and cross-org is audited). */
async function findTarget(ctx: SessionContext, userId: string) {
  const { store } = await getDeps();
  if (!UUID.test(userId)) throw notFound();
  const members = await store.listMembers(ctx.org.id);
  const target = members.find((m) => m.user_id === userId && m.status !== "removed");
  if (!target) {
    if (await store.existsInAnyOrg(userId)) {
      await store.audit({
        orgId: ctx.org.id,
        actor: ctx.user.id,
        action: "CROSS_ORG_ACCESS_DENIED",
        targetType: "membership",
        targetId: userId,
      });
    }
    throw notFound();
  }
  return { store, members, target };
}

export async function updateRoles(ctx: SessionContext, userId: string, rolesIn: Role[]): Promise<Member> {
  const { store, members, target } = await findTarget(ctx, userId);
  const roles = normalizeRoles(rolesIn);
  if (wouldLeaveNoAdmin(members, userId, roles)) throw new ApiError("CONFLICT", "An organization must keep at least one admin.");
  await store.updateRoles(ctx.org.id, userId, roles);
  await store.audit({
    orgId: ctx.org.id,
    actor: ctx.user.id,
    action: "ROLES_CHANGED",
    targetType: "membership",
    targetId: userId,
    details: { from: target.roles, to: roles },
  });
  const emails = await store.emailsFor([userId]);
  return { user_id: userId, email: emails[userId] ?? "", roles, status: target.status === "removed" ? "active" : target.status };
}

export async function removeMember(ctx: SessionContext, userId: string): Promise<void> {
  const { store, members } = await findTarget(ctx, userId);
  if (wouldLeaveNoAdmin(members, userId, null)) throw new ApiError("CONFLICT", "An organization must keep at least one admin.");
  await store.removeMember(ctx.org.id, userId);
  await store.audit({ orgId: ctx.org.id, actor: ctx.user.id, action: "MEMBER_REMOVED", targetType: "membership", targetId: userId });
}

export async function getIcp(ctx: SessionContext) {
  const { store } = await getDeps();
  return toIcpState(await store.listIcpVersions(ctx.org.id));
}

const MAX_VERSION_RETRIES = 3;
/** Cost guard (CR-003): website reads per organization per rolling 24 hours, successful or failed. */
export const ICP_GENERATIONS_PER_DAY = 5;

/** Always inserts a NEW version (max + 1); a concurrent save that took the number is retried (FR-ICP-3). */
async function insertNewVersion(
  ctx: SessionContext,
  criteria: IcpInput,
  extra: { source: IcpSource; evidence: IcpEvidence[] } | undefined,
  action: "ICP_SAVED" | "ICP_AUTO_GENERATED",
  details: Record<string, unknown>,
): Promise<IcpVersion> {
  const { store } = await getDeps();
  for (let attempt = 0; attempt < MAX_VERSION_RETRIES; attempt++) {
    const existing = await store.listIcpVersions(ctx.org.id);
    const version = nextIcpVersion(existing.map((r) => r.version));
    const res = await store.insertIcpVersion(ctx.org.id, version, criteria, ctx.user.id, extra);
    if (res.ok) {
      await store.audit({
        orgId: ctx.org.id,
        actor: ctx.user.id,
        action,
        targetType: "icp_version",
        targetId: res.row.id,
        details: { version, ...details },
      });
      return toVersion(res.row);
    }
  }
  throw new ApiError("CONFLICT", "The ICP was changed at the same time. Please try again.");
}

export async function saveIcp(ctx: SessionContext, criteria: IcpInput): Promise<IcpVersion> {
  return insertNewVersion(ctx, criteria, { source: "manual", evidence: [] }, "ICP_SAVED", {});
}

/**
 * POST /api/icp/generate (admin). Reads the client's own website and saves the result as a NEW ICP version with
 * source "website" (CR-003). The ICP is active immediately: no form and no confirmation step is required.
 */
export type GenerateIcpOutcome = GenerateIcpResponse | GenerateIcpPending;

/** Saves a verified, generated ICP as a new version for the caller's organization (same code for every AI mode). */
async function saveGeneratedIcp(
  ctx: SessionContext,
  r: { domain: string; criteria: IcpInput; evidence: IcpEvidence[]; pagesRead: number; warnings: string[] },
): Promise<GenerateIcpResponse> {
  const { store } = await getDeps();
  await store.setOrgWebsite(ctx.org.id, `https://${r.domain}`);
  const icp = await insertNewVersion(ctx, r.criteria, { source: "website", evidence: r.evidence }, "ICP_AUTO_GENERATED", { domain: r.domain, pages_read: r.pagesRead });
  return { icp, pages_read: r.pagesRead, warnings: r.warnings };
}

export async function generateIcp(ctx: SessionContext, input: GenerateIcpInput): Promise<GenerateIcpOutcome> {
  const { store } = await getDeps();
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const used = (await store.countAuditEvents(ctx.org.id, "ICP_AUTO_GENERATED", since)) + (await store.countAuditEvents(ctx.org.id, "ICP_GENERATION_FAILED", since));
  if (used >= ICP_GENERATIONS_PER_DAY) throw new ApiError("RATE_LIMITED", "You have reached today's limit for reading your website. Please try again tomorrow, or adjust the ICP by hand.");

  const website = input.website_url ?? (await store.getOrgWebsite(ctx.org.id));
  if (!website) throw new ApiError("VALIDATION_FAILED", "Enter your website address.", { website_url: "Enter your website address" });

  const deps = resolveIcpDeps({ orgId: ctx.org.id, userId: ctx.user.id, website }); // throws AI_NOT_CONFIGURED when the AI is not set up (no audit: nothing was read)
  let result;
  try {
    result = await generateIcpFromWebsite(website, deps);
  } catch (e) {
    if (e instanceof IcpPendingError) {
      // Development queue (CR-004): the task exists, the answer comes later. Nothing is saved or counted yet.
      updateTask(queueRoot(), e.taskId, { pages_read: e.pagesRead, warnings: e.warnings });
      return { status: "waiting_for_ai", task_id: e.taskId, message: "Waiting for the AI. In development, ask Claude Code to process the pending AI tasks." };
    }
    await store.audit({ orgId: ctx.org.id, actor: ctx.user.id, action: "ICP_GENERATION_FAILED", targetType: "organization", targetId: ctx.org.id, details: { code: e instanceof ApiError ? e.code : "INTERNAL" } });
    throw e;
  }
  return saveGeneratedIcp(ctx, result);
}

const finalizing = new Set<string>();

/**
 * GET /api/icp/generate/[taskId] (admin, development queue only, CR-004). Checks whether Claude Code has written the answer;
 * if so, verifies it with the SAME code as production and saves it. Another organization's task is 404 (NFR-SEC-2).
 */
export async function getIcpTask(ctx: SessionContext, taskId: string): Promise<IcpTaskStatus> {
  const { store } = await getDeps();
  let root: string;
  try {
    root = queueRoot();
  } catch {
    throw notFound(); // the queue does not exist in production
  }
  const task = readTask(root, taskId);
  if (!task) throw notFound();
  if (task.org_id !== ctx.org.id) {
    await store.audit({ orgId: ctx.org.id, actor: ctx.user.id, action: "CROSS_ORG_ACCESS_DENIED", targetType: "ai_task", targetId: taskId });
    throw notFound();
  }

  const pending = (): IcpTaskStatus => {
    const fresh = readTask(root, task.id) ?? task; // re-read: a rejected answer has just updated the task
    return {
      status: "waiting_for_ai",
      task_id: task.id,
      message: "Waiting for the AI. In development, ask Claude Code to process the pending AI tasks.",
      ...(fresh.last_error ? { last_error: fresh.last_error } : {}),
    };
  };

  if (task.status === "failed" && task.failure) return { status: "failed", error: task.failure };
  if (task.status === "done" && task.finalized) {
    const state = toIcpState(await store.listIcpVersions(ctx.org.id));
    const v = state.versions.find((x) => x.id === task.finalized!.icp_id);
    if (v) return { status: "done", icp: v, pages_read: task.pages_read, warnings: task.warnings };
    throw notFound();
  }

  let raw: unknown;
  try {
    raw = readResult(root, task.id);
  } catch {
    rejectResult(root, task.id, "The result file is not valid JSON");
    return pending();
  }
  if (raw === null) return pending();
  if (finalizing.has(task.id)) return pending();
  finalizing.add(task.id);
  try {
    const started = Date.now();
    let verified;
    try {
      verified = verifyIcpProposal(raw, task.input.pages);
    } catch (e) {
      if (e instanceof IcpGenerationError && e.code === "NOT_ENOUGH_INFO") {
        const failure = { code: "ICP_NOT_ENOUGH_INFO", message: "Your website does not say enough about who your customers are." };
        updateTask(root, task.id, { status: "failed", failure });
        logEvent(root, { event: "task_failed", task: task.id, code: failure.code, prompt_version: task.prompt_version });
        await store.audit({ orgId: ctx.org.id, actor: ctx.user.id, action: "ICP_GENERATION_FAILED", targetType: "organization", targetId: ctx.org.id, details: { code: failure.code, task: task.id } });
        return { status: "failed", error: failure };
      }
      rejectResult(root, task.id, e instanceof Error ? e.message : "The result was not valid");
      return pending();
    }
    const saved = await saveGeneratedIcp(ctx, { domain: task.domain, criteria: verified.criteria, evidence: verified.evidence, pagesRead: task.pages_read, warnings: task.warnings });
    const counts = countEvidence(verified.evidence);
    updateTask(root, task.id, {
      status: "done",
      finalized: { icp_id: saved.icp.id, version: saved.icp.version, at: new Date().toISOString(), evidence_stated: counts.stated, evidence_inferred: counts.inferred },
    });
    logEvent(root, { event: "task_finalized", task: task.id, version: saved.icp.version, stated: counts.stated, inferred: counts.inferred, prompt_version: task.prompt_version, verify_ms: Date.now() - started });
    return { status: "done", ...saved };
  } finally {
    finalizing.delete(task.id);
  }
}
