/**
 * Mock outreach routes (CR-015 phase A), following lib/contracts/outreach.ts and project-docs/cr015-kickoff.md:
 *   POST /api/drafts/:id/sent            PUT /api/outreach/:id/outcome        PUT /api/outreach/:id/follow-up
 *   GET  /api/outreach?filter=&campaign_id=   GET /api/companies/:id/outreach
 * and the pieces the other mocks carry: `DraftView.outreach` (see `draftOutreach`, used by mocks/drafts.ts) and `DashboardSummary.outreach` (see
 * `outreachNumbers`, used by mocks/dashboard.ts).
 *
 * The real rules live in lib/server (WS-BE). This mock only imitates their SHAPE so every screen can be seen without the server: only an exported draft
 * can be marked, a second mark is a 409, a hold, a suppression or a client record stops a new mark (but never an outcome), a reply, a meeting or a bounce
 * clears the follow-up date, and Reviewer or Admin may change things while everyone reads. The mock never sends anything and never talks to LinkedIn.
 *
 * Sample set: `?mock-seed=outreach` (see mocks/outreach-seed.ts). Add `&mock-roles=researcher` for the read-only view.
 */
import { delay, http, HttpResponse } from "msw";
import { addDays } from "@/lib/contracts/dashboard";
import type { CompanyDetail } from "@/lib/contracts/company";
import type { ApiErrorCode } from "@/lib/contracts/org";
import {
  MarkSentInput,
  OutreachQuery,
  OUTREACH_ALREADY_SENT_MESSAGE,
  OUTREACH_CLEARING_OUTCOMES,
  OUTREACH_FILTERS,
  OUTREACH_FOLLOW_UP_AFTER_OUTCOME_MESSAGE,
  OUTREACH_FOLLOW_UP_DATE_MESSAGE,
  OUTREACH_FOLLOW_UP_MAX_DAYS,
  OUTREACH_LIST_MAX,
  OUTREACH_NOT_EXPORTED_MESSAGE,
  OUTREACH_SENT_DATE_MESSAGE,
  OUTREACH_SENT_ON_MAX_PAST_DAYS,
  SetFollowUpInput,
  SetOutcomeInput,
  type DraftOutreach,
  type OutreachCompanyNote,
  type OutreachFilter,
  type OutreachList,
  type OutreachMessageView,
  type OutreachNumbers,
} from "@/lib/contracts/outreach";
import { localToday, viewerTimeZone } from "../date-range";
import { activeCampaignOf, campaignRef, campaignRows } from "./campaign-core";
import { followUpDraftState, parentRowOf, sequenceOfDraft } from "./followup";
import { saveMockDb, type MockDb, type MockDraft, type MockOutreach } from "./state";

function fail(status: number, code: ApiErrorCode, message: string, fields?: Record<string, string>) {
  return HttpResponse.json({ error: { code, message, ...(fields ? { fields } : {}) } }, { status });
}

/** The mock's "today": the viewer's own calendar day (the real server uses the organization's date). */
export const mockToday = (now: Date = new Date()): string => localToday(viewerTimeZone(), now);

/** The sent messages of the mock organization (stored state written before CR-015 has none). */
export const outreachRows = (db: MockDb): MockOutreach[] => (db.outreach ??= []);

const isReviewer = (db: MockDb) => db.roles.includes("admin") || db.roles.includes("reviewer");

// ---------------------------------------------------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------------------------------------------------

/** Suppressed, an existing client or on hold: the three company states that stop a new mark and show a note beside an old one (decision 3). */
export function companyNote(c: Pick<CompanyDetail, "status">): OutreachCompanyNote | null {
  return c.status === "SUPPRESSED" || c.status === "BLOCKED_EXISTING_CLIENT" || c.status === "ON_HOLD" ? c.status : null;
}

const BLOCKED_REASON: Record<OutreachCompanyNote, string> = {
  ON_HOLD: "This company is on hold. Release the hold on the company page before you mark this draft as sent.",
  SUPPRESSED: "This company is on your do-not-contact list, so this draft can't be marked as sent.",
  BLOCKED_EXISTING_CLIENT: "This company is an existing client, so this draft can't be marked as sent.",
};

/** The follow-up date has arrived (today or earlier) and there is no outcome yet. */
export const isDue = (row: Pick<MockOutreach, "follow_up_on" | "outcome">, today: string): boolean => row.follow_up_on !== null && row.follow_up_on <= today && row.outcome === null;

/** The campaign a sent message names: the one copied at Mark as sent, in whatever state it is now, or null. */
function messageCampaign(db: MockDb, row: MockOutreach) {
  const c = row.campaign_id ? campaignRows(db).find((x) => x.id === row.campaign_id) : undefined;
  return c ? campaignRef(c) : null;
}

export function outreachView(db: MockDb, row: MockOutreach, today: string = mockToday()): OutreachMessageView {
  const c = db.companies.find((x) => x.id === row.company_id);
  const draft = db.drafts.find((d) => d.id === row.draft_id);
  const sequence = draft ? sequenceOfDraft(draft) : 1;
  return {
    id: row.id,
    draft_id: row.draft_id,
    company_id: row.company_id,
    company_name: c?.name ?? "Unknown company",
    domain: c?.domain ?? "unknown.example",
    country: c?.country ?? "GB",
    channel: row.channel,
    sent_on: row.sent_on,
    sent_by_you: row.sent_by === db.user.id,
    outcome: row.outcome,
    outcome_at: row.outcome_at,
    // CR-018 F3/F4: who set the outcome. A row written before CR-018 has none: a person set it (when there is an outcome).
    outcome_source: row.outcome === null ? null : (row.outcome_source ?? "person"),
    follow_up_on: row.follow_up_on,
    follow_up_due: isDue(row, today),
    company_note: c ? companyNote(c) : null,
    // Phase C: the campaign the company was in when it was marked as sent (copied then, so a later move never rewrites it).
    campaign: messageCampaign(db, row),
    // Phase D: which message this is, and for a FIRST message where its follow-up draft stands (a follow-up has none: there is one per first message).
    sequence,
    ...(sequence === 1 ? { follow_up_draft: followUpDraftState(db, row, c) } : {}),
    can_update: isReviewer(db),
    created_at: row.created_at,
  };
}

/** `DraftView.outreach` for a draft: present for every draft, so the approval view always knows what to show. */
export function draftOutreach(db: MockDb, d: Pick<MockDraft, "id" | "state">, c: Pick<CompanyDetail, "status">, today: string = mockToday()): DraftOutreach {
  const row = outreachRows(db).find((r) => r.draft_id === d.id) ?? null;
  const note = companyNote(c);
  const exported = d.state === "EXPORTED" && row === null;
  const blocked = exported && note ? BLOCKED_REASON[note] : null;
  return { can_mark_sent: exported && !blocked && isReviewer(db), blocked_reason: blocked, sent: row ? outreachView(db, row, today) : null };
}

/** The Home numbers, counted from the mock's own rows (never from an event log). */
export function outreachNumbers(db: MockDb, today: string = mockToday()): OutreachNumbers {
  const rows = outreachRows(db);
  const companiesWith = (pick: (r: MockOutreach) => boolean) => new Set(rows.filter(pick).map((r) => r.company_id)).size;
  return {
    leads_total: db.companies.filter((c) => c.status !== "SUPPRESSED" && c.status !== "BLOCKED_EXISTING_CLIENT" && c.status !== "DUPLICATE").length,
    contacted: companiesWith(() => true),
    replied: companiesWith((r) => r.outcome === "REPLIED" || r.outcome === "MEETING"),
    meetings: companiesWith((r) => r.outcome === "MEETING"),
    follow_ups_due: rows.filter((r) => isDue(r, today)).length,
  };
}

const newestFirst = (a: MockOutreach, b: MockOutreach) => (a.sent_on === b.sent_on ? b.created_at.localeCompare(a.created_at) : b.sent_on.localeCompare(a.sent_on));

/**
 * The list answer: the filtered messages newest sent date first, and the whole organization's counts whatever the filter. `campaignId` (phase C) keeps only
 * the messages that were marked as sent while the company was in that campaign; the counts stay whole-organization.
 */
export function outreachList(db: MockDb, filter: OutreachFilter, today: string = mockToday(), campaignId?: string): OutreachList {
  const rows = [...outreachRows(db)].sort(newestFirst);
  const keep = (r: MockOutreach) => (filter === "no_outcome" ? r.outcome === null : filter === "due" ? isDue(r, today) : true) && (!campaignId || r.campaign_id === campaignId);
  return {
    items: rows.filter(keep).slice(0, OUTREACH_LIST_MAX).map((r) => outreachView(db, r, today)),
    counts: { all: rows.length, no_outcome: rows.filter((r) => r.outcome === null).length, due: rows.filter((r) => isDue(r, today)).length },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------------------------------------------------

export function outreachHandlers(db: MockDb) {
  const guard = (reviewerOnly: boolean, what: string) => {
    if (!db.signedIn) return fail(401, "UNAUTHENTICATED", "Your session has ended. Please sign in again.");
    if (!db.hasOrg) return fail(404, "ORG_NOT_FOUND", "You do not have an organization yet.");
    if (reviewerOnly && !isReviewer(db)) return fail(403, "FORBIDDEN", `Only a reviewer or admin can ${what}.`);
    return null;
  };
  const notFound = () => fail(404, "NOT_FOUND", "We could not find that.");
  const pause = () => (process.env.NODE_ENV !== "test" ? delay(350) : undefined);
  const invalid = (field: string, message: string) => fail(400, "VALIDATION_FAILED", message, { [field]: message });
  const fieldsOf = (issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }>) => {
    const out: Record<string, string> = {};
    for (const i of issues) out[String(i.path[0] ?? "form")] ??= i.message;
    return out;
  };

  return [
    http.post("*/api/drafts/:id/sent", async ({ params, request }) => {
      const denied = guard(true, "mark a draft as sent");
      if (denied) return denied;
      const draft = db.drafts.find((d) => d.id === params.id);
      const c = draft ? db.companies.find((x) => x.id === draft.company_id) : undefined;
      if (!draft || !c) return notFound();
      const parsed = MarkSentInput.safeParse(await request.json().catch(() => ({})));
      if (!parsed.success) return fail(400, "VALIDATION_FAILED", "Check the highlighted fields.", fieldsOf(parsed.error.issues));
      if (draft.state !== "EXPORTED") return fail(409, "CONFLICT", OUTREACH_NOT_EXPORTED_MESSAGE);
      if (outreachRows(db).some((r) => r.draft_id === draft.id)) return fail(409, "CONFLICT", OUTREACH_ALREADY_SENT_MESSAGE);
      const note = companyNote(c);
      if (note) return fail(409, "CONFLICT", BLOCKED_REASON[note]);
      const today = mockToday();
      const sentOn = parsed.data.sent_on ?? today;
      if (sentOn > today || sentOn < addDays(today, -OUTREACH_SENT_ON_MAX_PAST_DAYS)) return invalid("sent_on", OUTREACH_SENT_DATE_MESSAGE);
      const followUp = parsed.data.follow_up_on ?? null;
      if (followUp !== null && (followUp < today || followUp > addDays(today, OUTREACH_FOLLOW_UP_MAX_DAYS))) return invalid("follow_up_on", OUTREACH_FOLLOW_UP_DATE_MESSAGE);
      await pause();
      const row: MockOutreach = {
        id: globalThis.crypto.randomUUID(),
        draft_id: draft.id,
        company_id: c.id,
        channel: parsed.data.channel,
        sent_on: sentOn,
        sent_by: db.user.id,
        outcome: null,
        outcome_at: null,
        follow_up_on: followUp,
        // Phase C: the company's ACTIVE campaign now is copied into the message, so later moves and archiving never rewrite it.
        campaign_id: activeCampaignOf(db, c.id)?.id ?? null,
        created_at: new Date().toISOString(),
      };
      outreachRows(db).push(row);
      // Phase D: marking a follow-up as sent means the reminder of the first message was acted on, so its follow-up date is cleared.
      const parent = parentRowOf(db, draft);
      if (parent) parent.follow_up_on = null;
      saveMockDb();
      return HttpResponse.json(outreachView(db, row, today), { status: 201 });
    }),

    http.put("*/api/outreach/:id/outcome", async ({ params, request }) => {
      const denied = guard(true, "record an outcome");
      if (denied) return denied;
      const row = outreachRows(db).find((r) => r.id === params.id);
      if (!row) return notFound();
      const parsed = SetOutcomeInput.safeParse(await request.json().catch(() => ({})));
      if (!parsed.success) return fail(400, "VALIDATION_FAILED", "Choose one of the listed outcomes.", fieldsOf(parsed.error.issues));
      await pause();
      row.outcome = parsed.data.outcome;
      row.outcome_at = parsed.data.outcome === null ? null : new Date().toISOString();
      row.outcome_source = parsed.data.outcome === null ? null : "person"; // a person recorded it here, whatever the system had written before
      // A reply, a meeting or a bounce ends the reminders (decision 5).
      if (parsed.data.outcome !== null && OUTREACH_CLEARING_OUTCOMES.includes(parsed.data.outcome)) row.follow_up_on = null;
      saveMockDb();
      return HttpResponse.json(outreachView(db, row));
    }),

    http.put("*/api/outreach/:id/follow-up", async ({ params, request }) => {
      const denied = guard(true, "change a follow-up date");
      if (denied) return denied;
      const row = outreachRows(db).find((r) => r.id === params.id);
      if (!row) return notFound();
      const parsed = SetFollowUpInput.safeParse(await request.json().catch(() => ({})));
      if (!parsed.success) return fail(400, "VALIDATION_FAILED", "Check the highlighted fields.", fieldsOf(parsed.error.issues));
      const today = mockToday();
      const date = parsed.data.follow_up_on;
      if (date !== null && row.outcome !== null && OUTREACH_CLEARING_OUTCOMES.includes(row.outcome)) return fail(409, "CONFLICT", OUTREACH_FOLLOW_UP_AFTER_OUTCOME_MESSAGE);
      if (date !== null && (date < today || date > addDays(today, OUTREACH_FOLLOW_UP_MAX_DAYS))) return invalid("follow_up_on", OUTREACH_FOLLOW_UP_DATE_MESSAGE);
      await pause();
      row.follow_up_on = date;
      saveMockDb();
      return HttpResponse.json(outreachView(db, row, today));
    }),

    http.get("*/api/outreach", ({ request }) => {
      const denied = guard(false, "see outreach");
      if (denied) return denied;
      const params = new URL(request.url).searchParams;
      const raw = params.get("filter") ?? "all";
      if (!(OUTREACH_FILTERS as readonly string[]).includes(raw)) return invalid("filter", "Choose All, Waiting for outcome or Due.");
      const campaignId = params.get("campaign_id");
      if (campaignId !== null) {
        const parsed = OutreachQuery.shape.campaign_id.safeParse(campaignId);
        if (!parsed.success) return invalid("campaign_id", "Not a campaign id");
        // An unknown campaign answers 404, the same as for the campaign routes.
        if (!campaignRows(db).some((c) => c.id === campaignId)) return notFound();
      }
      return HttpResponse.json(outreachList(db, raw as OutreachFilter, mockToday(), campaignId ?? undefined));
    }),

    http.get("*/api/companies/:id/outreach", ({ params }) => {
      const denied = guard(false, "see outreach");
      if (denied) return denied;
      const c = db.companies.find((x) => x.id === params.id);
      if (!c) return notFound();
      const today = mockToday();
      const campaign = activeCampaignOf(db, c.id);
      return HttpResponse.json({
        company_id: c.id,
        messages: outreachRows(db).filter((r) => r.company_id === c.id).sort(newestFirst).map((r) => outreachView(db, r, today)),
        // Phase C: the ACTIVE campaign the company is in now.
        campaign: campaign ? campaignRef(campaign) : null,
      });
    }),
  ];
}
