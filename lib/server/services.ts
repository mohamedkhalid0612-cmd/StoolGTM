/**
 * Business operations behind the M1 routes. Route handlers stay thin: guard -> validate -> one service call.
 * Every function takes the SessionContext from the guard; the organization id is never read from input.
 */
import type { CreateOrgInput, GenerateIcpInput, GenerateIcpPending, GenerateIcpResponse, IcpAnalysis, IcpInput, IcpSection, IcpSource, IcpTaskStatus, IcpVersion, InviteInput, Member, MeResponse, Role, SaveIcpInput } from "@/lib/contracts";
import { IcpDraftInput } from "@/lib/contracts";
import { analyze, bodyOf, businessInfoItems, isComplete, relabelOnSave, type IcpBody, type UserSectionItems } from "@/lib/domain/icp-analysis";
import { nextIcpVersion, toIcpState, toVersion } from "@/lib/domain/icp";
import { normalizeRoles, wouldLeaveNoAdmin } from "@/lib/domain/roles";
import type { SessionContext } from "./auth";
import { getDeps } from "./deps";
import { ApiError, notFound } from "./errors";
import { countEvidence, logEvent, queueRoot, readResult, readTask, rejectResult, updateTask, type IcpTaskContext } from "./dev-ai-queue";
import { verifyIcpV4Proposal } from "@/lib/ai/icp-v4";
import { assembleIcp, fromGenerated, generateIcpFromWebsite, IcpPendingError, userSourcesFrom, type IcpFromPages } from "./icp-generation";
import type { IcpInsertExtra } from "./store";
import { resolveIcpDeps } from "./icp-deps";
import { finishLinkedinOffboarding, offboardLinkedinMember } from "./linkedin-offboarding";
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
  // CR-016 (M5b-I24): the pairing codes this person made are removed, the devices they paired are revoked and the tasks they queued that no device holds yet are cancelled BEFORE the membership
  // ends. If this fails the removal does not happen and the Admin can try again (a sweep does the same thing twice safely); the other order could leave a removed person's device working with
  // nobody noticing. The same sweep runs AGAIN after the membership ended (it catches a code redeemed or a task queued in between) and never fails the removal; it writes the one summary row.
  const first = await offboardLinkedinMember(store, ctx.org.id, userId);
  await store.removeMember(ctx.org.id, userId);
  await finishLinkedinOffboarding(store, ctx.org.id, userId, ctx.user.id, first);
  await store.audit({ orgId: ctx.org.id, actor: ctx.user.id, action: "MEMBER_REMOVED", targetType: "membership", targetId: userId });
}

export async function getIcp(ctx: SessionContext) {
  const { store } = await getDeps();
  const versions = await store.listIcpVersions(ctx.org.id);
  // The analysis (qualification, confidence, what is missing) is computed by code, so it is recomputed when read: a version saved under an earlier rule
  // shows today's exact confidence (owner request 2026-12-01). Nothing is written.
  return toIcpState(versions.map((v) => ({ ...v, analysis: v.analysis ? analyze(bodyOf({ criteria: v.criteria, profile: v.profile ?? undefined, evidence: v.evidence })) : v.analysis })));
}

const MAX_VERSION_RETRIES = 3;
/** Cost guard (CR-003): website reads per organization per rolling 24 hours, successful or failed. */
export const ICP_GENERATIONS_PER_DAY = 5;

type IcpAction = "ICP_SAVED" | "ICP_AUTO_GENERATED" | "ICP_REGENERATED_SECTION";

/** Always inserts a NEW version (max + 1); a concurrent save that took the number is retried (FR-ICP-3). Audit details never hold page or user text. */
async function insertNewVersion(ctx: SessionContext, criteria: IcpDraftInput, extra: IcpInsertExtra, action: IcpAction, details: Record<string, unknown>, expectedLatest?: number): Promise<IcpVersion> {
  const { store } = await getDeps();
  for (let attempt = 0; attempt < MAX_VERSION_RETRIES; attempt++) {
    const existing = await store.listIcpVersions(ctx.org.id);
    // M4c audit D5: an edit or regenerate that started from version N is refused when a newer version exists, so two people (or two tabs) cannot silently overwrite each other.
    if (expectedLatest !== undefined && Math.max(0, ...existing.map((r) => r.version)) !== expectedLatest) {
      throw new ApiError("CONFLICT", "Your ICP was changed since you opened it. Reload the page and try again.");
    }
    const version = nextIcpVersion(existing.map((r) => r.version));
    const res = await store.insertIcpVersion(ctx.org.id, version, criteria, ctx.user.id, extra);
    if (res.ok) {
      await store.audit({
        orgId: ctx.org.id,
        actor: ctx.user.id,
        action,
        targetType: "icp_version",
        targetId: res.row.id,
        details: { version, complete: extra.complete ?? true, ...details },
      });
      return toVersion(res.row);
    }
  }
  throw new ApiError("CONFLICT", "The ICP was changed at the same time. Please try again.");
}

/** The version a save or regenerate starts from. A version of another organization is never found (the list is scoped by the verified organization id). */
async function findBase(ctx: SessionContext, baseVersion: number | undefined): Promise<IcpBody | null> {
  if (baseVersion === undefined) return null;
  const { store } = await getDeps();
  const row = (await store.listIcpVersions(ctx.org.id)).find((r) => r.version === baseVersion);
  if (!row) throw notFound(); // another organization's version is indistinguishable from a missing one (NFR-SEC-2)
  return bodyOf(toVersion(row));
}

/** Builds the stored form of a body: criteria must satisfy the draft rules, completeness and analysis are computed by code. */
function persistable(body: IcpBody, complete: boolean, analysis: IcpAnalysis, source: IcpSource): { criteria: IcpDraftInput; extra: IcpInsertExtra } {
  const parsed = IcpDraftInput.safeParse(body.criteria);
  if (!parsed.success) throw new ApiError("INTERNAL", "The ICP could not be saved. Please try again.");
  return { criteria: parsed.data, extra: { source, evidence: body.evidence, profile: body.profile, analysis, complete } };
}

/**
 * POST /api/icp (admin): an edit. The SERVER sets every label (decision 1): an unchanged item keeps its label and quote from `base_version`,
 * a new or changed item is From you. Client labels, snippets and source urls are ignored. The old body (an IcpInput) is still accepted.
 */
export async function saveIcp(ctx: SessionContext, input: SaveIcpInput | IcpInput): Promise<IcpVersion> {
  const save: SaveIcpInput = "criteria" in input ? input : { criteria: input };
  const found = await findBase(ctx, save.base_version);
  // M4c audit D7 and M6: a save that sends no profile and no base (the old IcpInput body) starts from the latest version: it keeps its profile,
  // and values that did not change keep their quotes (a value that did change becomes From you).
  const legacy = save.profile === undefined && save.base_version === undefined ? latestBodyOf(await (await getDeps()).store.listIcpVersions(ctx.org.id)) : undefined;
  const base = found ?? legacy ?? null;
  const body = relabelOnSave({ criteria: save.criteria, profile: save.profile ?? base?.profile }, base);
  const { criteria, extra } = persistable(body, isComplete(body.criteria), analyze(body), "manual");
  return insertNewVersion(ctx, criteria, extra, "ICP_SAVED", {}, save.base_version);
}

/**
 * POST /api/icp/generate (admin). Reads the client's own website and saves the result as a NEW ICP version with
 * source "website" (CR-003). The ICP is active immediately when complete; otherwise it is an incomplete draft (CR-007).
 */
export type GenerateIcpOutcome = GenerateIcpResponse | GenerateIcpPending;

/** The newest version's body (any completeness), or undefined when there is none. */
function latestBodyOf(rows: readonly { version: number }[]): IcpBody | undefined {
  const latest = [...rows].sort((a, b) => b.version - a.version)[0];
  return latest ? bodyOf(toVersion(latest as Parameters<typeof toVersion>[0])) : undefined;
}

interface GeneratedParts {
  /** The version the regenerate started from; a newer version makes the save a conflict. */
  baseVersion?: number;
  domain: string;
  fresh: IcpFromPages | null;
  user: UserSectionItems;
  base: IcpBody | null;
  sections: IcpSection[];
  pagesRead: number;
  warnings: string[];
}

/** Saves a generated ICP as a new version for the caller's organization (same code for every AI mode). */
async function saveGeneratedIcp(ctx: SessionContext, r: GeneratedParts): Promise<GenerateIcpResponse> {
  const { store } = await getDeps();
  if (r.domain) await store.setOrgWebsite(ctx.org.id, `https://${r.domain}`);
  const a = assembleIcp({ fresh: r.fresh, user: r.user, base: r.base, sections: r.sections });
  const { criteria, extra } = persistable(a.body, a.complete, a.analysis, r.pagesRead > 0 ? "website" : "manual");
  const regenerated = r.sections.length > 0;
  const icp = await insertNewVersion(ctx, criteria, extra, regenerated ? "ICP_REGENERATED_SECTION" : "ICP_AUTO_GENERATED", {
    ...(r.domain ? { domain: r.domain } : {}),
    pages_read: r.pagesRead,
    ...(regenerated ? { sections: r.sections } : {}),
  }, regenerated ? r.baseVersion : undefined);
  return { icp, pages_read: r.pagesRead, warnings: r.warnings };
}

const hasUserItems = (u: UserSectionItems): boolean => u.industries.length > 0 || Object.values(u.profile).some((l) => l.length > 0);

export async function generateIcp(ctx: SessionContext, input: GenerateIcpInput): Promise<GenerateIcpOutcome> {
  const { store } = await getDeps();
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  const sections = [...new Set(input.sections ?? [])];
  if (sections.length > 0 && input.base_version === undefined) throw new ApiError("VALIDATION_FAILED", "Regenerating a section needs the version it starts from.", { base_version: "Required to regenerate a section" });
  const base = await findBase(ctx, input.base_version);

  const warnings: string[] = [];
  const user = businessInfoItems(input.business_info);
  const userPages = userSourcesFrom(input.business_info, warnings);
  const site = input.website_url ?? (await store.getOrgWebsite(ctx.org.id));
  const hasInput = hasUserItems(user) || userPages.length > 0;
  if (!site && (sections.length > 0 || !hasInput)) throw new ApiError("VALIDATION_FAILED", "Enter your website address.", { website_url: "Enter your website address" });
  const website = site ?? null;

  const parts = (fresh: IcpFromPages | null, domain: string, pagesRead: number): GeneratedParts => ({ domain, fresh, user, base, sections, pagesRead, warnings, ...(input.base_version !== undefined ? { baseVersion: input.base_version } : {}) });

  // Only the user's own fields and nothing to read: no AI step and no website read are needed (AC46).
  if (website === null && userPages.length === 0) return saveGeneratedIcp(ctx, parts(null, "", 0));

  const finalize: IcpTaskContext = { user: { industries: user.industries, profile: user.profile }, sections, base_version: input.base_version ?? null };
  const deps = resolveIcpDeps({ orgId: ctx.org.id, userId: ctx.user.id, website: website ?? "", finalize }); // throws AI_NOT_CONFIGURED when the AI is not set up (no audit: nothing was read)

  // M4c audit D10: the daily limit is reserved BEFORE anything is read, so parallel requests and still-pending development tasks all count.
  // The event is written first and counted afterwards; of several simultaneous requests at most the allowed number get through.
  const limited = (): ApiError => new ApiError("RATE_LIMITED", "You have reached today's limit for reading your website. Please try again tomorrow, or adjust the ICP by hand.");
  if ((await store.countAuditEvents(ctx.org.id, "ICP_GENERATION_STARTED", since)) >= ICP_GENERATIONS_PER_DAY) throw limited(); // a refused attempt writes nothing, so it does not extend the lockout
  await store.audit({ orgId: ctx.org.id, actor: ctx.user.id, action: "ICP_GENERATION_STARTED", targetType: "organization", targetId: ctx.org.id });
  if ((await store.countAuditEvents(ctx.org.id, "ICP_GENERATION_STARTED", since)) > ICP_GENERATIONS_PER_DAY) throw limited(); // simultaneous requests: at most the allowed number get through
  let result;
  try {
    result = await generateIcpFromWebsite(website, deps, { userPages, warnings, sections, knownCustomerType: base?.profile.customer_type?.value ?? null });
  } catch (e) {
    if (e instanceof IcpPendingError) {
      // Development queue (CR-004): the task exists, the answer comes later. Nothing is saved or counted yet.
      updateTask(queueRoot(), e.taskId, { pages_read: e.pagesRead, warnings: e.warnings });
      return { status: "waiting_for_ai", task_id: e.taskId, message: "Waiting for the AI. In development, ask Claude Code to process the pending AI tasks." };
    }
    await store.audit({ orgId: ctx.org.id, actor: ctx.user.id, action: "ICP_GENERATION_FAILED", targetType: "organization", targetId: ctx.org.id, details: { code: e instanceof ApiError ? e.code : "INTERNAL" } });
    throw e;
  }
  return saveGeneratedIcp(ctx, { ...parts(result, result.domain, result.pagesRead), warnings: result.warnings });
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
    let fresh: IcpFromPages;
    try {
      const c0 = task.context;
      const base0 = await findBase(ctx, c0?.base_version ?? undefined);
      const sections0 = (c0?.sections ?? []) as IcpSection[];
      fresh = fromGenerated(
        verifyIcpV4Proposal(raw, {
          pages: task.input.pages,
          extraSources: task.input.extra_sources ?? [],
          ...(sections0.length > 0 ? { sections: sections0 } : {}),
          knownCustomerType: base0?.profile.customer_type?.value ?? task.input.known_customer_type ?? null,
        }),
        task.warnings,
      );
    } catch (e) {
      rejectResult(root, task.id, e instanceof Error ? e.message : "The result was not valid");
      return pending();
    }
    const c = task.context;
    const base = await findBase(ctx, c?.base_version ?? undefined);
    const user: UserSectionItems = c ? { industries: c.user.industries, profile: { ...emptyProfileLists(), ...(c.user.profile as UserSectionItems["profile"]) } } : { industries: [], profile: emptyProfileLists() };
    const saved = await saveGeneratedIcp(ctx, {
      domain: task.domain,
      fresh,
      user,
      base,
      sections: (c?.sections ?? []) as IcpSection[],
      ...(c?.base_version != null ? { baseVersion: c.base_version } : {}),
      pagesRead: task.pages_read,
      warnings: task.warnings,
    });
    const counts = countEvidence(fresh.evidence);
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

const emptyProfileLists = (): UserSectionItems["profile"] => ({ offering: [], pain_points: [], desired_outcomes: [], buying_triggers: [], decision_roles: [], objections: [], purchasing: [] });
