/**
 * Mock campaign routes (CR-015 phase C), following lib/contracts/campaign.ts and project-docs/cr015-kickoff.md (decisions 8 and 9, "Phase C design"):
 *   GET  /api/campaigns?status=                        POST   /api/campaigns
 *   GET  /api/campaigns/:id                            PATCH  /api/campaigns/:id
 *   POST /api/campaigns/:id/companies                  DELETE /api/campaigns/:id/companies/:companyId
 * and, in mocks/outreach.ts, `GET /api/outreach?campaign_id=` and the `campaign` of a sent message and of a company's outreach.
 *
 * The real rules live in lib/server (WS-BE). This mock imitates them so every screen can be seen without the server: a name is 1 to 80 characters and unique
 * without regard to case (also against archived campaigns); a company is in at most ONE active campaign and a second one is reported in `skipped`, never moved;
 * archiving is final, keeps the members and the numbers, takes no new company and frees the companies; a suppressed, existing-client or duplicate company is not a
 * lead (`skipped`), a company on hold can join; any company id that is not in the organization makes the whole add call 404 and writes nothing; Reviewer and Admin
 * write, everyone reads. The funnel is counted from the mock's own companies, drafts and sent messages by the contract's definitions. Adding a company never
 * starts research and never writes a draft.
 *
 * One difference from the contract, on purpose: the mock's company ids are not UUIDs (they come from the mock import), so the add call checks "a text, each
 * only once, 1 to 200" instead of `z.uuid`. Everything else in the input is the contract's own.
 *
 * Sample set: `?mock-seed=outreach` (see mocks/outreach-seed.ts).
 */
import { delay, http, HttpResponse } from "msw";
import { z } from "zod";
import {
  CAMPAIGN_ADD_MAX,
  CAMPAIGN_ARCHIVED_CHANNEL_MESSAGE,
  CAMPAIGN_ARCHIVED_MESSAGE,
  CAMPAIGN_ARCHIVED_REMOVE_MESSAGE,
  CAMPAIGN_LIST_MAX,
  CAMPAIGN_COMPANIES_MAX,
  CAMPAIGN_NAME_TAKEN_MESSAGE,
  CAMPAIGN_NOT_A_MEMBER_MESSAGE,
  CAMPAIGN_STATUS_FILTERS,
  CampaignCreateInput,
  CampaignUpdateInput,
  type CampaignAddResult,
  type CampaignCompanyRow,
  type CampaignDetail,
  type CampaignFunnel,
  type CampaignList,
  type CampaignView,
} from "@/lib/contracts/campaign";
import type { ApiErrorCode } from "@/lib/contracts/org";
import { FINAL_BLOCKING_STATUSES, type DraftState } from "@/lib/contracts/status";
import { activeCampaignOf, campaignRef, campaignRows, memberRows } from "./campaign-core";
import { rowSequence, sequenceOfDraft } from "./followup";
import { isDue, mockToday, outreachRows } from "./outreach";
import { saveMockDb, type MockCampaign, type MockDb, type MockDraft } from "./state";

function fail(status: number, code: ApiErrorCode, message: string, fields?: Record<string, string>) {
  return HttpResponse.json({ error: { code, message, ...(fields ? { fields } : {}) } }, { status });
}

const isReviewer = (db: MockDb) => db.roles.includes("admin") || db.roles.includes("reviewer");

// ---------------------------------------------------------------------------------------------------------------------
// The funnel and the views
// ---------------------------------------------------------------------------------------------------------------------

/** Draft states that count as "a draft is ready", "approved" (decision 9; the contract's own lists). */
const READY_STATES: readonly DraftState[] = ["DRAFT_READY", "EDITED", "APPROVED", "EXPORTED"];
const APPROVED_STATES: readonly DraftState[] = ["APPROVED", "EXPORTED"];

/**
 * The newest FIRST-MESSAGE draft of a company (the highest version of sequence 1), or null. A follow-up (sequence 2) never changes "draft ready" or "approved" and
 * never shows as the member's draft state (CR-015 phase D, kickoff D3).
 */
function newestDraft(db: MockDb, companyId: string): MockDraft | null {
  let best: MockDraft | null = null;
  for (const d of db.drafts) {
    if (d.company_id !== companyId || sequenceOfDraft(d) !== 1) continue;
    if (!best || d.version > best.version || (d.version === best.version && d.created_at > best.created_at)) best = d;
  }
  return best;
}

/** The funnel of one campaign, counted from the mock's business rows (never from an event log). Definitions: lib/contracts/campaign.ts. */
export function campaignFunnel(db: MockDb, campaignId: string, today: string = mockToday()): CampaignFunnel {
  const members = memberRows(db).filter((m) => m.campaign_id === campaignId).map((m) => m.company_id);
  const sentRows = outreachRows(db).filter((r) => r.campaign_id === campaignId);
  const anySent = new Set(outreachRows(db).map((r) => r.company_id));
  let researched = 0;
  let draftReady = 0;
  let approved = 0;
  for (const id of members) {
    const company = db.companies.find((c) => c.id === id);
    const drafts = db.drafts.filter((d) => d.company_id === id && sequenceOfDraft(d) === 1);
    const sent = anySent.has(id);
    if (sent || drafts.length > 0 || company?.status === "RESEARCHED") researched += 1;
    if (sent || drafts.some((d) => READY_STATES.includes(d.state))) draftReady += 1;
    if (sent || drafts.some((d) => APPROVED_STATES.includes(d.state))) approved += 1;
  }
  const companiesWhere = (pick: (r: (typeof sentRows)[number]) => boolean) => new Set(sentRows.filter(pick).map((r) => r.company_id)).size;
  return {
    companies: members.length,
    researched,
    draft_ready: draftReady,
    approved,
    sent: companiesWhere(() => true),
    replied: companiesWhere((r) => r.outcome === "REPLIED" || r.outcome === "MEETING"),
    meetings: companiesWhere((r) => r.outcome === "MEETING"),
    follow_ups_due: sentRows.filter((r) => isDue(r, today)).length,
  };
}

export function campaignView(db: MockDb, c: MockCampaign, today: string = mockToday()): CampaignView {
  return {
    id: c.id,
    name: c.name,
    channel: c.channel,
    status: c.status,
    created_at: c.created_at,
    archived_at: c.archived_at,
    funnel: campaignFunnel(db, c.id, today),
    // Reviewer or Admin, and the campaign is not archived.
    can_manage: isReviewer(db) && c.status === "ACTIVE",
  };
}

const newestCreatedFirst = (a: MockCampaign, b: MockCampaign) => b.created_at.localeCompare(a.created_at);

/** The list answer: the filtered campaigns newest first, and the whole organization's counts whatever the filter. */
export function campaignList(db: MockDb, status: "active" | "archived" | "all", today: string = mockToday()): CampaignList {
  const all = [...campaignRows(db)].sort(newestCreatedFirst);
  const keep = (c: MockCampaign) => (status === "all" ? true : status === "active" ? c.status === "ACTIVE" : c.status === "ARCHIVED");
  return {
    campaigns: all.filter(keep).slice(0, CAMPAIGN_LIST_MAX).map((c) => campaignView(db, c, today)),
    counts: { active: all.filter((c) => c.status === "ACTIVE").length, archived: all.filter((c) => c.status === "ARCHIVED").length },
    can_create: isReviewer(db),
  };
}

export function campaignDetail(db: MockDb, c: MockCampaign, today: string = mockToday()): CampaignDetail {
  const members = memberRows(db)
    .filter((m) => m.campaign_id === c.id)
    .sort((a, b) => b.added_at.localeCompare(a.added_at));
  const rows: CampaignCompanyRow[] = members.flatMap((m) => {
    const company = db.companies.find((x) => x.id === m.company_id);
    if (!company) return [];
    // Phase D: a company can have two messages in the campaign (the first and its follow-up). It is one row: "sent" counts once, and a reply or a meeting on
    // EITHER message makes the company replied (a meeting wins over a reply); otherwise the first message's outcome stands.
    const messages = outreachRows(db).filter((r) => r.company_id === company.id && r.campaign_id === c.id);
    const message = messages.find((r) => r.outcome === "MEETING") ?? messages.find((r) => r.outcome === "REPLIED") ?? messages.find((r) => rowSequence(db, r) === 1) ?? messages[0];
    return [
      {
        company_id: company.id,
        name: company.name,
        domain: company.domain,
        country: company.country,
        status: company.status,
        draft_state: newestDraft(db, company.id)?.state ?? null,
        outcome: message?.outcome ?? null,
        sent: message !== undefined,
        added_at: m.added_at,
      },
    ];
  });
  return { campaign: campaignView(db, c, today), companies: rows.slice(0, CAMPAIGN_COMPANIES_MAX), truncated: rows.length > CAMPAIGN_COMPANIES_MAX };
}

// ---------------------------------------------------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------------------------------------------------

/** The add call's input as the contract states it, except the ids are any text (the mock's company ids are not UUIDs; see the file header). */
const MockAddInput = z
  .object({
    company_ids: z
      .array(z.string().min(1, "Not a company id"))
      .min(1, "Choose at least one company")
      .max(CAMPAIGN_ADD_MAX, `Add at most ${CAMPAIGN_ADD_MAX} companies at a time`),
  })
  .strict()
  .refine((v) => new Set(v.company_ids).size === v.company_ids.length, { message: "Each company only once", path: ["company_ids"] });

const nameTaken = (db: MockDb, name: string, exceptId?: string) => campaignRows(db).some((c) => c.id !== exceptId && c.name.toLowerCase() === name.toLowerCase());

export function campaignsHandlers(db: MockDb) {
  const guard = (reviewerOnly: boolean, what: string) => {
    if (!db.signedIn) return fail(401, "UNAUTHENTICATED", "Your session has ended. Please sign in again.");
    if (!db.hasOrg) return fail(404, "ORG_NOT_FOUND", "You do not have an organization yet.");
    if (reviewerOnly && !isReviewer(db)) return fail(403, "FORBIDDEN", `Only a reviewer or admin can ${what}.`);
    return null;
  };
  const notFound = () => fail(404, "NOT_FOUND", "We could not find that.");
  const pause = () => (process.env.NODE_ENV !== "test" ? delay(350) : undefined);
  const fieldsOf = (issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }>) => {
    const out: Record<string, string> = {};
    for (const i of issues) out[String(i.path[0] ?? "form")] ??= i.message;
    return out;
  };
  const invalid = (issues: Parameters<typeof fieldsOf>[0]) => fail(400, "VALIDATION_FAILED", "Check the highlighted fields.", fieldsOf(issues));
  const find = (id: unknown) => campaignRows(db).find((c) => c.id === id);

  return [
    http.get("*/api/campaigns", ({ request }) => {
      const denied = guard(false, "see campaigns");
      if (denied) return denied;
      const raw = new URL(request.url).searchParams.get("status") ?? "active";
      if (!(CAMPAIGN_STATUS_FILTERS as readonly string[]).includes(raw)) return fail(400, "VALIDATION_FAILED", "Choose Active, Archived or All.", { status: "Choose Active, Archived or All." });
      return HttpResponse.json(campaignList(db, raw as "active" | "archived" | "all"));
    }),

    http.post("*/api/campaigns", async ({ request }) => {
      const denied = guard(true, "create a campaign");
      if (denied) return denied;
      const parsed = CampaignCreateInput.safeParse(await request.json().catch(() => ({})));
      if (!parsed.success) return invalid(parsed.error.issues);
      if (nameTaken(db, parsed.data.name)) return fail(409, "CONFLICT", CAMPAIGN_NAME_TAKEN_MESSAGE, { name: CAMPAIGN_NAME_TAKEN_MESSAGE });
      await pause();
      const row: MockCampaign = { id: globalThis.crypto.randomUUID(), name: parsed.data.name, channel: parsed.data.channel, status: "ACTIVE", created_at: new Date().toISOString(), archived_at: null };
      campaignRows(db).push(row);
      saveMockDb();
      return HttpResponse.json(campaignView(db, row), { status: 201 });
    }),

    http.get("*/api/campaigns/:id", ({ params }) => {
      const denied = guard(false, "see campaigns");
      if (denied) return denied;
      const c = find(params.id);
      return c ? HttpResponse.json(campaignDetail(db, c)) : notFound();
    }),

    http.patch("*/api/campaigns/:id", async ({ params, request }) => {
      const denied = guard(true, "change a campaign");
      if (denied) return denied;
      const c = find(params.id);
      if (!c) return notFound();
      const parsed = CampaignUpdateInput.safeParse(await request.json().catch(() => ({})));
      if (!parsed.success) return invalid(parsed.error.issues);
      const { name, channel, status } = parsed.data;
      if (name !== undefined && nameTaken(db, name, c.id)) return fail(409, "CONFLICT", CAMPAIGN_NAME_TAKEN_MESSAGE, { name: CAMPAIGN_NAME_TAKEN_MESSAGE });
      if (channel !== undefined && channel !== c.channel && c.status === "ARCHIVED") return fail(409, "CONFLICT", CAMPAIGN_ARCHIVED_CHANNEL_MESSAGE);
      await pause();
      if (name !== undefined) c.name = name;
      if (channel !== undefined && c.status === "ACTIVE") c.channel = channel;
      // Archiving is final: the campaign keeps its name, members and numbers and frees its companies (see `activeCampaignOf`).
      if (status === "ARCHIVED" && c.status === "ACTIVE") {
        c.status = "ARCHIVED";
        c.archived_at = new Date().toISOString();
      }
      saveMockDb();
      return HttpResponse.json(campaignView(db, c));
    }),

    http.post("*/api/campaigns/:id/companies", async ({ params, request }) => {
      const denied = guard(true, "add companies to a campaign");
      if (denied) return denied;
      const c = find(params.id);
      if (!c) return notFound();
      const parsed = MockAddInput.safeParse(await request.json().catch(() => ({})));
      if (!parsed.success) return invalid(parsed.error.issues);
      if (c.status === "ARCHIVED") return fail(409, "CONFLICT", CAMPAIGN_ARCHIVED_MESSAGE);
      const ids = parsed.data.company_ids;
      // Any id that is not a company of this organization makes the whole call 404 and writes nothing.
      if (ids.some((id) => !db.companies.some((x) => x.id === id))) return notFound();
      await pause();
      let added = 0;
      let already = 0;
      const skipped: CampaignAddResult["skipped"] = [];
      for (const id of ids) {
        const company = db.companies.find((x) => x.id === id)!;
        if (memberRows(db).some((m) => m.campaign_id === c.id && m.company_id === id)) {
          already += 1;
        } else if (FINAL_BLOCKING_STATUSES.includes(company.status)) {
          skipped.push({ company_id: id, reason: "not_a_lead", campaign: null });
        } else {
          const other = activeCampaignOf(db, id);
          if (other) {
            skipped.push({ company_id: id, reason: "in_other_campaign", campaign: campaignRef(other) });
          } else {
            memberRows(db).push({ campaign_id: c.id, company_id: id, added_at: new Date().toISOString() });
            added += 1;
          }
        }
      }
      saveMockDb();
      const out: CampaignAddResult = { added, already_in_campaign: already, skipped, campaign: campaignView(db, c) };
      return HttpResponse.json(out);
    }),

    http.delete("*/api/campaigns/:id/companies/:companyId", async ({ params }) => {
      const denied = guard(true, "remove a company from a campaign");
      if (denied) return denied;
      const c = find(params.id);
      if (!c) return notFound();
      if (!db.companies.some((x) => x.id === params.companyId)) return notFound();
      if (c.status === "ARCHIVED") return fail(409, "CONFLICT", CAMPAIGN_ARCHIVED_REMOVE_MESSAGE);
      const at = memberRows(db).findIndex((m) => m.campaign_id === c.id && m.company_id === params.companyId);
      if (at < 0) return fail(409, "CONFLICT", CAMPAIGN_NOT_A_MEMBER_MESSAGE);
      await pause();
      memberRows(db).splice(at, 1);
      saveMockDb();
      return HttpResponse.json(campaignView(db, c));
    }),
  ];
}
