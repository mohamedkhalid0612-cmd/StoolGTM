/**
 * CR-016 phase E1: the LinkedIn companion, server side. Owner: coordinator. Workstreams import from here and request changes through the coordinator.
 * Binding design: project-docs/cr016-kickoff.md (decisions C1 to C5, D1 to D11, Connections K1 to K10) and its section "Phase E1 design".
 *
 * The companion is a small program on the PERSON'S OWN computer. It uses the person's own logged-in LinkedIn session; the server never receives, stores or
 * sees a cookie, a password or a session token. The server holds the contacts, the queue, the limits and the results; the companion only ever asks the
 * server for its next task and reports what happened. A person (Reviewer) approves each draft one by one (P7) and queues it; nothing else is ever sent.
 *
 * Dashboard routes (a signed-in person):
 *   GET  /api/linkedin/settings                         -> LinkedinSettingsView                       all roles
 *   PUT  /api/linkedin/settings           LinkedinSettingsInput -> LinkedinSettingsView               Admin
 *   POST /api/linkedin/control            LinkedinControlInput  -> LinkedinSettingsView               Admin (pause, resume, kill switch)
 *   POST /api/linkedin/devices/pairing                  -> PairingCreated                             Admin (a one-time code, 10 minutes)
 *   GET  /api/linkedin/devices                          -> DeviceList                                 Admin
 *   DELETE /api/linkedin/devices/[id]                   -> DeviceView                                 Admin (revokes the device at once)
 *   GET  /api/companies/[id]/contacts                   -> ContactList                                Reviewer or Admin (a Researcher gets 403: names are personal data)
 *   POST /api/companies/[id]/contacts     ContactInput  -> ContactView (201)                          Reviewer or Admin
 *   PATCH /api/linkedin/contacts/[id]     ContactPatch  -> ContactView                                Reviewer or Admin
 *   DELETE /api/linkedin/contacts/[id]                  -> { removed: true }                          Reviewer or Admin
 *   PUT  /api/linkedin/contacts/[id]/connection  SetConnectionInput -> ContactView                    Reviewer or Admin (a person corrects the state)
 *   POST /api/linkedin/tasks              QueueTaskInput -> TaskView (201)                            Reviewer or Admin
 *   GET  /api/linkedin/tasks?state=       TaskQuery      -> TaskList                                  Reviewer or Admin
 *   POST /api/linkedin/tasks/[id]/cancel                 -> TaskView                                  Reviewer or Admin
 *   GET  /api/linkedin/usage                             -> LinkedinUsage                             all roles (numbers only)
 *
 * Companion routes (a device token, `Authorization: Bearer stc_...`, and NOTHING else of the dashboard; every call is outbound HTTPS from the person's computer):
 *   POST /api/companion/pair              PairRequest   -> PairResponse                               no token; the one-time code is the credential
 *   POST /api/companion/heartbeat                       -> HeartbeatResponse                          device token
 *   POST /api/companion/claim             ClaimRequest  -> ClaimResponse                              device token
 *   POST /api/companion/tasks/[id]/result CompanionResult -> { accepted: true }                       device token
 * The paths contain no word the no-send scan refuses (rule S18). Nothing here names a sent state of a draft: a finished task is COMPLETED.
 *
 * Privacy (NFR-PRIV-1): a contact's name and profile link are PERSONAL DATA that a person typed in. They are visible to Reviewer and Admin only, are never in an
 * audit row, a log line, an error text or a notification, and are removed with the company, with a data-subject objection (M6) and when a contact is removed.
 * The claim answer carries the profile link and the approved text, never the contact's name.
 */
import { z } from "zod";
import { OUTREACH_FOLLOW_UP_QUICK_PICKS } from "./outreach";

const IsoDateTime = z.iso.datetime({ offset: true });
const Count = z.number().int().min(0);

export const LINKEDIN_API_VERSION = 1;

// ---------------------------------------------------------------------------------------------------------------------
// Profile links and contacts (decision C3, K6: a person types the name and pastes the link; nothing is read from LinkedIn to get them)
// ---------------------------------------------------------------------------------------------------------------------

/** The stored form of a profile link: `https://www.linkedin.com/in/<slug>` (lower case, no query, no trailing slash). */
const PROFILE_PATH_RE = /^\/in\/([A-Za-z0-9_%-]{3,100})\/?$/;
export const LINKEDIN_PROFILE_URL_RE = /^https:\/\/www\.linkedin\.com\/in\/[a-z0-9_%-]{3,100}$/;

/**
 * Turns what a person pasted into the stored form, or null when it is not a personal profile link (a company page, a post, a search, another host, a link with
 * a user name or a port). Accepts the link with or without `https://` and `www.`, with a query or a trailing slash. Pure; used by the server and the screen.
 */
export function normalizeLinkedInProfileUrl(input: string): string | null {
  const raw = input.trim();
  if (raw.length === 0 || raw.length > 300) return null;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username !== "" || url.password !== "" || url.port !== "") return null;
  const host = url.hostname.toLowerCase();
  if (host !== "linkedin.com" && host !== "www.linkedin.com") return null;
  const m = PROFILE_PATH_RE.exec(url.pathname);
  return m ? `https://www.linkedin.com/in/${m[1].toLowerCase()}` : null;
}

export const LINKEDIN_CONTACT_NAME_MAX = 120;
/** One company has at most this many saved contacts. */
export const LINKEDIN_CONTACTS_PER_COMPANY_MAX = 10;
/** A contact that was not used for this long is removed (the retention job and the data-subject runbook are M6; proposed 12 months, OPEN). */
export const LINKEDIN_CONTACT_RETENTION_MONTHS = 12;

const ContactName = z.string().trim().min(1, "Enter the contact's name").max(LINKEDIN_CONTACT_NAME_MAX);
const ProfileUrlInput = z
  .string()
  .transform((s, ctx) => {
    const n = normalizeLinkedInProfileUrl(s);
    if (n === null) {
      ctx.addIssue({ code: "custom", message: LINKEDIN_PROFILE_URL_MESSAGE });
      return z.NEVER;
    }
    return n;
  });
export const LINKEDIN_PROFILE_URL_MESSAGE = "Paste the link of the person's own LinkedIn profile, like linkedin.com/in/name. A company page or a search link is not accepted.";

/** POST /api/companies/[id]/contacts. The link is normalised by the schema. */
export const ContactInput = z.object({ name: ContactName, profile_url: ProfileUrlInput }).strict();
export type ContactInput = z.infer<typeof ContactInput>;
/** PATCH /api/linkedin/contacts/[id]: at least one field. Changing the link resets the connection state to NOT_CONNECTED (it is another person). */
export const ContactPatch = z
  .object({ name: ContactName.optional(), profile_url: ProfileUrlInput.optional() })
  .strict()
  .refine((v) => v.name !== undefined || v.profile_url !== undefined, "Change the name or the link");
export type ContactPatch = z.infer<typeof ContactPatch>;

// ---------------------------------------------------------------------------------------------------------------------
// Connection state of a contact (K1)
// ---------------------------------------------------------------------------------------------------------------------

export const CONNECTION_STATES = ["NOT_CONNECTED", "REQUEST_QUEUED", "REQUEST_PENDING", "CONNECTED", "NOT_ACCEPTED", "UNKNOWN"] as const;
export const ConnectionState = z.enum(CONNECTION_STATES);
export type ConnectionState = z.infer<typeof ConnectionState>;

export const CONNECTION_STATE_LABEL: Record<ConnectionState, string> = {
  NOT_CONNECTED: "Not connected",
  REQUEST_QUEUED: "Request waiting for the companion",
  REQUEST_PENDING: "Request sent, not accepted yet",
  CONNECTED: "Connected",
  NOT_ACCEPTED: "Not accepted in time",
  UNKNOWN: "Could not tell",
};

/** Moves the SERVER makes from a task or a time rule. `person` moves are `PERSON_CONNECTION_TARGETS`. */
export const CONNECTION_SERVER_EDGES: Readonly<Record<ConnectionState, readonly ConnectionState[]>> = {
  NOT_CONNECTED: ["REQUEST_QUEUED"],
  REQUEST_QUEUED: ["REQUEST_PENDING", "CONNECTED", "NOT_CONNECTED"], // the request went out | the person was already connected | the task ended without a request
  REQUEST_PENDING: ["CONNECTED", "NOT_CONNECTED", "NOT_ACCEPTED", "UNKNOWN"], // accepted | declined or withdrawn | waited too long | the check could not tell
  CONNECTED: [],
  NOT_ACCEPTED: ["REQUEST_QUEUED"], // only after LINKEDIN_REREQUEST_BLOCK_DAYS
  UNKNOWN: ["REQUEST_PENDING", "CONNECTED", "NOT_CONNECTED"], // the next check
};
/** A person may set only these two, and never while a connect task is in flight (REQUEST_QUEUED). */
export const PERSON_CONNECTION_TARGETS = ["CONNECTED", "NOT_CONNECTED"] as const;
export const SetConnectionInput = z.object({ state: z.enum(PERSON_CONNECTION_TARGETS) }).strict();
export type SetConnectionInput = z.infer<typeof SetConnectionInput>;

export function connectionMoveAllowed(from: ConnectionState, to: ConnectionState, by: "server" | "person"): boolean {
  if (from === to) return false;
  if (by === "person") return from !== "REQUEST_QUEUED" && (PERSON_CONNECTION_TARGETS as readonly string[]).includes(to);
  return CONNECTION_SERVER_EDGES[from].includes(to);
}

/** No second connection request to the same person for this long after the last one (K4). */
export const LINKEDIN_REREQUEST_BLOCK_DAYS = 90;
/** The companion looks at a pending request at most once in this many hours (K3: about once a day). */
export const LINKEDIN_CHECK_MIN_HOURS = 20;

export const ContactView = z.object({
  id: z.string().min(1),
  company_id: z.string().min(1),
  name: z.string(),
  profile_url: z.string(),
  connection_state: ConnectionState,
  connection_changed_at: IsoDateTime.nullable(),
  connection_checked_at: IsoDateTime.nullable(),
  /** When the last connection request went out (K4: the 90-day rule). */
  last_request_at: IsoDateTime.nullable(),
  added_by: z.string().min(1),
  created_at: IsoDateTime,
});
export type ContactView = z.infer<typeof ContactView>;
export const ContactList = z.object({ company_id: z.string().min(1), contacts: z.array(ContactView), max: z.literal(LINKEDIN_CONTACTS_PER_COMPANY_MAX) });
export type ContactList = z.infer<typeof ContactList>;

// ---------------------------------------------------------------------------------------------------------------------
// Settings, limits, pause and kill switch (D5, D6, K7). The SERVER enforces every number; the companion cannot raise one.
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Pacing limits. They protect the client's own account; they are NEVER randomised and never meant to look human to a detector. An organization that has not
 * switched the feature on sends nothing (`enabled` defaults to false).
 */
export const LINKEDIN_LIMIT_CEILINGS = {
  message_daily: 40,
  message_hourly: 10,
  min_gap_minutes: 60, // the largest allowed gap; the smallest is LINKEDIN_MIN_GAP_FLOOR
  connect_daily: 25,
  connect_hourly: 5,
  connect_weekly: 100,
  check_daily: 100,
} as const;
export const LINKEDIN_MIN_GAP_FLOOR = 2;
export const LINKEDIN_LIMIT_DEFAULTS = {
  message_daily: 20,
  message_hourly: 5,
  min_gap_minutes: 4,
  connect_daily: 10,
  connect_hourly: 2,
  connect_weekly: 50,
  check_daily: 40,
} as const;

const limit = (max: number) => z.number().int().min(0).max(max);
export const LinkedinLimits = z
  .object({
    message_daily: limit(LINKEDIN_LIMIT_CEILINGS.message_daily),
    message_hourly: limit(LINKEDIN_LIMIT_CEILINGS.message_hourly),
    min_gap_minutes: z.number().int().min(LINKEDIN_MIN_GAP_FLOOR).max(LINKEDIN_LIMIT_CEILINGS.min_gap_minutes),
    connect_daily: limit(LINKEDIN_LIMIT_CEILINGS.connect_daily),
    connect_hourly: limit(LINKEDIN_LIMIT_CEILINGS.connect_hourly),
    connect_weekly: limit(LINKEDIN_LIMIT_CEILINGS.connect_weekly),
    check_daily: limit(LINKEDIN_LIMIT_CEILINGS.check_daily),
  })
  .strict();
export type LinkedinLimits = z.infer<typeof LinkedinLimits>;

const Hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a time like 08:00");
export const LINKEDIN_TIMEZONE_MESSAGE = "Choose a time zone like Europe/London.";
export const IanaTimeZone = z.string().refine((tz) => {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}, LINKEDIN_TIMEZONE_MESSAGE);

/** What an Admin may change. Everything is bounded by the ceilings above; `enabled` starts false. */
const LinkedinSettingsBase = z
  .object({
    enabled: z.boolean(),
    limits: LinkedinLimits,
    window_start: Hhmm,
    window_end: Hhmm,
    weekdays_only: z.boolean(),
    timezone: IanaTimeZone,
    /** A request still pending after this many days becomes NOT_ACCEPTED (K4; default 21). */
    request_expiry_days: z.number().int().min(7).max(60),
    /** A waiting message runs at the earliest this many days after the contact accepted (K5; default 1). */
    message_wait_days_after_accept: z.number().int().min(0).max(14),
  })
  .strict();
export const LinkedinSettingsInput = LinkedinSettingsBase.refine((v) => v.window_start < v.window_end, { message: "The window must end after it starts", path: ["window_end"] });
export type LinkedinSettingsInput = z.infer<typeof LinkedinSettingsInput>;

export const LINKEDIN_SETTINGS_DEFAULTS: LinkedinSettingsInput = {
  enabled: false,
  limits: { ...LINKEDIN_LIMIT_DEFAULTS },
  window_start: "08:00",
  window_end: "18:00",
  weekdays_only: true,
  timezone: "UTC",
  request_expiry_days: 21,
  message_wait_days_after_accept: 1,
};

export const PAUSE_REASONS = ["MANUAL", "NEEDS_PERSON", "REPEATED_FAILURES"] as const;
export const PauseReason = z.enum(PAUSE_REASONS);
export type PauseReason = z.infer<typeof PauseReason>;

/** Pause (a person resumes), resume, kill switch (stops everything and cancels queued and waiting tasks), clear the kill switch. */
export const CONTROL_ACTIONS = ["PAUSE", "RESUME", "KILL", "CLEAR_KILL"] as const;
export const LinkedinControlInput = z.object({ action: z.enum(CONTROL_ACTIONS) }).strict();
export type LinkedinControlInput = z.infer<typeof LinkedinControlInput>;

export const LinkedinSettingsView = LinkedinSettingsBase.extend({
  paused: z.boolean(),
  pause_reason: PauseReason.nullable(),
  paused_at: IsoDateTime.nullable(),
  kill_switch: z.boolean(),
  /** What the screen shows next to each field; the ceilings are enforced by the schema above and again by the server. */
  ceilings: z.object({ ...LINKEDIN_LIMIT_CEILINGS, min_gap_floor: z.literal(LINKEDIN_MIN_GAP_FLOOR) }),
  /** Active devices (not revoked). */
  devices: Count,
  updated_at: IsoDateTime.nullable(),
});
export type LinkedinSettingsView = z.infer<typeof LinkedinSettingsView>;

/** Three FAILED tasks in a row pause the organization's sending (D6). */
export const LINKEDIN_FAILURES_TO_PAUSE = 3;

// ---------------------------------------------------------------------------------------------------------------------
// Devices and pairing (D4). The token is shown once and only its SHA-256 is stored.
// ---------------------------------------------------------------------------------------------------------------------

export const LINKEDIN_PAIRING_TTL_MINUTES = 10;
export const PAIRING_CODE_RE = /^[A-HJ-NP-Z2-9]{8}$/;
export const DEVICE_TOKEN_RE = /^stc_[0-9a-f]{64}$/;
export const DEVICE_LABEL_MAX = 60;

export const PairingCreated = z.object({ code: z.string().regex(PAIRING_CODE_RE), expires_at: IsoDateTime });
export type PairingCreated = z.infer<typeof PairingCreated>;
export const PairRequest = z.object({ code: z.string().trim().toUpperCase().regex(PAIRING_CODE_RE, "That pairing code is not valid"), label: z.string().trim().min(1).max(DEVICE_LABEL_MAX) }).strict();
export type PairRequest = z.infer<typeof PairRequest>;
export const PairResponse = z.object({ device_id: z.string().min(1), token: z.string().regex(DEVICE_TOKEN_RE), api_version: z.literal(LINKEDIN_API_VERSION) });
export type PairResponse = z.infer<typeof PairResponse>;

export const DeviceView = z.object({
  id: z.string().min(1),
  label: z.string(),
  paired_by: z.string().min(1),
  created_at: IsoDateTime,
  last_seen_at: IsoDateTime.nullable(),
  revoked_at: IsoDateTime.nullable(),
});
export type DeviceView = z.infer<typeof DeviceView>;
export const DeviceList = z.object({ devices: z.array(DeviceView) });
export type DeviceList = z.infer<typeof DeviceList>;

export const COMPANION_STATES = ["ACTIVE", "DISABLED", "PAUSED", "KILLED"] as const;
export const HeartbeatResponse = z.object({
  server_time: IsoDateTime,
  state: z.enum(COMPANION_STATES),
  api_version: z.literal(LINKEDIN_API_VERSION),
  /** The companion asks for work no more often than this. */
  min_poll_seconds: z.number().int().min(1),
});
export type HeartbeatResponse = z.infer<typeof HeartbeatResponse>;
export const LINKEDIN_POLL_MIN_SECONDS = 30;

// ---------------------------------------------------------------------------------------------------------------------
// Tasks (K2). Three kinds in one queue.
// ---------------------------------------------------------------------------------------------------------------------

export const TASK_KINDS = ["CONNECT", "CHECK_CONNECTION", "MESSAGE"] as const;
export const TaskKind = z.enum(TASK_KINDS);
export type TaskKind = z.infer<typeof TaskKind>;

/**
 * QUEUED (ready for the companion), WAITING_FOR_CONNECTION (a message for a contact who has not accepted yet; it becomes QUEUED when the contact is CONNECTED and
 * the wait after acceptance has passed, K5), CLAIMED (a device holds a lease), then one of the four final states. NEEDS_PERSON is final: after the person has
 * dealt with LinkedIn and an Admin resumed, a person queues the task again.
 */
export const TASK_STATES = ["QUEUED", "WAITING_FOR_CONNECTION", "CLAIMED", "COMPLETED", "FAILED", "CANCELLED", "NEEDS_PERSON"] as const;
export const TaskState = z.enum(TASK_STATES);
export type TaskState = z.infer<typeof TaskState>;
export const TASK_FINAL_STATES: readonly TaskState[] = ["COMPLETED", "FAILED", "CANCELLED", "NEEDS_PERSON"];

export const TASK_TRANSITIONS: Readonly<Record<TaskState, readonly TaskState[]>> = {
  QUEUED: ["CLAIMED", "CANCELLED"],
  WAITING_FOR_CONNECTION: ["QUEUED", "CANCELLED"],
  CLAIMED: ["COMPLETED", "FAILED", "NEEDS_PERSON", "QUEUED"], // QUEUED: a rehearsal, or the lease ran out with attempts left
  COMPLETED: [],
  FAILED: [],
  CANCELLED: [],
  NEEDS_PERSON: [],
};
export function taskMoveAllowed(from: TaskState, to: TaskState): boolean {
  return TASK_TRANSITIONS[from].includes(to);
}

/** A lease lasts this long; a lease that ran out returns the task to QUEUED, or ends it FAILED after LINKEDIN_MAX_ATTEMPTS claims. */
export const LINKEDIN_LEASE_SECONDS = 300;
export const LINKEDIN_MAX_ATTEMPTS = 2;
/**
 * The longest text the companion is asked to send. LinkedIn's own limit is higher; this is a deliberately conservative placeholder, to be confirmed in the
 * owner's first rehearsal (E4). A longer draft is refused at queueing with LINKEDIN_TEXT_TOO_LONG_MESSAGE.
 */
export const LINKEDIN_MESSAGE_MAX_CHARS = 2000;

/** POST /api/linkedin/tasks. A MESSAGE carries the approved draft and the chosen contact; the follow-up date is the same quick pick as Mark as sent (or none). */
export const QueueTaskInput = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("CONNECT"), contact_id: z.uuid() }).strict(),
  z
    .object({
      kind: z.literal("MESSAGE"),
      draft_id: z.uuid(),
      contact_id: z.uuid(),
      follow_up_days: z.union([z.literal(OUTREACH_FOLLOW_UP_QUICK_PICKS[0]), z.literal(OUTREACH_FOLLOW_UP_QUICK_PICKS[1]), z.literal(OUTREACH_FOLLOW_UP_QUICK_PICKS[2])]).nullable().optional(),
    })
    .strict(),
]);
export type QueueTaskInput = z.infer<typeof QueueTaskInput>;

export const TASK_LIST_FILTERS = ["active", "finished", "all"] as const;
export const TaskQuery = z.object({ state: z.enum(TASK_LIST_FILTERS).default("active") }).strict();
export type TaskQuery = z.infer<typeof TaskQuery>;
/** One task list is never longer than this. */
export const LINKEDIN_TASK_LIST_MAX = 200;

export const TaskView = z.object({
  id: z.string().min(1),
  kind: TaskKind,
  state: TaskState,
  company_id: z.string().min(1),
  company_name: z.string(),
  contact_id: z.string().min(1),
  /** Reviewer and Admin only (the list is theirs). Never in a log or an audit row. */
  contact_name: z.string(),
  draft_id: z.string().nullable(),
  draft_version: z.number().int().min(1).nullable(),
  queued_by: z.string().min(1),
  queued_at: IsoDateTime,
  /** A waiting message runs at the earliest at this time (set when the contact is CONNECTED). */
  run_after: IsoDateTime.nullable(),
  claimed_at: IsoDateTime.nullable(),
  finished_at: IsoDateTime.nullable(),
  attempts: Count,
  result_code: z.string().nullable(),
  needs_person_code: z.string().nullable(),
  /** The outreach record a delivered message created. */
  outreach_id: z.string().nullable(),
});
export type TaskView = z.infer<typeof TaskView>;
export const TaskList = z.object({ items: z.array(TaskView), total: Count });
export type TaskList = z.infer<typeof TaskList>;

// ---------------------------------------------------------------------------------------------------------------------
// The companion's conversation with the server (D4)
// ---------------------------------------------------------------------------------------------------------------------

/** `rehearse: true` hands out a task but a result never changes anything: the task goes back to QUEUED and no limit counts it (E4 first run, K10). */
export const ClaimRequest = z.object({ rehearse: z.boolean().default(false) }).strict();
export type ClaimRequest = z.infer<typeof ClaimRequest>;

const Sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);
const ProfileUrlOut = z.string().regex(LINKEDIN_PROFILE_URL_RE);
const claimedBase = { task_id: z.string().min(1), profile_url: ProfileUrlOut, lease_expires_at: IsoDateTime };
export const ClaimedTask = z.discriminatedUnion("kind", [
  z.object({ ...claimedBase, kind: z.literal("CONNECT") }),
  z.object({ ...claimedBase, kind: z.literal("CHECK_CONNECTION") }),
  /** `text` is the approved draft in its LinkedIn form; `text_hash` is its SHA-256 and the companion echoes it in the result. The contact's name is never sent. */
  z.object({ ...claimedBase, kind: z.literal("MESSAGE"), text: z.string().min(1).max(LINKEDIN_MESSAGE_MAX_CHARS), text_hash: Sha256Hex }),
]);
export type ClaimedTask = z.infer<typeof ClaimedTask>;

/** Why no task was handed out. The server checks them in this order (D4). */
export const NO_TASK_REASONS = [
  "DISABLED",
  "KILL_SWITCH",
  "PAUSED",
  "OUTSIDE_WINDOW",
  "DEVICE_BUSY",
  "DAILY_LIMIT",
  "HOURLY_LIMIT",
  "MIN_GAP",
  "NOTHING_QUEUED",
] as const;
export const NoTaskReason = z.enum(NO_TASK_REASONS);
export type NoTaskReason = z.infer<typeof NoTaskReason>;

export const ClaimResponse = z
  .object({ task: ClaimedTask.nullable(), reason: NoTaskReason.nullable(), retry_after_seconds: z.number().int().min(1) })
  .refine((v) => (v.task === null) === (v.reason !== null), "A task or a reason, never both");
export type ClaimResponse = z.infer<typeof ClaimResponse>;

export const CONNECT_RESULT_CODES = ["REQUESTED", "ALREADY_PENDING", "ALREADY_CONNECTED"] as const;
export const CHECK_RESULT_CODES = ["ACCEPTED", "STILL_PENDING", "NOT_CONNECTED", "UNKNOWN"] as const;
export const MESSAGE_RESULT_CODES = ["DELIVERED"] as const;
export const DONE_CODES_BY_KIND: Readonly<Record<TaskKind, readonly string[]>> = {
  CONNECT: CONNECT_RESULT_CODES,
  CHECK_CONNECTION: CHECK_RESULT_CODES,
  MESSAGE: MESSAGE_RESULT_CODES,
};

/** The companion stopped and a person must act on LinkedIn (D6). Any of these pauses the organization's sending and records a notice. */
export const NEEDS_PERSON_CODES = [
  "LOGIN_NEEDED",
  "CHALLENGE_SHOWN",
  "RESTRICTION_NOTICE",
  "RATE_LIMIT_MESSAGE",
  "PAGE_NOT_AS_EXPECTED",
  "MESSAGE_BOX_NOT_FOUND",
  "CONTACT_NOT_FOUND",
] as const;
export const NeedsPersonCode = z.enum(NEEDS_PERSON_CODES);
export type NeedsPersonCode = z.infer<typeof NeedsPersonCode>;
export const FAILURE_CODES = ["TIMEOUT", "UNEXPECTED_ERROR", "LEASE_LOST"] as const;
export const FailureCode = z.enum(FAILURE_CODES);
export type FailureCode = z.infer<typeof FailureCode>;

/**
 * POST /api/companion/tasks/[id]/result. The server checks that the device holds the lease, that the code fits the task kind, and for a MESSAGE that `text_hash`
 * is the hash it sent. A rehearsal changes nothing. No free text and no page content ever travels in a result.
 */
export const CompanionResult = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("DONE"), code: z.enum([...CONNECT_RESULT_CODES, ...CHECK_RESULT_CODES, ...MESSAGE_RESULT_CODES]), text_hash: Sha256Hex.optional() }).strict(),
  z.object({ outcome: z.literal("REHEARSED") }).strict(),
  z.object({ outcome: z.literal("NEEDS_PERSON"), code: NeedsPersonCode }).strict(),
  z.object({ outcome: z.literal("FAILED"), code: FailureCode }).strict(),
]);
export type CompanionResult = z.infer<typeof CompanionResult>;

/** True when a DONE code belongs to the task's kind. */
export function doneCodeFitsKind(kind: TaskKind, code: string): boolean {
  return DONE_CODES_BY_KIND[kind].includes(code);
}

// ---------------------------------------------------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------------------------------------------------

/** GET /api/linkedin/usage: what the companion did today, this hour and this week against the limits; no names. */
export const LinkedinUsage = z.object({
  day: z.object({ connect: Count, message: Count, check: Count }),
  hour: z.object({ connect: Count, message: Count }),
  week: z.object({ connect: Count }),
  limits: LinkedinLimits,
  /** The earliest time the next task may be handed out, when a limit or the window is holding it back. */
  next_allowed_at: IsoDateTime.nullable(),
  tasks: z.object({ queued: Count, waiting: Count, claimed: Count, needs_person: Count }),
  contacts: z.object({ total: Count, connected: Count, pending: Count }),
});
export type LinkedinUsage = z.infer<typeof LinkedinUsage>;

// ---------------------------------------------------------------------------------------------------------------------
// Fixed texts (set by the server) and audit
// ---------------------------------------------------------------------------------------------------------------------

export const LINKEDIN_DISABLED_MESSAGE = "The LinkedIn companion is switched off for your organization. An Admin can switch it on in Settings.";
export const LINKEDIN_KILLED_MESSAGE = "LinkedIn sending is stopped by the kill switch. An Admin must clear it first.";
export const LINKEDIN_PAUSED_MESSAGE = "LinkedIn sending is paused. Check LinkedIn in the companion's browser window, then an Admin can resume.";
export const LINKEDIN_NOT_APPROVED_MESSAGE = "Only an approved draft can be queued for the companion. Approve the draft first.";
export const LINKEDIN_DRAFT_CHANGED_MESSAGE = "This draft changed after it was queued, so it was not sent. Approve it again and queue it again.";
export const LINKEDIN_TEXT_TOO_LONG_MESSAGE = `This message is longer than ${LINKEDIN_MESSAGE_MAX_CHARS} characters, which is more than the companion will send. Shorten the draft first.`;
export const LINKEDIN_COMPANY_BLOCKED_MESSAGE = "This company is suppressed, an existing client or on hold, so nothing can be queued for it.";
export const LINKEDIN_NOT_CONNECTED_MESSAGE = "This contact is not connected yet. Queue a connection request first.";
export const LINKEDIN_ALREADY_QUEUED_MESSAGE = "This is already queued for the companion.";
export const LINKEDIN_CONNECT_NOT_NEEDED_MESSAGE = "A connection request is already sent, queued or accepted for this contact.";
export const LINKEDIN_REREQUEST_BLOCKED_MESSAGE = `A request was sent to this person less than ${LINKEDIN_REREQUEST_BLOCK_DAYS} days ago. Wait before asking again.`;
export const LINKEDIN_CONTACT_LIMIT_MESSAGE = `A company can have at most ${LINKEDIN_CONTACTS_PER_COMPANY_MAX} saved contacts.`;
export const LINKEDIN_CONTACT_EXISTS_MESSAGE = "This person is already saved for this company.";
export const LINKEDIN_CONNECTION_BUSY_MESSAGE = "A connection request is waiting for the companion, so the state cannot be changed now.";
export const LINKEDIN_TASK_FINAL_MESSAGE = "This task has already finished or is being worked on, so it cannot be cancelled.";
export const LINKEDIN_PAIRING_INVALID_MESSAGE = "That pairing code is not valid or has expired. Ask an Admin for a new one.";
export const LINKEDIN_NOTE = "The companion runs on your own computer and sends only what you approved. It never uses a password or a cookie of ours.";

/**
 * Audit actions (store.audit). Details carry ids, kinds, states, result codes and counts ONLY: never a contact's name or profile link, never the message text,
 * never a token or a pairing code. `LINKEDIN_MESSAGE_DELIVERED` is written next to the outreach record that marking it as sent creates.
 */
export const LINKEDIN_AUDIT_ACTIONS = [
  "LINKEDIN_SETTINGS_SAVED",
  "LINKEDIN_PAUSED",
  "LINKEDIN_RESUMED",
  "LINKEDIN_KILL_SWITCH_SET",
  "LINKEDIN_KILL_SWITCH_CLEARED",
  "LINKEDIN_PAIRING_CREATED",
  "LINKEDIN_DEVICE_PAIRED",
  "LINKEDIN_DEVICE_REVOKED",
  "LINKEDIN_CONTACT_ADDED",
  "LINKEDIN_CONTACT_UPDATED",
  "LINKEDIN_CONTACT_REMOVED",
  "LINKEDIN_CONNECTION_SET",
  "LINKEDIN_TASK_QUEUED",
  "LINKEDIN_TASK_CLAIMED",
  "LINKEDIN_TASK_CANCELLED",
  "LINKEDIN_TASK_FAILED",
  "LINKEDIN_NEEDS_PERSON",
  "LINKEDIN_CONNECT_REQUESTED",
  "LINKEDIN_CONNECTION_ACCEPTED",
  "LINKEDIN_CONNECTION_EXPIRED",
  "LINKEDIN_CHECK_DONE",
  "LINKEDIN_MESSAGE_DELIVERED",
] as const;
export type LinkedinAuditAction = (typeof LINKEDIN_AUDIT_ACTIONS)[number];
