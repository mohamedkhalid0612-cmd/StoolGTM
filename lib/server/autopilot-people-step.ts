/**
 * CR-018 phase F2, the people step of the Autopilot tick: for a researched company that has no saved contact, queue ONE people search (a FIND_CONTACTS task) for the LinkedIn companion. The contract
 * of a step is in autopilot-step-env.ts; the rules of the search are in lib/contracts/people.ts and lib/server/people-service.ts.
 *
 * The rules, all in code:
 *  - It runs only when the organization's Autopilot setting `find_contacts` is on (off by default), and only while the LinkedIn companion is switched on, not paused and not stopped.
 *  - The companies are ones `listAutopilotWork` calls waiting for a contact. Autopilot checks industry and niche evidence and uses researched company size to select decision roles.
 *    The queue (`queueTask`, the same function a person's click uses, run as the system) refuses anything else again: a suppressed, blocked, on-hold or duplicate company, a company that already has a live
 *    search, one searched less than FIND_RETRY_DAYS ago, one with the most contacts it may have.
 *  - A company is not queued while a search is live (queued or claimed), nor after a search that finished (found or not) within FIND_RETRY_DAYS, nor after a search that failed or needed a person
 *    within FIND_FAILED_COOLDOWN_HOURS. A cancelled search does not hold a company back (the person or the housekeeping cancelled it). So a company whose search found nobody is not searched again for
 *    30 days and does not use up the day's searches while it waits.
 *  - The day's number of searches is \`search_daily\` of the organization's LinkedIn limits (the same number the claim enforces), taken one by one with \`env.take\` (atomic).
 *  - Companies with insufficient fit evidence are skipped before they use the day's search budget.
 *
 * Privacy: this step handles company ids only. It reads no name, headline or link and writes only the company id to the audit row \`AUTOPILOT_SEARCH_QUEUED\`. A failure logs the error KIND only.
 */
import { FIND_RETRY_DAYS } from "@/lib/contracts";
import { renamedAfterSearch } from "./find-hold";
import { auditAutopilot, isExpectedRefusal, kindOf } from "./autopilot-core";
import type { AutopilotStepEnv } from "./autopilot-step-env";
import { queueTask } from "./linkedin-queue-service";
import { settingsOf } from "./linkedin-core";
import { titleKeywordsOfOrg } from "./people-service";
import { autopilotContactPolicy } from "./autopilot-contact-policy";

/** A search that FAILED or needed a person is tried again by the system only after this many hours (a failing page must not use every search of the day). */
export const FIND_FAILED_COOLDOWN_HOURS = 24;
const HOUR_MS = 3_600_000;

export async function runPeopleStep(env: AutopilotStepEnv): Promise<void> {
  if (!env.settings().find_contacts) return;
  const { store, ctx } = env;
  const org = ctx.org.id;

  // the companion must be able to work at all, and must have a search budget today
  const li = await settingsOf(store, org);
  if (!li.enabled || li.paused || li.kill_switch) return;
  const limit = li.limits.search_daily;
  const used = (await store.readAutopilotDay(org, env.day)).searches_queued ?? 0;
  if (limit <= 0 || used >= limit) return;
  const roles = await titleKeywordsOfOrg(store, org);

  const waiting = (await store.listAutopilotWork(org, 0)).waiting;
  if (waiting.length === 0) return;

  // the companies that were searched lately, or are being searched now
  const now = env.at.getTime();
  const recent = await store.listRecentFindTasks(org, new Date(now - FIND_RETRY_DAYS * 24 * HOUR_MS).toISOString());
  const renames = await store.listCompanyRenames(org, new Date(now - FIND_RETRY_DAYS * 24 * HOUR_MS).toISOString());
  const held = new Set<string>();
  for (const t of recent) {
    if (t.state === "QUEUED" || t.state === "CLAIMED") held.add(t.company_id);
    else if (t.state === "COMPLETED") { if (!renamedAfterSearch(renames, t.company_id, t.finished_at)) held.add(t.company_id); } // a search under a corrected name does not hold
    else if ((t.state === "FAILED" || t.state === "NEEDS_PERSON") && t.finished_at !== null && now - Date.parse(t.finished_at) < FIND_FAILED_COOLDOWN_HOURS * HOUR_MS) held.add(t.company_id);
  }

  for (const companyId of waiting) {
    if (held.has(companyId)) continue;
    if (!(await env.more())) return;
    if (!(await autopilotContactPolicy(store, org, companyId, roles, env.at))) continue;
    if (!(await env.take("searches_queued", limit))) return; // the day's searches are used up
    try {
      await queueTask(ctx, { kind: "FIND_CONTACTS", company_id: companyId });
    } catch (e) {
      if (isExpectedRefusal(e)) continue; // a plain "not now": the next company
      env.failed();
      console.warn(`Autopilot: the people step could not queue a search (${kindOf(e)}).`);
      return;
    }
    env.count("searches_queued");
    await auditAutopilot(store, org, null, "AUTOPILOT_SEARCH_QUEUED", null, { company_id: companyId });
  }
}
