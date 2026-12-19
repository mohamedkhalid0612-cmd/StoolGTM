/**
 * CR-018 phase F2: what the server does with the people the companion found (contract: lib/contracts/people.ts; owner decision A4 in project-docs/cr018-kickoff.md). Two parts, both pure
 * server code: the AI is never asked who to write to.
 *
 *  1. `titleKeywordsOfOrg`: the job-title phrases a search is given. They come from the decision roles of the organization's ACTIVE ICP (`titleKeywordsFromRoles`, after the same cleaning the AI jobs
 *     use: no phrase that holds contact data or reads like an instruction). A role is a job title, never a person.
 *  2. `processFindResult`: the companion returned up to five cards (name, headline, profile link). The server checks every card again, drops a link that is not a personal profile link, drops a
 *     person the company already has, picks ONE card with `pickBestCard` (the headline must name the company AND match a title phrase), saves that one as a contact (source "companion_search", nobody
 *     recorded as having added it, connection state NOT_CONNECTED, the company's contact maximum respected) and DISCARDS every other card: nothing of them is stored, logged or audited.
 *     `recordFindAudit` then writes the two audit rows (ids, the outcome code and counts only) and counts the day's `contacts_found`.
 *
 * Privacy (binding): a card is personal data. Only the chosen card's name and link reach the database (the contact row); the headline is read to choose and then dropped. No name, headline or
 * link is ever put in an audit row, a log line, an error or the task row. A card is plain text: nothing in it is followed or run, however it reads.
 */
import { randomUUID } from "node:crypto";
import {
  FIND_OUTCOMES,
  LINKEDIN_CONTACTS_PER_COMPANY_MAX,
  PersonCard,
  normalizeLinkedInProfileUrl,
  pickBestCard,
  titleKeywordsFromRoles,
  type FindOutcome,
} from "@/lib/contracts";
import { isCompanyBlocked } from "@/lib/domain/draft-facts";
import { toIcpState } from "@/lib/domain/icp";
import type { TaskRow } from "@/lib/domain/linkedin";
import { AUTOPILOT_NO_LIMIT } from "./autopilot-store";
import { linkedinAndDay } from "./autopilot-core";
import { plainIcpPhrases } from "./icp-phrases";
import { autopilotContactPolicy } from "./autopilot-contact-policy";
import { auditLinkedin } from "./linkedin-core";
import type { Store } from "./store";
import { profileRoleRank } from "../../companion/src/profile-fit.mjs";

/** The result of one people search as the server decided it. Ids, a fixed outcome word and counts: no card. */
export interface FindDecision {
  outcome: FindOutcome;
  /** How many cards the companion returned. */
  cards: number;
  /** The contact that was saved (outcome SAVED), else null. */
  contact_id: string | null;
}

/** The search phrases of the organization's active ICP: its decision roles as job titles, cleaned, at most six. Empty when the ICP has no usable role (the search is then not handed out). */
export async function titleKeywordsOfOrg(store: Store, orgId: string): Promise<string[]> {
  // Every caller is a system one (the companion's claim and result routes carry a device token, the Autopilot has no session), so the read is the server's, not a person's session read
  const current = toIcpState(await store.listIcpVersionsForServer(orgId)).current;
  return titleKeywordsFromRoles(plainIcpPhrases(current?.profile?.decision_roles));
}

/** A name as it is saved: whitespace collapsed, no control character. A card whose name is empty after that is dropped. */
const cleanName = (name: string): string => name.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();

/** The cards that pass the server's own check: the contract's shape again, a personal profile link in the stored form, a name. Everything else is dropped without a trace. */
function validCards(cards: readonly unknown[]): { name: string; headline: string; profile_url: string }[] {
  const out: { name: string; headline: string; profile_url: string }[] = [];
  for (const raw of cards) {
    const parsed = PersonCard.safeParse(raw);
    if (!parsed.success) continue;
    const profileUrl = normalizeLinkedInProfileUrl(parsed.data.profile_url);
    const name = cleanName(parsed.data.name);
    if (profileUrl === null || name === "") continue;
    if (out.some((c) => c.profile_url === profileUrl)) continue; // the same person twice in one result
    out.push({ name, headline: parsed.data.headline, profile_url: profileUrl });
  }
  return out;
}

/**
 * Decides and saves. Order of the outcomes: no usable card (NO_CARDS), the company already has the most contacts it may have (CONTACT_LIMIT), every usable card is a person the company already has
 * (ALL_DUPLICATES), no card names the company and matches a role (NO_MATCH, also when the company is blocked or has no ICP role to match: nothing is saved for it), else one contact is saved (SAVED).
 * The saved contact has no `added_by` and the source "companion_search". Nothing is audited here (the caller does it once the task has finished: see `recordFindAudit`).
 */
export async function processFindResult(store: Store, orgId: string, input: {
  task: Pick<TaskRow, "company_id"> & Partial<Pick<TaskRow, "queued_by">>;
  cards: readonly unknown[];
  at?: Date;
}): Promise<FindDecision> {
  const cards = input.cards.length;
  const usable = validCards(input.cards);
  if (usable.length === 0) return { outcome: "NO_CARDS", cards, contact_id: null };

  const [company] = await store.getCampaignCompanyInfos(orgId, [input.task.company_id]);
  if (!company || isCompanyBlocked(company.status)) return { outcome: "NO_MATCH", cards, contact_id: null };

  const have = await store.listContacts(orgId, company.id);
  if (have.length >= LINKEDIN_CONTACTS_PER_COMPANY_MAX) return { outcome: "CONTACT_LIMIT", cards, contact_id: null };
  const known = new Set(have.map((c) => c.profile_url));
  const fresh = usable.filter((c) => !known.has(c.profile_url));
  if (fresh.length === 0) return { outcome: "ALL_DUPLICATES", cards, contact_id: null };

  const roles = await titleKeywordsOfOrg(store, orgId);
  const policy = input.task.queued_by === null
    ? await autopilotContactPolicy(store, orgId, company.id, roles, input.at ?? new Date())
    : null;
  const best = input.task.queued_by === null
    ? policy && fresh.map((card) => ({ card, rank: profileRoleRank(card.headline, policy.company_name, policy.title_keywords) }))
        .filter(({ rank }) => rank >= 0).sort((a, b) => a.rank - b.rank)[0]?.card
    : pickBestCard(fresh, roles, company.name);
  if (!best) return { outcome: "NO_MATCH", cards, contact_id: null };

  const saved = await store.insertContact(orgId, { id: randomUUID(), company_id: company.id, name: best.name, profile_url: best.profile_url, added_by: null, source: "companion_search" });
  if (!saved.ok) return { outcome: saved.reason === "duplicate" ? "ALL_DUPLICATES" : "CONTACT_LIMIT", cards, contact_id: null }; // another request got there first
  return { outcome: "SAVED", cards, contact_id: saved.row.id };
}

/**
 * The audit rows of one finished search: `LINKEDIN_PEOPLE_SEARCHED` (company id, number of cards, the outcome word) and, when a contact was saved, `LINKEDIN_CONTACT_FOUND` (contact id and company id).
 * Ids, a fixed word and counts only. A saved contact also counts to the day's `contacts_found` (best effort: a counter that cannot be written never fails the result, and logs the error kind only).
 */
export async function recordFindAudit(store: Store, orgId: string, task: Pick<TaskRow, "id" | "company_id">, decision: FindDecision, at: Date): Promise<void> {
  await auditLinkedin(store, orgId, null, "LINKEDIN_PEOPLE_SEARCHED", { type: "linkedin_task", id: task.id }, { company_id: task.company_id, cards: decision.cards, outcome: decision.outcome });
  if (decision.contact_id === null) return;
  await auditLinkedin(store, orgId, null, "LINKEDIN_CONTACT_FOUND", { type: "linkedin_contact", id: decision.contact_id }, { company_id: task.company_id, contact_id: decision.contact_id });
  try {
    const { day } = await linkedinAndDay(store, orgId, at);
    await store.takeAutopilot(orgId, day, "contacts_found", AUTOPILOT_NO_LIMIT);
  } catch (e) {
    console.warn("people: the day's contacts_found could not be counted", e instanceof Error ? e.name : "unknown");
  }
}

/** True when the outcome word is one of the contract's (a guard for the tests that read audit rows back). */
export const isFindOutcome = (v: unknown): v is FindOutcome => (FIND_OUTCOMES as readonly unknown[]).includes(v);
