/**
 * Pure helpers of the notifications bell (CR-012 App frame board row 8, kickoff decisions 3 and 4). No React here.
 *
 * The API sends facts only (kind, key, at, read, actor, subject); the app writes every sentence and link here, in the
 * board's words. Names (companies, files) are plain text: the caller renders them as text, never as markup.
 *
 *   "Research finished for <b>Draycott Chilled Foods</b>"            Researched · 1 h ago          -> the company page
 *   "Import <b>trade-show-leads.csv</b> finished"                    14 accepted, 2 on hold, … · 1 h ago -> the import
 *   "Discover search finished: <b>22 companies shortlisted</b>"      Shortlist ready to confirm · 1 h ago -> Discover
 *   "Follow-up due: <b>Harbour Cold Chain</b>"                       Email message, follow-up date 14 Dec 2026 · Yesterday -> Outreach, Due filter
 *   "The LinkedIn companion stopped at <b>Kestrel Freight</b>: a person is needed"   the fixed code in words · 2 h ago -> the LinkedIn queue (CR-016 phase E2)
 *   "A contact accepted your request at <b>Brightfield Packaging</b>"                1 d ago -> the company page (CR-016 phase E2; never the contact's name)
 *   "<b>Brightfield Packaging</b> replied and needs you"                             the first reason in words · 3 h ago -> the Replies page (CR-018 F3/F4; never the reply text or a name)
 *   "A meeting was booked with <b>Brightfield Packaging</b>"                         2 h ago -> the company page (CR-018 F4)
 *
 * Words the boards do not draw (a failed search, a confirmed shortlist, a failed import, a released hold, a search with
 * nothing shortlisted) follow the same pattern and are listed in the builder's report as open questions.
 */
import type { ImportCounts } from "@/lib/contracts/company";
import type { NotificationItem, NotificationKind } from "@/lib/contracts/notifications";
import { NOTIFICATION_POLL_SECONDS } from "@/lib/contracts/notifications";
import { HAND_OVER_WORDS } from "@/lib/contracts/replies";
import type { ActorKind } from "@/lib/contracts/status";
import { STATUS_INFO } from "@/components/ui/StatusBadge";
import { longDay } from "./date-range";
import { linkedinContactsHref, linkedinQueueHref, NEEDS_PERSON_WORDS } from "./linkedin";
import { channelWords, outreachHref } from "./outreach";
import { REPLIES_HREF } from "./replies";

/**
 * Which icon a row shows (the shell maps these to lucide icons: research flask, import file, Discover magnifier, hold, offer tag, follow-up calendar, and for the LinkedIn companion a
 * helping hand when a person is needed and a handshake when a contact accepted; CR-018: a speech bubble for a reply that needs a person and a calendar tick for a booked meeting).
 */
export type NotificationIconKey = "research" | "import" | "discover" | "hold" | "offer" | "follow_up" | "linkedin_needs_person" | "linkedin_accepted" | "reply" | "meeting";

const ICON: Record<NotificationKind, NotificationIconKey> = {
  research_finished: "research",
  discovery_finished: "discover",
  discovery_failed: "discover",
  discovery_confirmed: "discover",
  import_finished: "import",
  import_failed: "import",
  hold_placed: "hold",
  hold_released: "hold",
  offer_selected: "offer",
  follow_up_due: "follow_up",
  linkedin_needs_person: "linkedin_needs_person",
  linkedin_connection_accepted: "linkedin_accepted",
  reply_needs_you: "reply",
  meeting_booked: "meeting",
};

/** A piece of the sentence: plain text, or a name shown in bold. */
export interface SentencePart {
  text: string;
  strong?: boolean;
}

export interface NotificationView {
  key: string;
  icon: NotificationIconKey;
  parts: SentencePart[];
  /** The sentence as plain text (for the accessible name and tests). */
  sentence: string;
  /** The grey line under it: the facts, then how long ago ("Researched · 1 h ago"). */
  detail: string;
  href: string;
  unread: boolean;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * How long ago, in the board's words: "12 min ago", "1 h ago", "Yesterday", "2 days ago". `now` is the server's clock
 * (`as_of` of the list), so the words do not depend on the browser's clock. A time in the future reads "Just now".
 */
export function timeAgo(at: string, now: Date): string {
  const t = new Date(at).getTime();
  if (Number.isNaN(t)) return "";
  const diff = now.getTime() - t;
  if (diff < MINUTE) return "Just now";
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)} min ago`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)} h ago`;
  const days = Math.floor(diff / DAY);
  return days === 1 ? "Yesterday" : `${days} days ago`;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The import result in the Import board's words (W2: the badge words everywhere): "14 accepted, 2 on hold, 1 duplicate,
 * 1 rejected". Zero counts are left out. 14 accepted + 2 on hold are the 16 companies Home and Companies count as added.
 */
export function importCountsText(c: ImportCounts): string {
  const parts = [
    c.accepted > 0 ? `${c.accepted} accepted` : "",
    c.on_hold > 0 ? `${c.on_hold} on hold` : "",
    c.duplicate > 0 ? `${c.duplicate} duplicate${c.duplicate === 1 ? "" : "s"}` : "",
    c.suppressed > 0 ? `${c.suppressed} suppressed` : "",
    c.blocked_existing_client > 0 ? `${c.blocked_existing_client} existing client${c.blocked_existing_client === 1 ? "" : "s"}` : "",
    c.rejected_invalid > 0 ? `${c.rejected_invalid} rejected` : "",
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : "No rows were read";
}

/** " by you", " by a teammate", " automatically" (the same three words as the Holds board). */
function byWords(actor: ActorKind | null): string {
  if (actor === "you") return " by you";
  if (actor === "teammate") return " by a teammate";
  if (actor === "automatic") return " automatically";
  return "";
}

const companyHref = (id: string) => `/companies/${encodeURIComponent(id)}`;
const importHref = (id: string) => `/import/${encodeURIComponent(id)}`;

const joinDetail = (facts: string, ago: string) => [facts, ago].filter(Boolean).join(" · ");

/** The grey line of a reply that needs a person: the first reason in the contract's words, and how many more there are. */
function handOverBell(reasons: readonly (keyof typeof HAND_OVER_WORDS)[]): string {
  const first = reasons[0] ? HAND_OVER_WORDS[reasons[0]] : "";
  return reasons.length > 1 ? `${first} And ${reasons.length - 1} more.` : first;
}

/** The sentence, grey line and link of one event. */
export function describeNotification(item: NotificationItem, now: Date): NotificationView {
  const ago = timeAgo(item.at, now);
  let parts: SentencePart[];
  let detail: string;
  let href: string;

  switch (item.kind) {
    case "research_finished":
      parts = [{ text: "Research finished for " }, { text: item.company.name, strong: true }];
      detail = joinDetail(STATUS_INFO[item.outcome].label, ago);
      href = companyHref(item.company.id);
      break;
    case "discovery_finished":
      parts = [{ text: "Discover search finished: " }, { text: `${plural(item.shortlisted, "company", "companies")} shortlisted`, strong: true }];
      detail = joinDetail(item.shortlisted > 0 ? "Shortlist ready to confirm" : "Nothing to confirm", ago);
      href = "/discover";
      break;
    case "discovery_failed":
      parts = [{ text: "Discover search failed" }];
      detail = ago;
      href = "/discover";
      break;
    case "discovery_confirmed":
      parts = [{ text: "Discover shortlist confirmed: " }, { text: plural(item.shortlisted, "company", "companies"), strong: true }];
      detail = ago;
      href = "/discover";
      break;
    case "import_finished":
      parts = item.file_name ? [{ text: "Import " }, { text: item.file_name, strong: true }, { text: " finished" }] : [{ text: "Import finished" }];
      detail = joinDetail(importCountsText(item.counts), ago);
      href = importHref(item.import_id);
      break;
    case "import_failed":
      parts = item.file_name ? [{ text: "Import " }, { text: item.file_name, strong: true }, { text: " failed" }] : [{ text: "Import failed" }];
      detail = ago;
      href = importHref(item.import_id);
      break;
    case "hold_placed":
      parts = [{ text: item.company.name, strong: true }, { text: ` was put on hold${byWords(item.actor)}` }];
      detail = ago;
      href = companyHref(item.company.id);
      break;
    case "hold_released":
      parts = [{ text: item.company.name, strong: true }, { text: ` was released from hold${byWords(item.actor)}` }];
      detail = ago;
      href = companyHref(item.company.id);
      break;
    case "offer_selected":
      parts = [{ text: `${item.offer_kinds.length === 1 ? "Offer" : "Offers"} selected for ICP version ${item.icp_version}` }];
      detail = ago;
      href = "/offers";
      break;
    case "follow_up_due":
      // Facts only: the company, where the message went and the date. Reminders only; nothing is sent. The name is plain text.
      parts = [{ text: "Follow-up due: " }, { text: item.company.name, strong: true }];
      detail = joinDetail(`${channelWords(item.channel)} message, follow-up date ${longDay(item.follow_up_on)}`, ago);
      href = outreachHref("due");
      break;
    case "linkedin_needs_person":
      // Facts only, and never a contact's name or link (every role reads the bell). The fixed code is explained in words; the queue says more. The company name is plain text.
      parts = [{ text: "The LinkedIn companion stopped at " }, { text: item.company.name, strong: true }, { text: ": a person is needed" }];
      detail = joinDetail(NEEDS_PERSON_WORDS[item.code].bell, ago);
      href = linkedinQueueHref("finished");
      break;
    case "linkedin_connection_accepted":
      parts = [{ text: "A contact accepted your request at " }, { text: item.company.name, strong: true }];
      detail = ago;
      href = linkedinContactsHref(item.company.id);
      break;
    case "reply_needs_you":
      // CR-018: the company and the first hand-over reason in words. Never the reply text, a contact's name or a link (every role reads the bell). The company name is plain text.
      parts = [{ text: item.company.name, strong: true }, { text: " replied and needs you" }];
      detail = joinDetail(handOverBell(item.reasons), ago);
      href = REPLIES_HREF;
      break;
    case "meeting_booked":
      parts = [{ text: "A meeting was booked with " }, { text: item.company.name, strong: true }];
      detail = ago;
      href = companyHref(item.company.id);
      break;
  }

  return { key: item.key, icon: ICON[item.kind], parts, sentence: parts.map((p) => p.text).join(""), detail, href, unread: !item.read };
}

/** The bell's accessible name pieces: label "Notifications" and, when something is unread, "3 unread". */
export function unreadLabel(count: number): string {
  return `${count} unread`;
}

// ---- local read state (optimistic updates; the server answer then replaces the number) ----

export interface NotificationState {
  items: NotificationItem[];
  unread: number;
}

/** Marks one event read in the list and takes one off the number (only if it was unread). */
export function withItemRead(state: NotificationState, key: string): NotificationState {
  const item = state.items.find((i) => i.key === key);
  if (!item || item.read) return state;
  return { items: state.items.map((i) => (i.key === key ? { ...i, read: true } : i)), unread: Math.max(0, state.unread - 1) };
}

/** Marks every event in the list read and clears the number. */
export function withAllRead(state: NotificationState): NotificationState {
  if (state.unread === 0 && state.items.every((i) => i.read)) return state;
  return { items: state.items.map((i) => (i.read ? i : { ...i, read: true })), unread: 0 };
}

// ---- polling: every 60 s and when the tab or window gets focus, never while the tab is hidden ----

export const NOTIFICATION_POLL_MS = NOTIFICATION_POLL_SECONDS * 1000;
/** Two triggers closer than this (focus and visibility fire together) are one check. */
export const POLL_MIN_GAP_MS = 1000;

export interface PollerEnv {
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(id: unknown): void;
  now(): number;
  isHidden(): boolean;
  /** Calls back when the tab is shown or hidden. Returns the unsubscribe function. */
  onVisibilityChange(cb: () => void): () => void;
  /** Calls back when the window gets focus. Returns the unsubscribe function. */
  onFocus(cb: () => void): () => void;
}

/**
 * Runs `check` every `intervalMs` while the tab is visible, and once more when the tab becomes visible or the window gets
 * focus (the timer then starts again from that moment). While the tab is hidden the timer is off. `start` does not run a
 * check itself: the first load is the caller's. Returns `stop`.
 */
export function startPolling(check: () => void, env: PollerEnv, intervalMs: number = NOTIFICATION_POLL_MS): () => void {
  let timer: unknown = null;
  let last = Number.NEGATIVE_INFINITY;

  const run = () => {
    last = env.now();
    check();
  };
  const arm = () => {
    if (timer !== null) env.clearInterval(timer);
    timer = env.isHidden() ? null : env.setInterval(() => (env.isHidden() ? undefined : run()), intervalMs);
  };
  const trigger = () => {
    if (env.isHidden()) {
      arm(); // hides: timer off
      return;
    }
    if (env.now() - last >= POLL_MIN_GAP_MS) run();
    arm();
  };

  arm();
  const offVisibility = env.onVisibilityChange(trigger);
  const offFocus = env.onFocus(trigger);
  return () => {
    if (timer !== null) env.clearInterval(timer);
    timer = null;
    offVisibility();
    offFocus();
  };
}

/** The real browser's environment for `startPolling`. */
export function browserPollerEnv(): PollerEnv {
  return {
    setInterval: (fn, ms) => window.setInterval(fn, ms),
    clearInterval: (id) => window.clearInterval(id as number),
    now: () => Date.now(),
    isHidden: () => document.visibilityState === "hidden",
    onVisibilityChange: (cb) => {
      document.addEventListener("visibilitychange", cb);
      return () => document.removeEventListener("visibilitychange", cb);
    },
    onFocus: (cb) => {
      window.addEventListener("focus", cb);
      return () => window.removeEventListener("focus", cb);
    },
  };
}
