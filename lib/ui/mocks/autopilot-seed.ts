/**
 * The practice-mode sample sets of Autopilot (CR-018 phase F1): `?mock-seed=autopilot` and four variants. Each is the LinkedIn set (mocks/linkedin-seed.ts: the outreach set with the
 * companion on) with Autopilot's own data on top, so the Autopilot page, the Home card and the note on a released draft can all be seen. Add `&mock-roles=reviewer` (reads everything,
 * sees the held list, changes nothing) or `&mock-roles=researcher` (reads the settings and the numbers; the held list is a plain note) for those views.
 *
 *   autopilot          running, a busy morning: 3 companies started, 2 messages released, 3 held. Twelve drafts are held for a person, every hold reason at least once, newest
 *                      first (a second page of the list). Marlow Dairy's approved draft was released by Autopilot (it waits for its contact to accept: open it for the note and
 *                      the "Autopilot" badge); Brightfield Packaging's approved draft was approved by a person (nothing new is shown on it).
 *   autopilot-off      the default of every organization: switched off, the first-week numbers, nothing has ever run, nothing is held. Turn it on to see the typed confirmation.
 *   autopilot-paused   an Admin paused it two hours ago: the numbers stop, the held list stays, Resume is on.
 *   autopilot-blocked  on, but the LinkedIn companion is paused (a person is needed), so no message can go out: the page says why and links to the companion's settings.
 *   autopilot-empty    on and able to work, but nothing has happened yet: zeros, an empty held list.
 *   autopilot-reading  (CR-018 F2 to F4) the busy morning with "Find people on LinkedIn" and "Read replies" on, "Answer replies" off and no booking link saved: the Answer switch is greyed with
 *                      its reason, nothing is answered, every reply waits for a person (3 waiting), a meeting was booked. Built on the `linkedin-people` set.
 *   autopilot-people   (CR-018 F2 to F4) all three switches on and a booking link saved: the new numbers of the day (searches, people found, replies read, answers written, handed over, a
 *                      meeting), 10 replies waiting, 2 meetings, and two answers in the held list ("Answer to a reply": the turn limit, and the answer checks). Built on the `linkedin-people` set.
 * With the plain sets (`autopilot`, `-off`, `-paused`, `-blocked`, `-empty`) the three switches are off and no link is saved (the default of every organization). The words about follow-ups follow
 * the Read replies setting: in the plain sets (off) the page says Autopilot asks for follow-ups on its own only while Read replies is on and today's numbers show none asked for; in
 * `autopilot-reading` and `autopilot-people` (on) it says one follow-up after N days without a reply.
 *
 * The held drafts are real drafts of the set, so "Open the draft" works: a company's draft that failed its checks, one in Germany, one waiting for its score, one on a company that
 * was put on hold, a follow-up, and so on. Names are made up for the practice set.
 */
import type { AutopilotDayNumbers, AutopilotDraftKind, AutopilotHeldItem, AutopilotHoldReason } from "@/lib/contracts/autopilot";
import type { CompanyDetail } from "@/lib/contracts/company";
import type { PersonaBand } from "@/lib/contracts/status";
import { ago, byDomain, makeDraft, MS, researched, uuid } from "./drafts";
import { runImport } from "./intake";
import { seedLinkedin } from "./linkedin-seed";
import { ANSWER_DRAFTS, addAnswerDrafts, addReplies } from "./replies-seed";
import { emptyAutopilot } from "./autopilot";
import type { MockDb } from "./state";

const EXTRA_CSV = [
  "company_name,domain,country,source_of_record,collected_on,employees,contact_role,contact_email,notes",
  "Ashgrove Pallets,ashgrove-pallets.example,GB,Own CRM export,2026-11-12,90,,,",
  "Beacon Freight,beacon-freight.example,GB,Own CRM export,2026-11-12,130,,,",
  "Cobalt Cold Chain,cobalt-coldchain.example,GB,Own CRM export,2026-11-12,75,,,",
  "Dalton Distribution,dalton-distribution.example,IE,Own CRM export,2026-11-12,110,,,",
  "Elmstead Foods,elmstead-foods.example,GB,Own CRM export,2026-11-12,160,,,",
].join("\n");

interface HeldSample {
  /** A part of the company's domain. */
  domain: string;
  kind: AutopilotDraftKind;
  /** Minutes before now. */
  heldMinutesAgo: number;
  reasons: AutopilotHoldReason[];
  band: PersonaBand | null;
  overall: number | null;
  /** For a company that has no draft of its own in the set: the draft to add. */
  newDraft?: { n: number; version: number };
}

/** Newest first. Every hold reason is on at least one row. */
const HELD: readonly HeldSample[] = [
  { domain: "dunmore", kind: "FIRST", heldMinutesAgo: 30, reasons: ["BAND_TOO_LOW", "CONTACT_NOT_ALLOWED"], band: "MEDIUM", overall: 66 },
  { domain: "northwind", kind: "FIRST", heldMinutesAgo: 55, reasons: ["SCORE_NOT_READY"], band: null, overall: null },
  { domain: "castle-storage", kind: "FOLLOW_UP", heldMinutesAgo: 2 * 60, reasons: ["LIMIT_REACHED"], band: "HIGH", overall: 78 },
  { domain: "ashgrove-pallets", kind: "FIRST", heldMinutesAgo: 3 * 60, reasons: ["BAND_TOO_LOW"], band: "MEDIUM", overall: 68, newDraft: { n: 71, version: 1 } },
  { domain: "falke", kind: "FIRST", heldMinutesAgo: 5 * 60, reasons: ["CONSENT_NEEDED", "NO_CONTACT"], band: "HIGH", overall: 81 },
  { domain: "guess", kind: "FIRST", heldMinutesAgo: 6 * 60, reasons: ["CHECKS_NOT_PASSED", "REWRITES_USED"], band: null, overall: null },
  { domain: "beacon-freight", kind: "FIRST", heldMinutesAgo: 8 * 60, reasons: ["LIMIT_REACHED", "COMPANION_NOT_READY"], band: "HIGH", overall: 79, newDraft: { n: 72, version: 1 } },
  { domain: "greenfield-logistics", kind: "FIRST", heldMinutesAgo: 20 * 60, reasons: ["COMPANY_NOT_ALLOWED"], band: "HIGH", overall: 83, newDraft: { n: 60, version: 2 } },
  { domain: "cobalt-coldchain", kind: "FIRST", heldMinutesAgo: 22 * 60, reasons: ["RESEARCH_NEEDS_LOOK"], band: "HIGH", overall: 80, newDraft: { n: 73, version: 1 } },
  { domain: "lumen", kind: "FIRST", heldMinutesAgo: 26 * 60, reasons: ["BAND_TOO_LOW"], band: "LOW", overall: 48 },
  { domain: "dalton-distribution", kind: "FIRST", heldMinutesAgo: 30 * 60, reasons: ["CONTACT_NOT_ALLOWED"], band: "HIGH", overall: 77, newDraft: { n: 74, version: 1 } },
  { domain: "elmstead-foods", kind: "FIRST", heldMinutesAgo: 48 * 60, reasons: ["COMPANION_NOT_READY"], band: "HIGH", overall: 82, newDraft: { n: 75, version: 1 } },
];

const numbers = (n: Partial<AutopilotDayNumbers>): AutopilotDayNumbers => ({ discovery_runs: 0, companies_started: 0, drafts_written: 0, released: 0, held: 0, queued: 0, follow_ups_requested: 0, ...n });

/** The draft a held sample points at: its own new draft, or the company's newest draft of that kind in the set. */
function draftFor(db: MockDb, company: CompanyDetail, s: HeldSample) {
  if (s.newDraft) {
    const draft = makeDraft(company, { id: uuid(s.newDraft.n), version: s.newDraft.version, state: "DRAFT_READY", created_at: ago(s.heldMinutesAgo * MS.min + 20 * MS.min) });
    db.drafts.push(draft);
    return draft;
  }
  const wanted = s.kind === "FOLLOW_UP" ? 2 : 1;
  const own = db.drafts.filter((d) => d.company_id === company.id && (d.sequence ?? 1) === wanted && (d.state === "DRAFT_READY" || d.state === "NEEDS_RESOLUTION"));
  const newest = own.sort((a, b) => b.version - a.version)[0];
  if (!newest) throw new Error(`no draft for ${company.name}`);
  return newest;
}

export function seedAutopilot(db: MockDb, seed: string): void {
  if (db.autopilot) return; // React strict mode can run the mock setup twice
  const variant = seed === "autopilot" ? "on" : seed.replace(/^autopilot-?/, "") || "on";
  const people = variant === "people" || variant === "reading"; // CR-018 F2 to F4: the sets with the people switches on
  seedLinkedin(db, variant === "blocked" ? "linkedin-paused" : people ? "linkedin-people" : "linkedin");
  const state = emptyAutopilot();
  db.autopilot = state;
  if (variant === "off") return; // the default of every organization

  state.settings = { ...state.settings, enabled: true };
  state.updated_at = ago(2 * MS.day);
  if (variant === "empty") return;

  // Companies and drafts that the automatic check held.
  runImport(db, "autopilot-samples.csv", EXTRA_CSV);
  ["ashgrove-pallets", "beacon-freight", "cobalt-coldchain", "dalton-distribution", "elmstead-foods"].forEach((part, i) => researched(db, byDomain(db, part), 100 + i));
  const held: AutopilotHeldItem[] = HELD.map((s) => {
    const company = byDomain(db, s.domain);
    const draft = draftFor(db, company, s);
    return {
      draft_id: draft.id,
      company: { id: company.id, name: company.name },
      draft_kind: s.kind,
      held_at: ago(s.heldMinutesAgo * MS.min),
      reasons: s.reasons,
      band: s.band,
      overall: s.overall,
    };
  });
  // CR-018 F4: two answers to replies are held for a person in every set that has held drafts (a held answer stays held after answering is switched off): one that reached the turn limit, and
  // one that failed its answer checks. Each is a real draft of sequence 3 (mocks/replies-seed.ts), so "Open the draft" shows the Reply tag and the answer rules.
  addAnswerDrafts(db);
  const answer = (key: keyof typeof ANSWER_DRAFTS): AutopilotHeldItem => {
    const draft = db.drafts.find((d) => d.id === uuid(ANSWER_DRAFTS[key]))!;
    const company = db.companies.find((c) => c.id === draft.company_id)!;
    return {
      draft_id: draft.id,
      company: { id: company.id, name: company.name },
      draft_kind: "REPLY",
      held_at: ago(key === "failed" ? 25 * MS.min : 50 * MS.min),
      reasons: key === "failed" ? ["CHECKS_NOT_PASSED", "NO_BOOKING_LINK"] : ["REPLY_TURN_LIMIT"],
      band: null,
      overall: null,
    };
  };
  state.held = [answer("failed"), answer("held"), ...held];
  state.waiting_for_contact = variant === "blocked" ? 5 : 4;

  // A draft that the Autopilot gate approved (it waits for its contact to accept) and one that a person approved: the first carries the note and the badge, the second nothing new.
  const released = db.drafts.find((d) => d.id === uuid(50));
  if (released) released.approved_via = "autopilot";
  const byPerson = db.drafts.find((d) => d.id === uuid(7));
  if (byPerson) byPerson.approved_via = "person";

  if (variant === "paused") {
    state.paused = true;
    state.pause_reason = "MANUAL";
    state.paused_at = ago(2 * MS.hour);
    state.today = numbers({ discovery_runs: 1, companies_started: 2, drafts_written: 2, released: 1, held: 1, queued: 1 });
    state.last_tick_at = ago(2 * MS.hour + 3 * MS.min);
  } else if (variant === "blocked") {
    state.today = numbers({ discovery_runs: 1, companies_started: 1, drafts_written: 2, held: 2 });
    state.last_tick_at = ago(6 * MS.min);
  } else if (people) {
    state.today =
      variant === "people"
        ? numbers({ discovery_runs: 1, companies_started: 3, drafts_written: 6, released: 2, held: 5, queued: 3, follow_ups_requested: 1, searches_queued: 3, contacts_found: 2, replies_read: 4, answers_written: 2, handed_over: 3, meetings_booked: 1 })
        : numbers({ discovery_runs: 1, companies_started: 3, drafts_written: 4, released: 2, held: 3, queued: 2, follow_ups_requested: 1, searches_queued: 3, contacts_found: 2, replies_read: 4, handed_over: 4, meetings_booked: 1 });
    state.last_tick_at = ago(4 * MS.min);
    state.settings = {
      ...state.settings,
      find_contacts: true,
      read_replies: true,
      answer_replies: variant === "people",
      booking_link: variant === "people" ? "https://cal.com/sample-agency/intro" : null,
    };
    // The replies of the set (mocks/replies-seed.ts).
    addReplies(db);
  } else {
    // Read replies is off in the plain sets, and Autopilot asks for follow-ups on its own only while it is on: none were asked for today.
    state.today = numbers({ discovery_runs: 1, companies_started: 3, drafts_written: 4, released: 2, held: 3, queued: 2 });
    state.last_tick_at = ago(4 * MS.min);
  }
  const dayKey = (daysAgo: number) => new Date(Date.now() - daysAgo * MS.day).toISOString().slice(0, 10);
  state.days = {
    [dayKey(1)]: numbers({ discovery_runs: 1, companies_started: 3, drafts_written: 3, released: 3, queued: 3 }),
    // A follow-up was asked for on an earlier day only in the sets where Read replies is on.
    [dayKey(2)]: numbers({ discovery_runs: 1, companies_started: 3, drafts_written: 4, released: 2, held: 2, queued: 2, follow_ups_requested: people ? 1 : 0 }),
  };
}
