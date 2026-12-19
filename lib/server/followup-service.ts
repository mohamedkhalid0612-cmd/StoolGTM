/**
 * CR-015 phase D, the follow-up message: the request (kickoff decisions 11 to 13 and "Phase D design" D4 to D8). Route handlers stay thin: the route runs the role guard and calls
 * `requestFollowUp`. The organization id comes from the session, never from input.
 *
 * POST /api/drafts/follow-up asks for ONE follow-up note for a first message that was sent and got no reply. A person still reads, edits, approves, copies or exports it and marks
 * it as sent exactly like a first message (draft-service.ts, outreach-service.ts): nothing here sends anything, approves anything or starts by itself (a person asks).
 *
 * The model proposes, code decides: eligibility (D4) is `followUpEligibility`, the facts are the first message's evidence snapshot only (D5), the answer is checked with V1 to V7 in
 * code, asked again once with the plain reasons, and then NEEDS_RESOLUTION (the same `writeAndCheck` as a first message). Message text, subjects and quotes are untrusted data:
 * they are never put into an audit event, a log line or an error. Audit details hold ids, versions and counts only.
 */
import { FOLLOW_UP_ROLE_MESSAGE, type DraftView, type FollowUpDraftInput, type GenerateDraftPending } from "@/lib/contracts";
import { DRAFT_WRITER_ROLES } from "@/lib/domain/draft-states";
import { readerFeedbackOf } from "@/lib/domain/reader-feedback";
import { hasAnyRole } from "@/lib/domain/roles";
import { isAutopilot, uid, type ActingContext } from "./actor";
import { loadPublicDecisionMakerActivity, prepareActivityForDraft } from "./autopilot-activity";
import type { SessionContext } from "./auth";
import type { Store } from "./store";
import { getDeps } from "./deps";
import { askerOf, requireRoom } from "./usage-service";
import { resolveDraftAi } from "./draft-ai";
import { audit, now, saveWritten, today, viewOfRow, writeAndCheck } from "./draft-service";
import type { DraftRow } from "@/lib/domain/draft-facts";
import { ApiError } from "./errors";
import { followUpContactOf, gatherFollowUpMaterial, readFollowUpTarget, requireFollowUpEligible } from "./followup-core";
import { latestPersonaResult } from "./persona-service";
import { loadCompany } from "./research-service";

/**
 * POST /api/drafts/follow-up (Researcher or Admin; another role is 403, before anything is read). 201 with the draft (READY, or NEEDS_RESOLUTION after two failed checks), or 202
 * "waiting_for_ai" through the development queue. 404 for an unknown message, for another organization's (audited as CROSS_ORG_ACCESS_DENIED) and for a follow-up message; a plain 409
 * (the fixed sentences of lib/contracts/followup.ts) when the first message has a reply, a meeting or a bounce, when the company is on hold, suppressed, an existing client or a
 * duplicate, when a follow-up is being written, waiting for a decision, replaced or approved, when one was already copied, exported or sent, when no offer is selected, or when no
 * fact of the first message can still be cited. A call while the newest follow-up version is ready, rejected, revoked, voided or needs resolution writes a NEW version.
 */
export async function requestFollowUp(ctx: SessionContext, input: FollowUpDraftInput): Promise<DraftView | GenerateDraftPending> {
  const { store } = await getDeps();
  const written = await requestFollowUpRow(ctx, store, input);
  if ("pending" in written) return written.pending;
  if ("declined" in written) throw new ApiError("INTERNAL", "Something went wrong. Please try again."); // not reachable: a person's request passes no `beforeAsk`
  return viewOfRow(ctx, store, written.row);
}

/**
 * The write step of a follow-up, shared by a person's request (above) and by the Autopilot (draft-autopilot.ts, which asks ONE follow-up for a first message that was delivered and got no
 * answer): the saved row, or the development queue's "pending". The eligibility is exactly D4; the actor only changes what the rows record (`uid(ctx)`).
 */
export async function requestFollowUpRow(ctx: ActingContext, store: Store, input: FollowUpDraftInput, beforeAsk?: () => Promise<boolean>): Promise<{ pending: GenerateDraftPending } | { row: DraftRow } | { declined: true }> {
  if (!hasAnyRole(ctx.roles, DRAFT_WRITER_ROLES)) throw new ApiError("FORBIDDEN", FOLLOW_UP_ROLE_MESSAGE);
  const { outreach, parent } = await readFollowUpTarget(ctx, store, input.outreach_id);
  const company = await loadCompany(ctx, store, outreach.company_id);
  const newest = (await store.listCompanyDrafts(ctx.org.id, company.id, 2))[0] ?? null;
  requireFollowUpEligible({ ctx, outreach, newestState: newest?.state ?? null, companyStatus: company.status });
  // A new version learns which reader questions the version it replaces scored lowest (P-44), exactly like a first message. Advisory: no score, no feedback, same note.
  const readerFeedback = newest ? readerFeedbackOf(await latestPersonaResult(store, ctx.org.id, newest.id), newest.version) : null;
  const m = await gatherFollowUpMaterial(ctx, store, { company, parent, outreach, today: today(), readerFeedback });
  // Eligibility passed. From here on the AI is asked; before this point nothing was written and nothing was asked of it. The Autopilot spends its daily place here (`beforeAsk`).
  if (beforeAsk) {
    if (!(await beforeAsk())) return { declined: true };
  } else {
    await requireRoom(store, askerOf(ctx), "drafts", { at: now() }); // M6 (FR-CAP-2): a person's new follow-up counts as a draft and is refused at the month's limit
  }
  const activity = isAutopilot(ctx) ? await prepareActivityForDraft(
    m.selected, company, m.job.facts,
    await loadPublicDecisionMakerActivity(ctx.org.id, company, await followUpContactOf(store, ctx.org.id, outreach), now()),
  ) : null;
  if (activity?.topics.length) m.job.professional_topics = activity.topics;
  const ai = resolveDraftAi({
    orgId: ctx.org.id,
    userId: uid(ctx) ?? "automatic",
    companyId: company.id,
    companyDomain: company.domain,
    icpVersion: m.selected.icp_version,
    runId: null,
    today: today(),
    followUp: { parentDraftId: parent.id, outreachId: outreach.id },
  });
  await audit(ctx, store, "FOLLOWUP_DRAFT_REQUESTED", { type: "company", id: company.id }, {
    company_id: company.id,
    outreach_id: outreach.id,
    parent_draft_id: parent.id,
    facts: m.job.facts.length,
    ...(activity ? { linkedin_activity: activity.audit } : {}),
    ...(newest ? { previous_version: newest.version } : {}),
    ...(readerFeedback ? { reader_feedback: readerFeedback.weak.map((w) => w.criterion) } : {}),
  });

  const written = await writeAndCheck(ctx, store, m, ai, company.id);
  if ("pending" in written) return { pending: written.pending };
  return { row: await saveWritten(ctx, store, m, newest, written.proposal, written.validation, written.attempts) };
}
