/**
 * In-memory mock backend state for UI development before WS-BE merges (NEXT_PUBLIC_UI_MOCK=1) and for tests.
 * Never active in normal builds: the mock provider only loads when the flag is set.
 */
import type { Member } from "@/lib/contracts/org";
import type { IcpVersion } from "@/lib/contracts/icp";
import type { Role } from "@/lib/contracts/status";
import type { CompanyDetail, ImportDetail, ListEntry } from "@/lib/contracts/company";
import type { RunDetail } from "@/lib/contracts/run";
import type { Offer } from "@/lib/contracts/offers";
import type { Candidate, DiscoveryRun } from "@/lib/contracts/discovery";
import type { DraftSegmentView, DraftValidation, DraftWarning } from "@/lib/contracts/draft";
import type { DraftSequence, DraftState } from "@/lib/contracts/status";
import type { CampaignChannel } from "@/lib/contracts/campaign";
import type { ContactView, DeviceView, LinkedinSettingsInput, PauseReason, TaskView } from "@/lib/contracts/linkedin";
import type { ApprovedVia, AutopilotDayNumbers, AutopilotHeldItem, AutopilotMinBand, AutopilotPauseReason } from "@/lib/contracts/autopilot";
import type { CampaignStatus, OutreachChannel, OutreachMessageView, OutreachOutcome } from "@/lib/contracts/outreach";
import type { ReplyView } from "@/lib/contracts/replies";
import { Role as RoleSchema } from "@/lib/contracts/status";

export interface MockDb {
  signedIn: boolean;
  hasOrg: boolean;
  orgName: string;
  user: { id: string; email: string };
  roles: Role[];
  members: Member[];
  icpVersions: IcpVersion[];
  /** Milestone 2 sample data (imports, companies, lists). */
  companies: CompanyDetail[];
  imports: ImportDetail[];
  suppression: ListEntry[];
  clients: ListEntry[];
  /** Milestone 3 research runs (the mock keeps a poll counter per run so a run advances over a few polls). */
  runs: MockRun[];
  /** Milestone 4: the finding a reviewer chose for a company's conflict (company id to finding id). */
  resolutions: Record<string, string>;
  /** M4d: saved offers (each carries its ICP version), the selected offer id per ICP version, and a counter that varies regenerated text. */
  offers: Offer[];
  offerSelections: Record<number, string[]>;
  offerRuns: number;
  /** M4b: the latest discovery run with its shortlist, when each run was started (for the daily cap) and a poll counter that moves a search along. */
  discovery: MockDiscovery;
  /** CR-012 Home: which activity the mock shows (set by `?mock-seed=activity*`; busy once there are companies, otherwise empty) and when the AI box was asked (the daily limit). */
  activityProfile?: "busy" | "sparse" | "spike" | "empty";
  insightAsks?: string[];
  /** M5: the drafts of every company (every version is a row), and the draft tasks that are waiting for "the AI step" (see mocks/drafts.ts). */
  drafts: MockDraft[];
  draftTasks: MockDraftTask[];
  /** CR-015: the sent messages, one per exported draft that a person marked as sent (see mocks/outreach.ts). Optional: stored state written before CR-015 has none. */
  outreach?: MockOutreach[];
  /** CR-015 phase C: the campaigns and which companies are in them (see mocks/campaigns.ts). Optional: stored state written before phase C has none. */
  campaigns?: MockCampaign[];
  campaignMembers?: MockCampaignMember[];
  /** CR-016 phase E2: the LinkedIn companion's settings, computers, contacts and queue (see mocks/linkedin.ts). Optional: stored state written before phase E2 has none (the feature is off). */
  linkedin?: MockLinkedin;
  /** CR-018 phase F1: the Autopilot settings, today's numbers and the held drafts (see mocks/autopilot.ts). Optional: stored state written before phase F1 has none (Autopilot is off). */
  autopilot?: MockAutopilot;
  /** CR-018 phases F3 and F4: the replies the companion read (the contract's ReplyView as stored; see mocks/replies.ts). Optional: stored state written before F3 has none. */
  replies?: ReplyView[];
}

/** Autopilot in the mock backend: the stored part of the contract's settings view, the numbers of today and of earlier days, the companies waiting for a contact and the held drafts. The mock never runs the loop. */
export interface MockAutopilot {
  settings: {
    enabled: boolean;
    min_band: AutopilotMinBand;
    discovery_runs_per_day: number;
    companies_per_day: number;
    follow_up_after_days: number;
    /** CR-018 F2 to F4: the three switches and the booking link. Optional: stored state written before F2 has none (all off, no link). */
    find_contacts?: boolean;
    read_replies?: boolean;
    answer_replies?: boolean;
    booking_link?: string | null;
  };
  paused: boolean;
  pause_reason: AutopilotPauseReason | null;
  paused_at: string | null;
  updated_at: string | null;
  /** What Autopilot did today, and on earlier days by `YYYY-MM-DD` (for the summary route; a day that is not here is all zeros). */
  today: AutopilotDayNumbers;
  days: Record<string, AutopilotDayNumbers>;
  waiting_for_contact: number;
  last_tick_at: string | null;
  /** The drafts the automatic check held, newest first. */
  held: AutopilotHeldItem[];
}

/** The LinkedIn companion in the mock backend: the stored part of the contract's settings view, plus the computers, contacts and tasks, and the usage numbers a sample set shows. */
export interface MockLinkedin {
  settings: LinkedinSettingsInput;
  paused: boolean;
  pause_reason: PauseReason | null;
  paused_at: string | null;
  kill_switch: boolean;
  updated_at: string | null;
  devices: DeviceView[];
  contacts: ContactView[];
  tasks: TaskView[];
  /** What the companion did in the current day, hour and week (a sample set fills these; the mock does not run a companion). */
  usage: { day: { connect: number; message: number; check: number; search?: number; reply_check?: number }; hour: { connect: number; message: number; search?: number }; week: { connect: number } };
  /** Minutes until the companion may start its next task, or null when it may now. */
  next_allowed_in_minutes: number | null;
}

/** A campaign in the mock backend: the stored part of the contract's CampaignView (the view adds the funnel and `can_manage`). */
export interface MockCampaign {
  id: string;
  name: string;
  channel: CampaignChannel;
  status: CampaignStatus;
  created_at: string;
  /** Null while ACTIVE. */
  archived_at: string | null;
}

/** A company that was added to a campaign and not removed. An archived campaign keeps its members; they no longer count as "in a campaign" (see `activeCampaignOf`). */
export interface MockCampaignMember {
  campaign_id: string;
  company_id: string;
  added_at: string;
}

/** A sent message in the mock backend: the stored part of the contract's OutreachMessageView (the view adds the company, `can_update`, `follow_up_due` and the note). */
export interface MockOutreach {
  id: string;
  draft_id: string;
  company_id: string;
  channel: OutreachChannel;
  /** A date, `YYYY-MM-DD`. */
  sent_on: string;
  /** The mock user id that marked it (the view only says `sent_by_you`). */
  sent_by: string;
  outcome: OutreachOutcome | null;
  outcome_at: string | null;
  /** CR-018 F3/F4: who set the outcome, a person or the system after it read a reply. Optional: absent means a person. */
  outcome_source?: OutreachMessageView["outcome_source"];
  follow_up_on: string | null;
  /** CR-015 phase C: the company's active campaign when it was marked as sent (copied then, never rewritten). Optional: stored state written before phase C has none. */
  campaign_id?: string | null;
  created_at: string;
}

/** A draft in the mock backend: the stored part of the contract's DraftView (the server adds `can`, the footer and the warnings that depend on who looks). */
export interface MockDraft {
  id: string;
  company_id: string;
  version: number;
  state: DraftState;
  subject: string;
  segments: DraftSegmentView[];
  validation: DraftValidation | null;
  /** Warnings stored with the draft (the view adds DE consent, self-approval and a hold on the company). */
  warnings: DraftWarning[];
  consent_confirmed: boolean;
  /** The mock user id that asked for the draft (the view only says `requested_by_you`). */
  requested_by: string;
  approved_at: string | null;
  /** CR-018: who approved this version, a person or the Autopilot gate (absent or null means a person when `approved_at` is set). */
  approved_via?: ApprovedVia | null;
  rejection_reason: string | null;
  created_at: string;
  /** CR-015 phase D: 1 for a first message, 2 for the follow-up, 3 for an answer to a reply (CR-018 F4). Optional: stored state written before phase D has none, which means 1. */
  sequence?: DraftSequence;
  /** CR-015 phase D: for a follow-up, the id of the first message's draft (a sent, exported draft); null or absent for a first message. */
  parent_draft_id?: string | null;
  /** CR-018 F4: for an answer to a reply (sequence 3), the id of the reply it answers. Absent for every other draft. */
  reply_to_id?: string | null;
}

/** A "write a draft" request that waits for the AI step: it finishes after a few reads, like a research run advances. */
export interface MockDraftTask {
  id: string;
  company_id: string;
  polls: number;
  /** Set once the task is done, so reading it again answers the same draft. */
  draft_id: string | null;
  /** CR-015 phase D: set when the task is a follow-up for this sent first message (`OutreachMessageView.id`); absent for a first draft. */
  outreach_id?: string;
}

export interface MockDiscovery {
  run: DiscoveryRun | null;
  candidates: Candidate[];
  startedAt: string[];
  polls: number;
  /** What the next run finds: `ok` (a shortlist), `empty` or `failed`. Set by `?mock-seed=m4b-empty|m4b-failed`. */
  scenario: "ok" | "empty" | "failed";
  /** The ICP version and offer the run was made for, so a later change makes it stale. */
  icpVersion: number;
  offerId: string;
}

export const emptyDiscovery = (): MockDiscovery => ({ run: null, candidates: [], startedAt: [], polls: 0, scenario: "ok", icpVersion: 0, offerId: "" });

/** A research run in the mock backend: the contract's RunDetail plus what the mock needs to move it along. */
export type MockRun = RunDetail & { polls: number };

const STORAGE_KEY = "stoolgtm.mock.v1";

export function isMockMode(): boolean {
  return process.env.NEXT_PUBLIC_UI_MOCK === "1";
}

export function createMockDb(overrides: Partial<MockDb> = {}): MockDb {
  const roles = (process.env.NEXT_PUBLIC_UI_MOCK_ROLES?.split(",").filter(Boolean) as Role[] | undefined) ?? ["admin"];
  return {
    signedIn: process.env.NEXT_PUBLIC_UI_MOCK_SIGNED_IN === "1",
    hasOrg: true,
    orgName: "Northwind Agency (sample)",
    user: { id: "u_1", email: "asha@example.com" },
    roles,
    members: [
      { user_id: "u_1", email: "asha@example.com", roles: ["admin", "researcher", "reviewer"], status: "active" },
      { user_id: "u_2", email: "daniel@example.com", roles: ["researcher"], status: "active" },
      { user_id: "u_3", email: "meera@example.com", roles: ["reviewer"], status: "invited" },
    ],
    icpVersions: [],
    companies: [],
    imports: [],
    suppression: [],
    clients: [],
    runs: [],
    resolutions: {},
    offers: [],
    offerSelections: {},
    offerRuns: 0,
    discovery: emptyDiscovery(),
    drafts: [],
    draftTasks: [],
    outreach: [],
    campaigns: [],
    campaignMembers: [],
    ...overrides,
  };
}

export const mockDb: MockDb = createMockDb();

/** Browser only: keep mock state across the hard navigations used for sign-out. */
export function loadMockDb(): void {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (raw) Object.assign(mockDb, JSON.parse(raw));
  } catch {
    /* storage unavailable: keep defaults */
  }
}

/** Browser only: `?mock-seed=icp` adds two sample ICP versions, so the history list can be seen and screenshotted. */
export async function applyMockQuery(): Promise<void> {
  // `?mock-roles=reviewer` (or `admin,researcher`) gives the mock user those roles, so Home and the other pages can be seen as each role without
  // another build. It applies only while the stored mock state is empty (the first load of a tab) and is saved with the state. Mock builds only.
  const rolesParam = new URLSearchParams(window.location.search).get("mock-roles");
  if (rolesParam && !hasStoredState()) {
    const roles = rolesParam.split(",").map((r) => RoleSchema.safeParse(r.trim())).flatMap((r) => (r.success ? [r.data] : []));
    if (roles.length > 0) {
      mockDb.roles = [...new Set(roles)];
      saveMockDb();
    }
  }
  // `?mock-seed=activity`, `activity-sparse`, `activity-spike` and `activity-empty` fill Home with companies, a search and dated activity (see mocks/dashboard.ts).
  const activitySeed = new URLSearchParams(window.location.search).get("mock-seed") ?? "";
  if (activitySeed.startsWith("activity") && mockDb.companies.length === 0 && mockDb.icpVersions.length === 0) {
    const { seedActivity } = await import("./dashboard");
    seedActivity(mockDb, activitySeed);
    saveMockDb();
    return;
  }
  // CR-012: the plain sample-set names for Import, Lists and Members (see mocks/import-cr012.ts).
  {
    const wanted = new URLSearchParams(window.location.search).get("mock-seed") ?? "";
    const { applyImportCr012Seed } = await import("./import-cr012");
    if (applyImportCr012Seed(mockDb, wanted)) {
      saveMockDb();
      return;
    }
  }
  // `?mock-seed=m2` runs a synthetic import through the mock gates so the M2 screens have data.
  if (new URLSearchParams(window.location.search).get("mock-seed") === "m2" && mockDb.companies.length === 0) {
    const { seedM2 } = await import("./intake");
    seedM2(mockDb);
    saveMockDb();
    return;
  }
  // `?mock-seed=m3` is m2 plus an ICP and four companies whose domains pick the research outcome (see mocks/research.ts).
  if (new URLSearchParams(window.location.search).get("mock-seed") === "m3" && mockDb.companies.length === 0) {
    const { seedM3 } = await import("./research");
    seedM3(mockDb);
    saveMockDb();
    return;
  }
  // `?mock-seed=m4` is m2 plus an ICP with both signals and seven companies whose domains pick the evidence scenario (see mocks/evidence.ts).
  if (new URLSearchParams(window.location.search).get("mock-seed") === "m4" && mockDb.companies.length === 0) {
    const { seedM4 } = await import("./research");
    seedM4(mockDb);
    saveMockDb();
    return;
  }
  // `?mock-seed=outreach` is the approvals set plus sent messages in every state, so the Outreach page, Mark as sent and the Home numbers can be seen (CR-015;
  // see mocks/outreach-seed.ts). Combine with `&mock-roles=researcher` for the read-only view.
  if ((new URLSearchParams(window.location.search).get("mock-seed") ?? "").startsWith("outreach") && mockDb.companies.length === 0) {
    const { seedOutreach } = await import("./outreach-seed");
    seedOutreach(mockDb);
    saveMockDb();
    return;
  }
  // `?mock-seed=linkedin` is the outreach set plus the LinkedIn companion switched on, with computers, contacts and tasks in every state; `linkedin-off`, `linkedin-paused` (a person is needed,
  // every code), `linkedin-killed` and `linkedin-empty` (on, nothing yet) are the other states (CR-016 phase E2; see mocks/linkedin-seed.ts). Add `&mock-roles=reviewer` or `researcher` for those views.
  if ((new URLSearchParams(window.location.search).get("mock-seed") ?? "").startsWith("linkedin") && mockDb.companies.length === 0) {
    const { seedLinkedin } = await import("./linkedin-seed");
    seedLinkedin(mockDb, new URLSearchParams(window.location.search).get("mock-seed") ?? "linkedin");
    saveMockDb();
    return;
  }
  // `?mock-seed=autopilot` is the LinkedIn set plus Autopilot running, with held drafts for every hold reason and a draft that Autopilot released; `autopilot-off` (the default of every
  // organization), `autopilot-paused`, `autopilot-blocked` (the LinkedIn companion is paused) and `autopilot-empty` (on, nothing yet) are the other states (CR-018 phase F1; see mocks/autopilot-seed.ts).
  // Add `&mock-roles=reviewer` or `researcher` for those views.
  if ((new URLSearchParams(window.location.search).get("mock-seed") ?? "").startsWith("autopilot") && mockDb.companies.length === 0) {
    const { seedAutopilot } = await import("./autopilot-seed");
    seedAutopilot(mockDb, new URLSearchParams(window.location.search).get("mock-seed") ?? "autopilot");
    saveMockDb();
    return;
  }
  // `?mock-seed=replies` is the LinkedIn people set plus the replies the companion read, in every class and state (`replies-empty`, `replies-quiet` and `replies-many` are the other states; CR-018 phases
  // F3 and F4; see mocks/replies-seed.ts). Add `&mock-roles=reviewer` or `researcher` for those views.
  if ((new URLSearchParams(window.location.search).get("mock-seed") ?? "").startsWith("replies") && mockDb.companies.length === 0) {
    const { seedReplies } = await import("./replies-seed");
    seedReplies(mockDb, new URLSearchParams(window.location.search).get("mock-seed") ?? "replies");
    saveMockDb();
    return;
  }
  // `?mock-seed=approvals` (or `m5`) adds researched companies with drafts in every state, so the approval queue, the approval view and the company page can be
  // seen; `approvals-empty` has researched companies and no draft yet (see mocks/drafts.ts). Combine with `&mock-roles=researcher` for the read-only view.
  {
    const wanted = new URLSearchParams(window.location.search).get("mock-seed") ?? "";
    if ((wanted.startsWith("approvals") || wanted.startsWith("m5")) && mockDb.companies.length === 0) {
      const { seedM5 } = await import("./drafts");
      seedM5(mockDb, wanted);
      saveMockDb();
      return;
    }
  }
  // `?mock-seed=m4d` adds a complete rich ICP (so the Offers page can make offers), `m4d-offers` also saves the three offers, `m4d-stale` saves them for version 1 and adds a newer ICP version.
  const seed = new URLSearchParams(window.location.search).get("mock-seed") ?? "";
  if (seed.startsWith("m4d") && mockDb.icpVersions.length === 0) {
    const { seedM4d } = await import("./offers");
    seedM4d(mockDb, seed);
    saveMockDb();
    return;
  }
  // `?mock-seed=m4b` adds a complete ICP with a selected offer (ready to find companies); `m4b-shortlist` also has a finished shortlist; `m4b-empty` and `m4b-failed` make the next search find nothing or fail; `m4b-stale` has a shortlist for an older ICP version. More names for the Find companies states (CR-012): see mocks/discover-cr012.ts.
  if (seed.startsWith("m4b") && mockDb.icpVersions.length === 0) {
    const { seedDiscoverCr012 } = await import("./discover-cr012");
    seedDiscoverCr012(mockDb, seed);
    saveMockDb();
    return;
  }
  if (new URLSearchParams(window.location.search).get("mock-seed") !== "icp" || mockDb.icpVersions.length > 0) return;
  const base = { industries: ["Logistics", "Food manufacturing"], countries: ["GB", "IE"], employees_min: 20, employees_max: 500, signals: ["expansion" as const], exclusions: ["Recruitment agencies"], freshness_months: 12 };
  mockDb.icpVersions = [
    { id: "icp_1", version: 1, criteria: base, source: "manual" as const, evidence: [], created_by: mockDb.user.email, created_at: "2026-11-20T09:30:00.000Z" },
    { id: "icp_2", version: 2, criteria: { ...base, employees_min: 50, signals: ["expansion" as const, "hiring" as const] }, source: "manual" as const, evidence: [], created_by: mockDb.user.email, created_at: "2026-11-23T14:05:00.000Z" },
  ];
  saveMockDb();
}

function hasStoredState(): boolean {
  try {
    return window.sessionStorage.getItem(STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

export function saveMockDb(): void {
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(mockDb));
  } catch {
    /* storage unavailable */
  }
}
