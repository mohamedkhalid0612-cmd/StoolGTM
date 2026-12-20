/**
 * The offers step of the Autopilot tick (owner decision 2026-12-20: the process is fully automated, so the system chooses its own offers).
 *
 * Lead discovery and drafting both need a SELECTED offer for the CURRENT ICP version. Every ICP edit makes a new version, and the offers of the old
 * version no longer count, so without this step the Autopilot stopped the moment the owner edited the ICP ("Choose an offer first").
 *
 * What it does, as the system, through the same service functions a person's click calls (so every grounding, guarantee and label rule runs):
 *  1. a selected offer exists for the current version: nothing to do;
 *  2. the version has no offers yet: ask for all three (a development-queue answer arrives later: the step remembers the task and looks again);
 *  3. offers exist but none is selected: select the kinds the owner chose last time (the most recent earlier version with a selection), else NO_BRAINER_A.
 *
 * A plain refusal (ICP unfinished, AI not set up, the day's limit) is skipped quietly. No offer text goes into an audit row, a log line or a count.
 */
import { OFFER_KINDS, type OfferKind } from "@/lib/contracts";
import { toIcpState } from "@/lib/domain/icp";
import { currentSelectionSet } from "@/lib/domain/offers";
import { isExpectedRefusal, kindOf } from "./autopilot-core";
import type { AutopilotStepEnv } from "./autopilot-step-env";
import { generateOffers, getOffersTask, requireSelectedOffer, selectOffer } from "./offers-service";

const DEFAULT_KIND: OfferKind = "NO_BRAINER_A";
/** org id -> the development-queue task that is making this organization's offers (in memory: a restart simply asks again, within the day's limit). */
const pending = new Map<string, string>();

export function resetOffersStepMemory(): void {
  pending.clear();
}

export async function runOffersStep(env: AutopilotStepEnv): Promise<void> {
  const { store, ctx } = env;
  const org = ctx.org.id;
  try {
    await requireSelectedOffer(ctx);
    pending.delete(org);
    return; // an offer is already selected for the current ICP version
  } catch (e) {
    if (!isExpectedRefusal(e)) throw e;
  }
  const state = toIcpState(await store.listIcpVersions(org));
  const current = state.current;
  if (!current) return;
  if (!(await env.more())) return;

  const offersOfVersion = async () => (await store.listOffers(org)).filter((row) => row.icp_version === current.version);
  let rows = await offersOfVersion();
  if (rows.length < OFFER_KINDS.length) {
    try {
      const taskId = pending.get(org);
      if (taskId) {
        const status = await getOffersTask(ctx, taskId);
        if (status.status === "waiting_for_ai") return;
        pending.delete(org);
        if (status.status === "failed") return;
      } else {
        const made = await generateOffers(ctx, {});
        if ("status" in made && made.status === "waiting_for_ai") {
          pending.set(org, made.task_id);
          return;
        }
      }
    } catch (e) {
      if (isExpectedRefusal(e)) return;
      env.failed();
      console.warn(`Autopilot: the offers could not be made (${kindOf(e)}).`);
      return;
    }
    rows = await offersOfVersion();
    if (rows.length < OFFER_KINDS.length) return;
  }

  // The kinds the owner chose last time, from the newest earlier version that has a selection.
  let wanted: OfferKind[] = [];
  for (const version of state.versions.map((v) => v.version).filter((v) => v < current.version).sort((a, b) => b - a)) {
    const kinds = currentSelectionSet(await store.listSelections(org, version), version).map((s) => s.offer_kind);
    if (kinds.length > 0) {
      wanted = [...new Set(kinds)];
      break;
    }
  }
  const chosen = wanted.flatMap((kind) => rows.find((row) => row.kind === kind) ?? []);
  const picks = chosen.length > 0 ? chosen : rows.filter((row) => row.kind === DEFAULT_KIND);
  if (picks.length === 0 || !(await env.more())) return;
  try {
    await selectOffer(ctx, { offer_ids: picks.map((row) => row.id), confirm: true }); // writes its own OFFER_SELECTED audit row (no actor, marked as the Autopilot)
  } catch (e) {
    if (isExpectedRefusal(e)) return;
    env.failed();
    console.warn(`Autopilot: the offers could not be selected (${kindOf(e)}).`);
    return;
  }
}
