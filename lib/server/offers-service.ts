/**
 * Offers business operations (CR-007, M4d). Same shape as the ICP flow: route handlers stay thin, every function takes the SessionContext
 * from the guard, the organization id is never read from input. Offer text never goes into the audit log, logs or errors.
 * The model proposes, code decides: grounding, labels, pricing and the guarantee check run here on every answer, in every AI mode.
 */
import { AiTaskPending } from "@/lib/ai/icp";
import { EditOfferInput, MAX_SELECTED_OFFERS, missingBeforeProgress, Offer, OFFER_GENERATIONS_PER_DAY, OFFER_KINDS, type EditOfferInput as EditOfferInputT, type GenerateOffersInput, type GenerateOffersPending, type GenerateOffersResponse, type LeadGenContext, type OfferKind, type OffersState, type OffersTaskStatus, type SelectOfferInput } from "@/lib/contracts";
import { toIcpState } from "@/lib/domain/icp";
import {
  buildLeadGenContext,
  canRegenerate,
  CHOOSE_FIRST,
  contentOf,
  currentSelectionSet,
  groundBasedOn,
  icpToOfferInput,
  kindsToMake,
  NO_PROBLEMS_WARNING,
  offersState,
  sanitizePricing,
  selectionBlock,
  stampRiskReversal,
  toOffer,
  type OfferIcpInput,
  type OfferRow,
} from "@/lib/domain/offers";
import type { IcpVersion } from "@/lib/contracts";
import { uid, type ActingContext } from "./actor";
import type { SessionContext } from "./auth";
import { getDeps } from "./deps";
import { ApiError, notFound } from "./errors";
import { logEvent, queueRoot, readResult, readTask, rejectResult, updateTask } from "./dev-ai-queue";
import { resolveOffersAi, type OffersAi, type OffersAiInput, type OfferBody } from "./offers-ai";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The development queue stores who asked; the system has no user id, so the task carries this word instead. */
const AUTOPILOT_USER = "autopilot";
const WAITING = "Waiting for the AI. In development, ask Claude Code to process the pending AI tasks.";

/** The answer was not usable (shape or guarantee rules). In development the reason goes back to Claude Code; in production it is an INTERNAL error. */
class OffersRejected extends Error {}

async function currentIcp(ctx: ActingContext): Promise<{ current: IcpVersion | null; versions: IcpVersion[] }> {
  const { store } = await getDeps();
  const state = toIcpState(await store.listIcpVersions(ctx.org.id));
  return { current: state.current, versions: state.versions };
}

/** Offer ids come from the URL and are matched in the database: anything that is not an id is simply not found. */
async function findOffer(ctx: ActingContext, id: string): Promise<OfferRow> {
  const { store } = await getDeps();
  if (!UUID.test(id)) throw notFound();
  const row = await store.getOffer(ctx.org.id, id);
  if (row) return row;
  if (await store.existsInOtherOrg("offer", id, ctx.org.id)) {
    await store.audit({ orgId: ctx.org.id, actor: uid(ctx), action: "CROSS_ORG_ACCESS_DENIED", targetType: "offer", targetId: id });
  }
  throw notFound(); // another organization's offer is indistinguishable from a missing one (NFR-SEC-2)
}

/** GET /api/offers (all roles). */
export async function getOffers(ctx: ActingContext): Promise<OffersState> {
  const { store } = await getDeps();
  const { current } = await currentIcp(ctx);
  const rows = await store.listOffers(ctx.org.id);
  const selected = current ? currentSelectionSet(await store.listSelections(ctx.org.id, current.version), current.version) : [];
  return offersState({ currentVersion: current?.version ?? null, rows, selectedOfferIds: selected.map((s) => s.offer_id) });
}

/**
 * Turns the AI's proposals into saveable content. Code decides: only the requested kinds, `based_on` limited to items that exist in the ICP,
 * `pricing_model` only from the user's own purchasing item, the approval flag and the label set here, the contract shape enforced, and the
 * guarantee check run on every offer. Anything else throws OffersRejected: an unsafe offer is never saved.
 */
function prepare(result: { offers: readonly OfferBody[] }, input: OfferIcpInput, kinds: readonly OfferKind[], ai: OffersAi, now: string): { kind: OfferKind; content: ReturnType<typeof contentOf> }[] {
  const out: { kind: OfferKind; content: ReturnType<typeof contentOf> }[] = [];
  for (const kind of kinds) {
    const body = result.offers.find((o) => o.kind === kind);
    if (!body) throw new OffersRejected(`The offer of kind ${kind} is missing`);
    const stamped = stampRiskReversal({ ...body });
    const meta = { id: "pending", icp_version: input.icp_version, status: "DRAFT", created_at: now, updated_at: now };
    const draft = {
      ...stamped,
      ...meta,
      based_on: groundBasedOn(Array.isArray(body.based_on) ? (body.based_on as { section: never; text: string }[]) : [], input.profile),
      ...(kind === "REGULAR" ? { pricing_model: sanitizePricing(typeof body.pricing_model === "string" ? body.pricing_model : null, input.profile) } : {}),
    };
    const parsed = Offer.safeParse(draft);
    if (!parsed.success) throw new OffersRejected(`The offer of kind ${kind} does not fit the format`);
    const verdict = ai.check(parsed.data, input);
    if (!verdict.ok) throw new OffersRejected(verdict.reason);
    out.push({ kind, content: contentOf(parsed.data) });
  }
  return out;
}

interface Finalize {
  icp: OfferIcpInput;
  kinds: OfferKind[];
  result: { offers: readonly OfferBody[]; warnings: readonly string[] };
  ai: OffersAi;
}

/** The offers of this ICP version that are NOT being regenerated (name, headline and risk reversal type), so a new one differs from them. */
function keptOffers(rows: readonly OfferRow[], version: number, kinds: readonly OfferKind[]): { kind: OfferKind; name: string; headline: string; risk_reversal?: { type: never } }[] {
  return rows
    .filter((r) => r.icp_version === version && !kinds.includes(r.kind))
    .map((r) => {
      const c = r.content as unknown as { name?: string; headline?: string; risk_reversal?: { type?: string } };
      return { kind: r.kind, name: String(c.name ?? ""), headline: String(c.headline ?? ""), ...(c.risk_reversal?.type ? { risk_reversal: { type: c.risk_reversal.type as never } } : {}) };
    });
}

/** Saves a verified answer: replaces the offers of these kinds for the ICP version and records one audit event without any offer text. */
async function saveGenerated(ctx: ActingContext, f: Finalize): Promise<GenerateOffersResponse> {
  const { store } = await getDeps();
  const prepared = prepare(f.result, f.icp, f.kinds, f.ai, new Date().toISOString());
  // M4d audit: regenerating the selected offer replaces it with a new row, so the selection no longer points at anything. Say so, instead of silently losing it.
  const before = await store.listOffers(ctx.org.id);
  const chosen = currentSelectionSet(await store.listSelections(ctx.org.id, f.icp.icp_version), f.icp.icp_version);
  const chosenKinds = chosen.map((c) => before.find((r) => r.id === c.offer_id)?.kind).filter((k): k is OfferKind => !!k);
  const selectionReplaced = chosenKinds.some((k) => f.kinds.includes(k));
  await store.replaceOffers(ctx.org.id, f.icp.icp_version, f.kinds, prepared, uid(ctx));
  const rows = (await store.listOffers(ctx.org.id)).filter((r) => r.icp_version === f.icp.icp_version);
  const offers = rows.map(toOffer).filter((o): o is Offer => o !== null);
  const templates = prepared.filter((p) => (p.content.risk_reversal as { is_template?: boolean } | undefined)?.is_template === true).length;
  await store.audit({
    orgId: ctx.org.id,
    actor: uid(ctx),
    action: "OFFERS_GENERATED",
    targetType: "icp_version",
    targetId: String(f.icp.icp_version),
    details: { icp_version: f.icp.icp_version, kinds: f.kinds, templates, ...(selectionReplaced ? { selection_replaced: true } : {}) },
  });
  const warnings = [...f.result.warnings];
  if (selectionReplaced) warnings.push("The offer you had chosen was replaced, so please choose your offer again.");
  if (!f.icp.hasProblems && !warnings.includes(NO_PROBLEMS_WARNING)) warnings.push(NO_PROBLEMS_WARNING);
  const order = new Map(["NO_BRAINER_A", "NO_BRAINER_B", "REGULAR"].map((k, i) => [k, i]));
  offers.sort((a, b) => (order.get(a.kind) ?? 0) - (order.get(b.kind) ?? 0));
  return { icp_version: f.icp.icp_version, offers, warnings };
}

export type GenerateOffersOutcome = GenerateOffersResponse | GenerateOffersPending;

/**
 * POST /api/offers/generate (admin). Makes the three offers of the current ICP version, or only some kinds (the rest stay untouched).
 * 201 with the offers, or 202 "waiting_for_ai" when the AI step runs through the development queue (CR-004).
 */
export async function generateOffers(ctx: ActingContext, input: GenerateOffersInput): Promise<GenerateOffersOutcome> {
  const { store } = await getDeps();
  const { current, versions } = await currentIcp(ctx);
  if (input.icp_version !== undefined && !versions.some((v) => v.version === input.icp_version)) throw notFound();
  if (!current) throw new ApiError("CONFLICT", "Finish your ICP before making offers: it needs at least one customer industry and one country.");
  if (input.icp_version !== undefined && input.icp_version !== current.version) throw new ApiError("CONFLICT", "Offers can only be made for your current ICP version.");
  const icp = icpToOfferInput(current);
  if (!icp) throw new ApiError("CONFLICT", "Finish your ICP before making offers: it needs at least one customer industry and one country.");
  const missing = missingBeforeProgress(icp.criteria);
  if (missing) throw new ApiError("CONFLICT", missing); // choose a niche and a company size on the ICP page first

  const kinds = kindsToMake(input.kinds);
  if (!canRegenerate(kinds, await store.listOffers(ctx.org.id), icp.icp_version)) throw new ApiError("CONFLICT", "Make all three offers first, then regenerate single ones.");

  const keep = keptOffers(await store.listOffers(ctx.org.id), icp.icp_version, kinds); // the offers that stay as they are: the new one must differ from them
  const aiInput: OffersAiInput = { icp_version: icp.icp_version, criteria: icp.criteria, profile: icp.profile, kinds, today: new Date().toISOString().slice(0, 10), ...(keep.length > 0 ? { keep } : {}) };
  const ai = resolveOffersAi({ orgId: ctx.org.id, userId: uid(ctx) ?? AUTOPILOT_USER, icpVersion: icp.icp_version, kinds }); // AI_NOT_CONFIGURED before anything is counted

  // Cost guard: reserved BEFORE the AI is asked. The event is written first and counted afterwards, so parallel requests and still-pending
  // development tasks all count, and at most the allowed number get through. A refused attempt writes nothing.
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const limited = (): ApiError => new ApiError("RATE_LIMITED", "You have reached today's limit for making offers. Please try again tomorrow, or edit the offers you have.");
  if ((await store.countAuditEvents(ctx.org.id, "OFFERS_GENERATION_STARTED", since)) >= OFFER_GENERATIONS_PER_DAY) throw limited();
  await store.audit({ orgId: ctx.org.id, actor: uid(ctx), action: "OFFERS_GENERATION_STARTED", targetType: "icp_version", targetId: String(icp.icp_version) });
  if ((await store.countAuditEvents(ctx.org.id, "OFFERS_GENERATION_STARTED", since)) > OFFER_GENERATIONS_PER_DAY) throw limited();

  try {
    const result = await ai.generate(aiInput);
    return await saveGenerated(ctx, { icp, kinds, result, ai });
  } catch (e) {
    if (e instanceof AiTaskPending) {
      // Development queue: the task exists, the answer comes later. Nothing is saved yet.
      return { status: "waiting_for_ai", task_id: e.taskId, message: WAITING };
    }
    await store.audit({ orgId: ctx.org.id, actor: uid(ctx), action: "OFFERS_GENERATION_FAILED", targetType: "icp_version", targetId: String(icp.icp_version), details: { code: e instanceof ApiError ? e.code : "INTERNAL" } });
    if (e instanceof ApiError) throw e;
    throw new ApiError("INTERNAL", "The AI service could not draft your offers right now. Please try again.");
  }
}

const finalizing = new Set<string>();

/**
 * GET /api/offers/generate/[taskId] (admin, development queue only). Checks whether Claude Code has written the answer; if so, verifies it
 * with the SAME code as production and saves it. Another organization's task is 404 (NFR-SEC-2).
 */
export async function getOffersTask(ctx: ActingContext, taskId: string): Promise<OffersTaskStatus> {
  const { store } = await getDeps();
  let root: string;
  try {
    root = queueRoot();
  } catch {
    throw notFound(); // the queue does not exist in production
  }
  const task = readTask(root, taskId);
  if (!task || task.kind !== "offers" || !task.offers) throw notFound();
  if (task.org_id !== ctx.org.id) {
    await store.audit({ orgId: ctx.org.id, actor: uid(ctx), action: "CROSS_ORG_ACCESS_DENIED", targetType: "ai_task", targetId: taskId });
    throw notFound();
  }
  const pending = (): OffersTaskStatus => {
    const fresh = readTask(root, task.id) ?? task; // re-read: a rejected answer has just updated the task
    return { status: "waiting_for_ai", task_id: task.id, message: WAITING, ...(fresh.last_error ? { last_error: fresh.last_error } : {}) };
  };

  const { current } = await currentIcp(ctx);
  const version = task.offers.icp_version;
  const icp = current && current.version === version ? icpToOfferInput(current) : null;
  if (task.status === "failed" && task.failure) return { status: "failed", error: task.failure };
  if (task.status === "done" && task.offers_finalized) {
    const rows = (await store.listOffers(ctx.org.id)).filter((r) => r.icp_version === version);
    const offers = rows.map(toOffer).filter((o): o is Offer => o !== null);
    const order = ["NO_BRAINER_A", "NO_BRAINER_B", "REGULAR"];
    offers.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
    return { status: "done", icp_version: version, offers, warnings: icp && !icp.hasProblems ? [NO_PROBLEMS_WARNING] : [] };
  }
  // The ICP changed while the task waited: the answer would belong to an old version. Offers are never saved for it.
  if (!icp) return { status: "failed", error: { code: "CONFLICT", message: "Your ICP changed while the offers were being drafted. Make the offers again." } };

  let raw: unknown;
  try {
    raw = readResult(root, task.id);
  } catch {
    rejectResult(root, task.id, "The result file is not valid JSON");
    return pending();
  }
  if (raw === null) return pending();
  const requested = task.offers.kinds as OfferKind[];
  const changedSince = (await store.listOffers(ctx.org.id)).some((r) => r.icp_version === version && requested.includes(r.kind) && r.updated_at > task.created_at);
  if (changedSince) return { status: "failed", error: { code: "CONFLICT", message: "Your offers changed after this request was made, so this answer was not used. Ask again if you still want new offers." } };
  if (finalizing.has(task.id)) return pending();
  finalizing.add(task.id);
  try {
    const started = Date.now();
    const kinds = requested;
    const ai = resolveOffersAi({ orgId: ctx.org.id, userId: uid(ctx) ?? AUTOPILOT_USER, icpVersion: version, kinds });
    const keep = keptOffers(await store.listOffers(ctx.org.id), version, kinds);
    const aiInput: OffersAiInput = { icp_version: version, criteria: icp.criteria, profile: icp.profile, kinds, today: task.input.today, ...(keep.length > 0 ? { keep } : {}) };
    let saved: GenerateOffersResponse;
    try {
      const result = ai.verify(raw, aiInput);
      saved = await saveGenerated(ctx, { icp, kinds, result: { offers: result.offers, warnings: [...task.warnings, ...result.warnings] }, ai });
    } catch (e) {
      if (e instanceof ApiError) throw e;
      rejectResult(root, task.id, e instanceof Error ? e.message : "The result was not valid");
      return pending();
    }
    updateTask(root, task.id, { status: "done", offers_finalized: { icp_version: version, at: new Date().toISOString() } });
    logEvent(root, { event: "task_finalized", task: task.id, kind: "offers", version, verify_ms: Date.now() - started });
    return { status: "done", ...saved };
  } finally {
    finalizing.delete(task.id);
  }
}

/** PUT /api/offers/[id] (admin). Same safety rules as generation; the label and the approval flag are set by the server, never by the client. */
export async function editOffer(ctx: SessionContext, id: string, input: EditOfferInputT): Promise<Offer> {
  const { store } = await getDeps();
  const row = await findOffer(ctx, id);
  const offer = toOffer(row);
  if (!offer) throw new ApiError("INTERNAL", "This offer could not be read. Please make the offers again.");

  const allowed = new Set(["name", "headline", "description", "customer_benefits", "deliverables", "limitations", "cta", "why_compelling", "to_confirm", ...(offer.kind === "NO_BRAINER_A" ? ["promise", "timeframe", "risk_reversal"] : []), ...(offer.kind === "NO_BRAINER_B" ? ["value_stack", "risk_reversal"] : []), ...(offer.kind === "REGULAR" ? ["pricing_model"] : [])]);
  const fields: Record<string, string> = {};
  for (const k of Object.keys(input)) if (!allowed.has(k)) fields[k] = "This field does not apply to this kind of offer";
  if (Object.keys(fields).length > 0) throw new ApiError("VALIDATION_FAILED", "Some fields do not apply to this offer.", fields);

  const { risk_reversal: edit, ...rest } = EditOfferInput.parse(input);
  const merged: Record<string, unknown> = { ...offer, ...rest };
  if (edit && "risk_reversal" in offer) {
    const { is_template: _t, ...old } = offer.risk_reversal;
    void _t; // an edited risk reversal is the user's wording now, not the standard template
    merged.risk_reversal = { ...old, ...edit };
  }
  const now = new Date().toISOString();
  const parsed = Offer.safeParse({ ...stampRiskReversal(merged), status: "EDITED", updated_at: now });
  if (!parsed.success) {
    const bad: Record<string, string> = {};
    for (const issue of parsed.error.issues) bad[issue.path.join(".") || "_"] ??= issue.message;
    throw new ApiError("VALIDATION_FAILED", "Some fields are missing or invalid.", bad);
  }

  // The check reads the ICP version the offer was made from (an offer of an older version can still be edited).
  const { versions } = await currentIcp(ctx);
  const own = versions.find((v) => v.version === offer.icp_version);
  const icp = own ? icpToOfferInput(own) : null;
  if (!icp) throw new ApiError("INTERNAL", "This offer could not be checked. Please make the offers again.");
  // The other no-brainer of the same ICP version: an edit must not make A and B the same (name, headline or risk reversal type).
  const otherKind: OfferKind | null = offer.kind === "NO_BRAINER_A" ? "NO_BRAINER_B" : offer.kind === "NO_BRAINER_B" ? "NO_BRAINER_A" : null;
  const counterpart = otherKind ? keptOffers(await store.listOffers(ctx.org.id), offer.icp_version, [offer.kind]).find((k) => k.kind === otherKind) : undefined;
  const verdict = resolveOffersAi({ orgId: ctx.org.id, userId: ctx.user.id, icpVersion: offer.icp_version, kinds: [offer.kind] }).check(parsed.data, icp, {
    source: "user",
    ...(counterpart ? { counterpart } : {}),
  });
  if (!verdict.ok) throw new ApiError("VALIDATION_FAILED", verdict.reason, { _: verdict.reason }); // refused: nothing is saved

  const saved = await store.updateOffer(ctx.org.id, id, contentOf(parsed.data));
  if (!saved) throw notFound();
  await store.audit({ orgId: ctx.org.id, actor: ctx.user.id, action: "OFFER_EDITED", targetType: "offer", targetId: id, details: { kind: offer.kind, icp_version: offer.icp_version, fields: Object.keys(input) } });
  const out = toOffer(saved);
  if (!out) throw new ApiError("INTERNAL", "Something went wrong. Please try again.");
  return out;
}

/**
 * POST /api/offers/select (admin). The owner selects ONE or TWO offers per ICP version: the selection is sent as a whole and replaces the earlier
 * one; the history stays. Only offers of the CURRENT ICP version can be chosen. Returns the new state of the page.
 */
export async function selectOffer(ctx: ActingContext, input: SelectOfferInput): Promise<OffersState> {
  const { store } = await getDeps();
  const ids = [...new Set(input.offer_ids ?? (input.offer_id ? [input.offer_id] : []))];
  if (ids.length === 0 || ids.length > MAX_SELECTED_OFFERS) throw new ApiError("VALIDATION_FAILED", `Select one or two offers (at most ${MAX_SELECTED_OFFERS}).`);
  const { current } = await currentIcp(ctx);
  const rows: OfferRow[] = [];
  for (const id of ids) {
    const row = await findOffer(ctx, id);
    const block = selectionBlock(row, current?.version ?? null);
    if (block) throw new ApiError("CONFLICT", block);
    if (!toOffer(row)) throw new ApiError("INTERNAL", "This offer could not be read. Please make the offers again.");
    rows.push(row);
  }
  const version = rows[0]!.icp_version;
  if (rows.some((r) => r.icp_version !== version)) throw new ApiError("CONFLICT", "Choose offers of the same ICP version.");
  const previous = currentSelectionSet(await store.listSelections(ctx.org.id, version), version);
  const same = previous.length === rows.length && rows.every((r) => previous.some((p) => p.offer_id === r.id));
  if (same) return getOffers(ctx); // already the selection: no duplicate history rows
  // One time for the whole selection, and always later than the previous selection (so "the newest selection" is well defined, even inside one millisecond).
  const newestBefore = previous.reduce((m, p) => (p.selected_at > m ? p.selected_at : m), "");
  const at = new Date(Math.max(Date.now(), newestBefore ? new Date(newestBefore).getTime() + 1 : 0)).toISOString();
  await store.insertSelections(ctx.org.id, rows.map((r) => ({ icpVersion: version, offerId: r.id, offerKind: r.kind, selectedBy: uid(ctx) })), at);
  await store.audit({
    orgId: ctx.org.id,
    actor: uid(ctx),
    action: "OFFER_SELECTED",
    targetType: "offer",
    targetId: rows[0]!.id,
    details: { kinds: rows.map((r) => r.kind), icp_version: version, replaced: previous.map((p) => p.offer_id) },
  });
  return getOffers(ctx);
}

/**
 * The gate lead discovery (M4b) calls: the selected offer of the CURRENT ICP version with the ICP's criteria, qualification and profile.
 * Throws 409 CONFLICT "Choose an offer first" when no offer is selected for the current version (or the selected one was regenerated away).
 */
export async function requireSelectedOffer(ctx: ActingContext): Promise<LeadGenContext> {
  const { store } = await getDeps();
  const choose = (): ApiError => new ApiError("CONFLICT", CHOOSE_FIRST);
  const { current } = await currentIcp(ctx);
  if (!current) throw choose();
  const selection = currentSelectionSet(await store.listSelections(ctx.org.id, current.version), current.version);
  if (selection.length === 0) throw choose();
  const found: Offer[] = [];
  for (const s of selection) {
    const row = await store.getOffer(ctx.org.id, s.offer_id);
    const offer = row && row.icp_version === current.version ? toOffer(row) : null;
    if (offer) found.push(offer); // a selected offer replaced by a regenerate is simply gone
  }
  found.sort((x, y) => OFFER_KINDS.indexOf(x.kind) - OFFER_KINDS.indexOf(y.kind));
  if (found.length === 0) throw choose(); // everything selected was replaced by a regenerate: choose again
  const context = buildLeadGenContext(current, found[0]!, found);
  const missingNow = context ? missingBeforeProgress(context.criteria) : null;
  if (missingNow) throw new ApiError("CONFLICT", missingNow);
  if (!context) throw choose();
  return context;
}

/** GET /api/offers/selected (all roles). */
export const getSelectedOffer = requireSelectedOffer;
