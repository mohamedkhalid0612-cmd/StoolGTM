/**
 * The practice-mode sample set of the outreach workspace (CR-015 phase A): `?mock-seed=outreach` (add `&mock-roles=researcher` for the read-only view,
 * `&mock-roles=reviewer` for a person who may record outcomes but not write drafts). It is the approvals sample set (mocks/drafts.ts) plus eight more
 * companies whose drafts were copied or exported:
 *
 *   Kestrel Freight        exported, not marked yet: the Mark as sent box is on (the approvals set has it too)
 *   Orchard Haulage        exported, but on hold: the box shows the server's sentence instead of the button
 *   Harbour Cold Chain     sent by email, no outcome, follow-up date yesterday: DUE
 *   Pennine Haulage        sent on LinkedIn 13 days ago, no outcome, AND a follow-up was sent on LinkedIn 6 days ago (a "Follow-up" row, No reply; marking it
 *                          cleared the first message's reminder date). It has no button: one follow-up per first message, and this one was sent.
 *   Greenfield Logistics   sent by email, no outcome, put on hold afterwards: carries a company note; no follow-up button, the hold is the reason
 *   Atlas Distribution     sent by email: Replied; no follow-up button, the reply is the reason
 *   Riverside Couriers     sent by email: Meeting booked
 *   Castle Storage         sent on LinkedIn: No reply, follow-up date in ten days (No reply keeps the date, so a Reviewer can still change it). Its follow-up
 *                          draft was written 3 hours ago and waits in Approvals (version 1, tagged "Follow-up"); the Outreach row shows its state and a link
 *   Fenland Freight        sent by email: Bounced
 *
 * Phase D (the follow-up message): Harbour Cold Chain is the eligible one (no outcome, sent six days ago): "Write a follow-up" is on for a Researcher or
 * an Admin. A Reviewer-only viewer sees the role sentence instead of the button. A company whose domain contains "familiar" (not in this set) gets a follow-up that
 * fails V7; one whose domain contains "queue" answers with a waiting task (see mocks/followup.ts).
 *
 * Phase B: the bell shows one "Follow-up due" item (Harbour Cold Chain), worked out from these rows (see mocks/notifications.ts), so it goes away when
 * its outcome is set or its date is cleared or moved. Mark as sent has the reminder choice; Reviewer and Admin can change a date on the Outreach page and
 * in the approval view (not while Replied, Meeting booked or Bounced stands).
 *
 * Eight sent messages (seven first messages and one follow-up): 3 waiting for an outcome, 1 due, 2 replied (one of them a meeting), so Home shows 7 contacted
 * (the company with a follow-up counts once), 2 replied, 1 meeting, 28.6%.
 * Kept in its own file because it needs the draft helpers of mocks/drafts.ts, which in turn imports mocks/outreach.ts.
 */
import { addDays } from "@/lib/contracts/dashboard";
import type { CompanyDetail } from "@/lib/contracts/company";
import type { OutreachChannel, OutreachOutcome } from "@/lib/contracts/outreach";
import type { CampaignChannel } from "@/lib/contracts/campaign";
import { campaignRows, memberRows } from "./campaign-core";
import { runImport } from "./intake";
import { mockToday } from "./outreach";
import { ago, byDomain, makeDraft, MS, researched, seedM5, uuid } from "./drafts";
import { writeFollowUpDraft } from "./followup";
import type { MockDb, MockOutreach } from "./state";

const EXTRA_CSV = [
  "company_name,domain,country,source_of_record,collected_on,employees,contact_role,contact_email,notes",
  "Harbour Cold Chain,harbour-coldchain.example,GB,Own CRM export,2026-11-10,80,,,",
  "Pennine Haulage,pennine-haulage.example,GB,Own CRM export,2026-11-10,65,,,",
  "Greenfield Logistics,greenfield-logistics.example,IE,Own CRM export,2026-11-10,120,,,",
  "Atlas Distribution,atlas-distribution.example,GB,Own CRM export,2026-11-10,150,,,",
  "Riverside Couriers,riverside-couriers.example,GB,Own CRM export,2026-11-10,45,,,",
  "Castle Storage,castle-storage.example,GB,Own CRM export,2026-11-10,55,,,",
  "Fenland Freight,fenland-freight.example,GB,Own CRM export,2026-11-10,90,,,",
  "Orchard Haulage,orchard-haulage.example,GB,Own CRM export,2026-11-10,70,,,",
  // On the do-not-contact list (see `seedOutreach`): the import checks stop it, so adding it to a campaign is refused with a reason.
  "Redwood Tools,redwood.example,GB,Trade show list,2026-11-05,,,,",
].join("\n");

interface SentSample {
  domain: string;
  channel: OutreachChannel;
  /** Days before today the person sent it. */
  daysAgo: number;
  outcome: OutreachOutcome | null;
  /** Days from today: negative is a date that has passed. */
  followUpIn: number | null;
  /** Another team member marked it (the rest were marked by the signed-in person). */
  byOther?: boolean;
  hold?: boolean;
}

const SENT: SentSample[] = [
  { domain: "harbour-coldchain", channel: "email", daysAgo: 6, outcome: null, followUpIn: -1 },
  { domain: "pennine-haulage", channel: "linkedin", daysAgo: 13, outcome: null, followUpIn: null, byOther: true },
  { domain: "greenfield-logistics", channel: "email", daysAgo: 8, outcome: null, followUpIn: null, hold: true },
  { domain: "atlas-distribution", channel: "email", daysAgo: 12, outcome: "REPLIED", followUpIn: null },
  { domain: "riverside-couriers", channel: "email", daysAgo: 9, outcome: "MEETING", followUpIn: null, byOther: true },
  { domain: "castle-storage", channel: "linkedin", daysAgo: 20, outcome: "NO_REPLY", followUpIn: 10 },
  { domain: "fenland-freight", channel: "email", daysAgo: 15, outcome: "BOUNCED", followUpIn: null },
];

/**
 * Phase C: three campaigns over the same companies. Which campaign each sent message was marked under is copied into the message, as the server does.
 *
 *   Spring logistics push   ACTIVE, both channels: Northwind (draft ready), Kestrel (exported), Brightfield Packaging (approved), and four that were sent
 *                           (Harbour Cold Chain, Pennine Haulage, Atlas Distribution, Riverside Couriers): sent 4, replied 2, meeting 1, follow-up due 1
 *                           (Pennine's follow-up is a second message of the same company: it counts once)
 *   Cold storage outreach   ACTIVE, email: Dunmore Cold Storage (draft ready), Castle Storage (sent on LinkedIn: the channel is only a label), Greenfield
 *                           Logistics (sent, then put on hold)
 *   Autumn pilot            ARCHIVED, LinkedIn: Fenland Freight (sent, bounced), Lumen Wholesale, Marlow Dairy. Archiving freed them, so Fenland can join a new
 *                           campaign while its old message keeps naming Autumn pilot.
 *
 * Companies in no campaign: Falke Logistik (Germany), Guesswork Transport, Oakmere Foods, Orchard Haulage (exported, on hold) and the do-not-contact Redwood Tools.
 * On the Companies list, ticking Northwind and Redwood and adding them to Cold storage outreach shows both skipped reasons: "in another campaign" and "not a lead".
 */
const CAMPAIGNS: { id: string; name: string; channel: CampaignChannel; archived: boolean; createdDaysAgo: number; members: string[] }[] = [
  {
    id: "00000000-0000-4000-a000-000000000001",
    name: "Spring logistics push",
    channel: "both",
    archived: false,
    createdDaysAgo: 21,
    members: ["northwind", "kestrel", "brightfield-packaging", "harbour-coldchain", "pennine-haulage", "atlas-distribution", "riverside-couriers"],
  },
  { id: "00000000-0000-4000-a000-000000000002", name: "Cold storage outreach", channel: "email", archived: false, createdDaysAgo: 9, members: ["dunmore", "castle-storage", "greenfield-logistics"] },
  { id: "00000000-0000-4000-a000-000000000003", name: "Autumn pilot", channel: "linkedin", archived: true, createdDaysAgo: 60, members: ["fenland-freight", "lumen", "marlow"] },
];

function seedCampaigns(db: MockDb, rows: MockOutreach[]): void {
  const now = Date.now();
  const campaigns = campaignRows(db);
  const members = memberRows(db);
  for (const c of CAMPAIGNS) {
    campaigns.push({
      id: c.id,
      name: c.name,
      channel: c.channel,
      status: c.archived ? "ARCHIVED" : "ACTIVE",
      created_at: new Date(now - c.createdDaysAgo * MS.day).toISOString(),
      archived_at: c.archived ? new Date(now - 20 * MS.day).toISOString() : null,
    });
    c.members.forEach((part, i) => {
      const company = byDomain(db, part);
      members.push({ campaign_id: c.id, company_id: company.id, added_at: new Date(now - (c.createdDaysAgo - 1) * MS.day + i * MS.min).toISOString() });
      // A message sent while the company was in this campaign names it.
      for (const row of rows) if (row.company_id === company.id) row.campaign_id = c.id;
    });
  }
}

export function seedOutreach(db: MockDb): void {
  if (db.outreach && db.outreach.length > 0) return; // React strict mode can run the mock setup twice
  seedM5(db, "approvals");
  db.suppression = [{ id: "sup_1", type: "domain", value: "redwood.example", reason: "Asked not to be contacted", added_at: new Date(Date.now() - 30 * MS.day).toISOString() }];
  runImport(db, "outreach-samples.csv", EXTRA_CSV);
  const today = mockToday();
  const rows: MockOutreach[] = [];

  const exported = (company: CompanyDetail, n: number) => {
    researched(db, company, 20 + n);
    const draft = makeDraft(company, { id: uuid(20 + n), version: 1, state: "EXPORTED", created_at: ago(30 * MS.day), approved_at: ago(29 * MS.day) });
    db.drafts.push(draft);
    return draft;
  };

  SENT.forEach((s, i) => {
    const company = byDomain(db, s.domain);
    const draft = exported(company, i + 1);
    if (s.hold) {
      company.status = "ON_HOLD";
      company.hold_reason = "MANUAL";
    }
    const sentAt = new Date(Date.now() - s.daysAgo * MS.day).toISOString();
    rows.push({
      id: `00000000-0000-4000-9000-${String(i + 1).padStart(12, "0")}`,
      draft_id: draft.id,
      company_id: company.id,
      channel: s.channel,
      sent_on: addDays(today, -s.daysAgo),
      sent_by: s.byOther ? "u_2" : db.user.id,
      outcome: s.outcome,
      outcome_at: s.outcome ? new Date(Date.now() - Math.max(1, s.daysAgo - 2) * MS.day).toISOString() : null,
      follow_up_on: s.followUpIn === null ? null : addDays(today, s.followUpIn),
      created_at: sentAt,
    });
  });

  // Phase D: two follow-up drafts. Castle Storage (No reply) has one waiting in Approvals; Pennine Haulage's was approved, copied, sent and recorded as No reply.
  const firstRow = (part: string) => rows.find((r) => r.company_id === byDomain(db, part).id)!;
  const draftOf = (id: string) => db.drafts.find((d) => d.id === id)!;
  const castle = byDomain(db, "castle-storage");
  const waiting = writeFollowUpDraft(db, firstRow("castle-storage"), draftOf(firstRow("castle-storage").draft_id), castle, today);
  waiting.id = uuid(41);
  waiting.created_at = ago(3 * MS.hour);
  waiting.requested_by = "u_2";

  const pennine = byDomain(db, "pennine-haulage");
  const sentFollowUp = writeFollowUpDraft(db, firstRow("pennine-haulage"), draftOf(firstRow("pennine-haulage").draft_id), pennine, addDays(today, -7));
  sentFollowUp.id = uuid(42);
  sentFollowUp.state = "EXPORTED";
  sentFollowUp.created_at = ago(7 * MS.day);
  sentFollowUp.approved_at = ago(6 * MS.day + 2 * MS.hour);
  rows.push({
    id: "00000000-0000-4000-9000-000000000008",
    draft_id: sentFollowUp.id,
    company_id: pennine.id,
    channel: "linkedin",
    sent_on: addDays(today, -6),
    sent_by: db.user.id,
    outcome: "NO_REPLY",
    outcome_at: ago(2 * MS.day),
    follow_up_on: null,
    created_at: ago(6 * MS.day),
  });

  // Exported and on hold: the Mark as sent box has nothing to offer but the reason.
  const orchard = byDomain(db, "orchard-haulage");
  exported(orchard, SENT.length + 1);
  orchard.status = "ON_HOLD";
  orchard.hold_reason = "MANUAL";

  db.outreach = rows;
  seedCampaigns(db, rows);
}
