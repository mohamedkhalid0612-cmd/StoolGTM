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
 * CR-018 phases F2 and F3 (2026-12-16, owner decision A2 and A4, binding): two more task kinds. FIND_CONTACTS: the companion searches the LinkedIn people of ONE company for the ICP's job
 * titles and returns up to five result cards (name, headline, profile link, nothing else). CHECK_REPLY: the companion opens the conversation with a contact the product already
 * wrote to and returns that contact's own recent messages (text only). These two results are the ONLY places where text read from LinkedIn travels to the server; they carry
 * personal data and follow the rules in `lib/contracts/replies.ts` and `people.ts`: stored for a short time, never in an audit row, a log line, an error text, a bell item or Home.
 * Searching and reading replies are switched on per organization by an Admin (Autopilot settings `find_contacts`, `read_replies`) and work in rehearsal first.
 *
 * Privacy (NFR-PRIV-1): a contact's name and profile link are PERSONAL DATA (typed in by a person, or since CR-018 read from a search result card). They are visible to Reviewer and Admin only, are never in an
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
 * A slug that holds an encoded dot, slash or backslash (`%2e`, `%2f`, `%5c`, any case) is refused everywhere: a browser resolves `/in/%2e%2e` to the site root, so such a "profile link"
 * is not a person's page (independent review of phase E3, LOW-6). Real profile slugs, including percent-encoded letters of other alphabets, never need these three.
 */
export const LINKEDIN_PROFILE_SLUG_FORBIDDEN_RE = /%(?:2e|2f|5c)/i;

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
  if (!m || LINKEDIN_PROFILE_SLUG_FORBIDDEN_RE.test(m[1])) return null;
  return `https://www.linkedin.com/in/${m[1].toLowerCase()}`;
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
  /** The person who added the contact; null when the companion's people search found it (CR-018 F2: `source` says which). */
  added_by: z.string().min(1).nullable(),
  /** CR-018 F2, optional: where the contact came from (absent in answers written before F2: means "person"). */
  source: z.enum(["person", "companion_search"]).optional(),
  /** CR-018 F3, optional: the contact asked to be left alone (or a complaint was read): nothing more is ever written to this person. Set only by the server. */
  do_not_contact: z.boolean().optional(),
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
  /** CR-018 F2: people searches (FIND_CONTACTS) and F3: conversation reads (CHECK_REPLY). */
  search_daily: 30,
  search_hourly: 6,
  reply_check_daily: 100,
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
  search_daily: 15,
  search_hourly: 3,
  reply_check_daily: 40,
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
    /** CR-018 F2/F3, optional so a client (or a saved row) that has only the CR-016 seven keeps working: an absent value means the default in `LINKEDIN_LIMIT_DEFAULTS`. */
    search_daily: limit(LINKEDIN_LIMIT_CEILINGS.search_daily).optional(),
    search_hourly: limit(LINKEDIN_LIMIT_CEILINGS.search_hourly).optional(),
    reply_check_daily: limit(LINKEDIN_LIMIT_CEILINGS.reply_check_daily).optional(),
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
  ceilings: z.object({
    message_daily: z.literal(LINKEDIN_LIMIT_CEILINGS.message_daily),
    message_hourly: z.literal(LINKEDIN_LIMIT_CEILINGS.message_hourly),
    min_gap_minutes: z.literal(LINKEDIN_LIMIT_CEILINGS.min_gap_minutes),
    connect_daily: z.literal(LINKEDIN_LIMIT_CEILINGS.connect_daily),
    connect_hourly: z.literal(LINKEDIN_LIMIT_CEILINGS.connect_hourly),
    connect_weekly: z.literal(LINKEDIN_LIMIT_CEILINGS.connect_weekly),
    check_daily: z.literal(LINKEDIN_LIMIT_CEILINGS.check_daily),
    /** CR-018 F2/F3, optional (absent in answers written before): the server sends them; the screen falls back to `LINKEDIN_LIMIT_CEILINGS`. */
    search_daily: z.literal(LINKEDIN_LIMIT_CEILINGS.search_daily).optional(),
    search_hourly: z.literal(LINKEDIN_LIMIT_CEILINGS.search_hourly).optional(),
    reply_check_daily: z.literal(LINKEDIN_LIMIT_CEILINGS.reply_check_daily).optional(),
    min_gap_floor: z.literal(LINKEDIN_MIN_GAP_FLOOR),
  }),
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

export const TASK_KINDS = ["CONNECT", "CHECK_CONNECTION", "MESSAGE", "FIND_CONTACTS", "CHECK_REPLY"] as const;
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
  // QUEUED: a rehearsal, or the lease of a CONNECT or CHECK ran out with attempts left. The lease of a MESSAGE that ran out ends NEEDS_PERSON (DELIVERY_UNKNOWN), never QUEUED.
  CLAIMED: ["COMPLETED", "FAILED", "NEEDS_PERSON", "QUEUED"],
  COMPLETED: [],
  FAILED: [],
  CANCELLED: [],
  NEEDS_PERSON: [],
};
export function taskMoveAllowed(from: TaskState, to: TaskState): boolean {
  return TASK_TRANSITIONS[from].includes(to);
}

/**
 * A lease lasts this long. A CONNECT or CHECK whose lease ran out returns to QUEUED (FAILED after LINKEDIN_MAX_ATTEMPTS claims). A MESSAGE whose lease ran out
 * ends NEEDS_PERSON with DELIVERY_UNKNOWN and pauses sending: it may already be in the person's inbox, so it is never handed out twice.
 */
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
  /** CR-018 F2: look for people to write to at one company (Reviewer or Admin; Autopilot queues it itself). */
  z.object({ kind: z.literal("FIND_CONTACTS"), company_id: z.uuid() }).strict(),
  /** CR-018 F3: read the conversation with one contact once (Reviewer or Admin; Autopilot queues it itself). */
  z.object({ kind: z.literal("CHECK_REPLY"), contact_id: z.uuid() }).strict(),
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
  /** Null for a FIND_CONTACTS task (it is about a company, not a person). */
  contact_id: z.string().min(1).nullable(),
  /** Reviewer and Admin only (the list is theirs). Never in a log or an audit row. Null for a FIND_CONTACTS task. */
  contact_name: z.string().nullable(),
  draft_id: z.string().nullable(),
  draft_version: z.number().int().min(1).nullable(),
  /** The person who queued it; null when there is none: the Autopilot (CR-018) queued a request or a message, or the server itself made a connection check. */
  queued_by: z.string().min(1).nullable(),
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
export const ClaimRequest = z.object({ rehearse: z.boolean().default(false), contact_verification: z.literal(true).optional() }).strict();
export type ClaimRequest = z.infer<typeof ClaimRequest>;

const Sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);
const ProfileUrlOut = z.string().regex(LINKEDIN_PROFILE_URL_RE).refine((u) => !LINKEDIN_PROFILE_SLUG_FORBIDDEN_RE.test(u), "Not a personal profile link");
const claimedBase = { task_id: z.string().min(1), profile_url: ProfileUrlOut, lease_expires_at: IsoDateTime };

/** CR-018 F2: most cards one people search returns, and the most job-title phrases it is given. */
export const LINKEDIN_FIND_MAX_CANDIDATES = 5;
export const LINKEDIN_FIND_MAX_TITLES = 6;
export const LINKEDIN_FIND_TITLE_MAX_CHARS = 60;
/** CR-018 F3: most of a contact's recent messages one conversation read returns, and the longest text of one (the same ceiling as a message we send). */
export const LINKEDIN_REPLY_MAX_MESSAGES = 5;
export const LINKEDIN_REPLY_TEXT_MAX_CHARS = 2000;
/** One people-search result card (named PersonCard because `Candidate` is a company candidate of Discover): exactly these three fields (decision A4: "name, headline, profile link, nothing else"). */
export const PersonCard = z
  .object({
    name: z.string().trim().min(1).max(LINKEDIN_CONTACT_NAME_MAX),
    headline: z.string().trim().max(220),
    profile_url: ProfileUrlOut,
  })
  .strict();
export type PersonCard = z.infer<typeof PersonCard>;
/** One message the contact wrote: its text, nothing else (no name, no time, no link: the server keeps its own time). Oldest first in a result. */
export const IncomingMessage = z.object({ text: z.string().trim().min(1).max(LINKEDIN_REPLY_TEXT_MAX_CHARS) }).strict();
export type IncomingMessage = z.infer<typeof IncomingMessage>;
const ProfileCheck = z.object({
  company_name: z.string().trim().min(1).max(200),
  title_keywords: z.array(z.string().trim().min(2).max(LINKEDIN_FIND_TITLE_MAX_CHARS)).min(1).max(LINKEDIN_FIND_MAX_TITLES),
}).strict();
export const ClaimedTask = z.discriminatedUnion("kind", [
  z.object({ ...claimedBase, kind: z.literal("CONNECT"), profile_check: ProfileCheck.optional() }),
  z.object({ ...claimedBase, kind: z.literal("CHECK_CONNECTION") }),
  /** `text` is the approved draft in its LinkedIn form; `text_hash` is its SHA-256 and the companion echoes it in the result. The contact's name is never sent. */
  z.object({ ...claimedBase, kind: z.literal("MESSAGE"), text: z.string().min(1).max(LINKEDIN_MESSAGE_MAX_CHARS), text_hash: Sha256Hex, profile_check: ProfileCheck.optional() }),
  /**
   * CR-018 F2. Search the people of the company named `company_name` (a business name, not personal data) for the job-title phrases in `title_keywords` (roles from the ICP,
   * never a person) and return at most `max_results` cards. The task carries no profile link: there is no contact yet.
   */
  z.object({
    task_id: z.string().min(1),
    lease_expires_at: IsoDateTime,
    kind: z.literal("FIND_CONTACTS"),
    company_name: z.string().trim().min(1).max(200),
    title_keywords: z.array(z.string().trim().min(2).max(LINKEDIN_FIND_TITLE_MAX_CHARS)).min(1).max(LINKEDIN_FIND_MAX_TITLES),
    max_results: z.literal(LINKEDIN_FIND_MAX_CANDIDATES),
  }),
  /** CR-018 F3. Open the conversation with the person at `profile_url` and return up to `max_messages` of THEIR most recent messages (not ours). */
  z.object({ ...claimedBase, kind: z.literal("CHECK_REPLY"), max_messages: z.literal(LINKEDIN_REPLY_MAX_MESSAGES) }),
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
/** CR-018 F2: FOUND carries 1 to 5 cards; NONE_FOUND means the page was fine and no person matched (or the company page was not found). */
export const FIND_RESULT_CODES = ["FOUND", "NONE_FOUND"] as const;
/** CR-018 F3: NEW_MESSAGES carries 1 to 5 texts; NO_NEW_MESSAGES means the thread exists and the contact wrote nothing; NO_THREAD means there is no conversation with this person yet. */
export const REPLY_RESULT_CODES = ["NEW_MESSAGES", "NO_NEW_MESSAGES", "NO_THREAD"] as const;
export const DONE_CODES_BY_KIND: Readonly<Record<TaskKind, readonly string[]>> = {
  CONNECT: CONNECT_RESULT_CODES,
  CHECK_CONNECTION: CHECK_RESULT_CODES,
  MESSAGE: MESSAGE_RESULT_CODES,
  FIND_CONTACTS: FIND_RESULT_CODES,
  CHECK_REPLY: REPLY_RESULT_CODES,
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
  /**
   * The message may or may not have gone out. The companion reports it when it pressed Send but could not confirm the message in the thread; the SERVER sets it
   * when the lease of a MESSAGE ran out with no result. A person looks at the conversation on LinkedIn and, if the message is there, marks the draft as sent
   * by hand. A MESSAGE is never claimed a second time (it could reach the person twice).
   */
  "DELIVERY_UNKNOWN",
] as const;
export const NeedsPersonCode = z.enum(NEEDS_PERSON_CODES);
export type NeedsPersonCode = z.infer<typeof NeedsPersonCode>;
/**
 * FAILED means "certainly nothing happened on LinkedIn". For a CONNECT or CHECK_CONNECTION the server accepts any of these codes (a repeat is harmless). For a
 * MESSAGE a TIMEOUT or UNEXPECTED_ERROR cannot prove that nothing was sent (the failure may come after the Send click), so the SERVER treats FAILED with
 * either code on a MESSAGE as DELIVERY_UNKNOWN (NEEDS_PERSON, the organization pauses, the draft is not queued again). The companion reports FAILED for a MESSAGE
 * only when it stopped BEFORE it pressed Send, and reports NEEDS_PERSON/DELIVERY_UNKNOWN itself once it pressed Send and cannot confirm the message. For a MESSAGE the one code the
 * server keeps as plain FAILED is LEASE_LOST: the companion noticed its lease had ended and stopped before Send (so the draft may be queued again). A lease that ran out with no
 * result at all is ended DELIVERY_UNKNOWN by the server itself.
 */
export const FAILURE_CODES = ["TIMEOUT", "UNEXPECTED_ERROR", "LEASE_LOST", "CONTACT_NOT_QUALIFIED"] as const;
export const FailureCode = z.enum(FAILURE_CODES);
export type FailureCode = z.infer<typeof FailureCode>;

/**
 * POST /api/companion/tasks/[id]/result. The server checks that the device holds the lease, that the code fits the task kind, and for a MESSAGE that `text_hash`
 * is the hash it sent. A rehearsal changes nothing. No free text and no page content ever travels in a result.
 */
export const CompanionResult = z.discriminatedUnion("outcome", [
  z
    .object({
      outcome: z.literal("DONE"),
      code: z.enum([...CONNECT_RESULT_CODES, ...CHECK_RESULT_CODES, ...MESSAGE_RESULT_CODES, ...FIND_RESULT_CODES, ...REPLY_RESULT_CODES]),
      text_hash: Sha256Hex.optional(),
      /** FIND_CONTACTS with FOUND only (see `doneShapeFitsKind`). */
      candidates: z.array(PersonCard).max(LINKEDIN_FIND_MAX_CANDIDATES).optional(),
      /** CHECK_REPLY with NEW_MESSAGES only (see `doneShapeFitsKind`). */
      messages: z.array(IncomingMessage).max(LINKEDIN_REPLY_MAX_MESSAGES).optional(),
    })
    .strict(),
  z.object({ outcome: z.literal("REHEARSED") }).strict(),
  z.object({ outcome: z.literal("NEEDS_PERSON"), code: NeedsPersonCode }).strict(),
  z.object({ outcome: z.literal("FAILED"), code: FailureCode }).strict(),
]);
export type CompanionResult = z.infer<typeof CompanionResult>;

/** True when a DONE code belongs to the task's kind. */
export function doneCodeFitsKind(kind: TaskKind, code: string): boolean {
  return DONE_CODES_BY_KIND[kind].includes(code);
}

/**
 * True when a DONE result carries exactly what its kind and code allow (CR-018): FIND_CONTACTS FOUND has 1 to 5 `candidates` and no `messages`; any other FIND code has none;
 * CHECK_REPLY NEW_MESSAGES has 1 to 5 `messages` and no `candidates`; any other CHECK_REPLY code has none; every other kind carries neither. The server refuses the result
 * (and writes a LINKEDIN_RESULT_REFUSED row with the reason code) when this is false.
 */
export function doneShapeFitsKind(kind: TaskKind, r: { code: string; candidates?: readonly unknown[]; messages?: readonly unknown[] }): boolean {
  const c = r.candidates?.length ?? 0;
  const m = r.messages?.length ?? 0;
  if (kind === "FIND_CONTACTS") return m === 0 && (r.code === "FOUND" ? c >= 1 && c <= LINKEDIN_FIND_MAX_CANDIDATES : c === 0);
  if (kind === "CHECK_REPLY") return c === 0 && (r.code === "NEW_MESSAGES" ? m >= 1 && m <= LINKEDIN_REPLY_MAX_MESSAGES : m === 0);
  return c === 0 && m === 0;
}

// ---------------------------------------------------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------------------------------------------------

/** GET /api/linkedin/usage: what the companion did today, this hour and this week against the limits; no names. */
export const LinkedinUsage = z.object({
  day: z.object({ connect: Count, message: Count, check: Count, search: Count, reply_check: Count }),
  hour: z.object({ connect: Count, message: Count, search: Count }),
  week: z.object({ connect: Count }),
  limits: LinkedinLimits,
  /** The earliest time the next task may be handed out, when a limit or the window is holding it back. */
  next_allowed_at: IsoDateTime.nullable(),
  tasks: z.object({ queued: Count, waiting: Count, claimed: Count, needs_person: Count }),
  contacts: z.object({ total: Count, connected: Count, pending: Count }),
});
export type LinkedinUsage = z.infer<typeof LinkedinUsage>;

/**
 * CR-016 phase E2, optional `linkedin` on GET /api/dashboard/summary: the companion's numbers for Home (numbers only, never a name). Companies are counted once
 * however many contacts they have. `requested_companies` = companies with a contact whose connection request went out (`last_request_at` set); `connected_companies`
 * = companies with a CONNECTED contact; `waiting_tasks` = tasks QUEUED or WAITING_FOR_CONNECTION; `needs_person_tasks` = tasks NEEDS_PERSON; `delivered_today` =
 * messages the companion delivered today in the settings time zone. The acceptance rate is computed in the UI (connected / requested, null when nothing was requested).
 * Present for every role that can open Home; absent in answers written before this phase.
 */
export const LinkedinHomeNumbers = z.object({
  enabled: z.boolean(),
  paused: z.boolean(),
  /** The kill switch is set (an Admin stopped the companion; it shows as "Stopped" on Home). Independent of `paused`. */
  kill_switch: z.boolean(),
  requested_companies: z.number().int().min(0),
  connected_companies: z.number().int().min(0),
  waiting_tasks: z.number().int().min(0),
  needs_person_tasks: z.number().int().min(0),
  delivered_today: z.number().int().min(0),
});
export type LinkedinHomeNumbers = z.infer<typeof LinkedinHomeNumbers>;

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
  /** A pending request, or a contact left UNKNOWN, ran past `request_expiry_days` (counts only when it is the housekeeping summary row). */
  "LINKEDIN_CONNECTION_EXPIRED",
  "LINKEDIN_CHECK_DONE",
  "LINKEDIN_MESSAGE_DELIVERED",
  /** A device with a valid token sent a result the server refused (not its task, wrong kind, wrong hash): ids and the reason code only. */
  "LINKEDIN_RESULT_REFUSED",
  /** Phase E4: a member was removed from the organization: counts of devices revoked and queued tasks cancelled only. */
  "LINKEDIN_MEMBER_OFFBOARDED",
  /** CR-018 F2: a people search finished: company id, how many cards came back, whether one was saved (counts only; never a name, headline or link). */
  "LINKEDIN_PEOPLE_SEARCHED",
  /** CR-018 F2: the server saved one found person as a contact (contact id and company id only). */
  "LINKEDIN_CONTACT_FOUND",
] as const;
export type LinkedinAuditAction = (typeof LINKEDIN_AUDIT_ACTIONS)[number];
