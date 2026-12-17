import { describe, expect, it, vi } from "vitest";
import { NEEDS_PERSON_CODES, type NeedsPersonCode } from "@/lib/contracts/linkedin";
import { NotificationItem } from "@/lib/contracts/notifications";
import {
  describeNotification,
  importCountsText,
  POLL_MIN_GAP_MS,
  startPolling,
  timeAgo,
  unreadLabel,
  withAllRead,
  withItemRead,
  type NotificationState,
  type PollerEnv,
} from "./shell-notifications";
import { NEEDS_PERSON_WORDS } from "./linkedin";

const NOW = new Date("2026-12-08T12:00:00.000Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const MIN = 60_000;
const HOUR = 60 * MIN;
const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

const base = (n: number, kind: NotificationItem["kind"], at: string, extra: Record<string, unknown> = {}) =>
  ({ key: `${kind}:${uuid(n)}`, at, read: false, actor: null, kind, ...extra }) as NotificationItem;

describe("how long ago, in the board's words", () => {
  it("12 min ago, 1 h ago, Yesterday, 2 days ago", () => {
    expect(timeAgo(ago(20_000), NOW)).toBe("Just now");
    expect(timeAgo(ago(12 * MIN), NOW)).toBe("12 min ago");
    expect(timeAgo(ago(59 * MIN + 59_000), NOW)).toBe("59 min ago");
    expect(timeAgo(ago(HOUR), NOW)).toBe("1 h ago");
    expect(timeAgo(ago(3 * HOUR + 30 * MIN), NOW)).toBe("3 h ago");
    expect(timeAgo(ago(26 * HOUR), NOW)).toBe("Yesterday");
    expect(timeAgo(ago(50 * HOUR), NOW)).toBe("2 days ago");
    expect(timeAgo(ago(29 * 24 * HOUR), NOW)).toBe("29 days ago");
  });

  it("an event a little in the future (clock difference) reads Just now; a bad date reads nothing", () => {
    expect(timeAgo(new Date(NOW.getTime() + 5000).toISOString(), NOW)).toBe("Just now");
    expect(timeAgo("not a date", NOW)).toBe("");
  });
});

describe("import counts in the Import board's words (W2)", () => {
  const counts = { total: 18, accepted: 14, rejected_invalid: 1, duplicate: 1, suppressed: 0, blocked_existing_client: 0, on_hold: 2 };

  it("14 accepted, 2 on hold, 1 duplicate, 1 rejected", () => {
    expect(importCountsText(counts)).toBe("14 accepted, 2 on hold, 1 duplicate, 1 rejected");
  });

  it("leaves out zeros, pluralises and names every kind", () => {
    expect(importCountsText({ total: 3, accepted: 3, rejected_invalid: 0, duplicate: 0, suppressed: 0, blocked_existing_client: 0, on_hold: 0 })).toBe("3 accepted");
    expect(importCountsText({ total: 9, accepted: 0, rejected_invalid: 2, duplicate: 3, suppressed: 2, blocked_existing_client: 2, on_hold: 0 })).toBe(
      "3 duplicates, 2 suppressed, 2 existing clients, 2 rejected",
    );
    expect(importCountsText({ total: 0, accepted: 0, rejected_invalid: 0, duplicate: 0, suppressed: 0, blocked_existing_client: 0, on_hold: 0 })).toBe("No rows were read");
  });
});

describe("each event becomes a sentence, a grey line and a link (the API sends facts only)", () => {
  it("research finished: the company, then its status as the Companies page names it", () => {
    const v = describeNotification(base(1, "research_finished", ago(HOUR), { company: { id: "c1", name: "Draycott Chilled Foods" }, run_id: uuid(1), outcome: "RESEARCHED" }), NOW);
    expect(v.sentence).toBe("Research finished for Draycott Chilled Foods");
    expect(v.parts).toEqual([{ text: "Research finished for " }, { text: "Draycott Chilled Foods", strong: true }]);
    expect(v.detail).toBe("Researched · 1 h ago");
    expect(v.href).toBe("/companies/c1");
    expect(v.icon).toBe("research");
    expect(v.unread).toBe(true);
  });

  it("uses the one name for each status, including Needs resolution", () => {
    const detail = (outcome: string) =>
      describeNotification(base(1, "research_finished", ago(2 * HOUR), { company: { id: "c", name: "X" }, run_id: uuid(1), outcome }), NOW).detail;
    expect(detail("NO_EVIDENCE")).toBe("No evidence · 2 h ago");
    expect(detail("NEEDS_RESOLUTION")).toBe("Needs resolution · 2 h ago");
    expect(detail("RESTRICTED")).toBe("Restricted · 2 h ago");
    expect(detail("UNREACHABLE")).toBe("Unreachable · 2 h ago");
    expect(detail("FAILED")).toBe("Failed · 2 h ago");
  });

  it("import finished: the file and the result words", () => {
    const v = describeNotification(
      base(2, "import_finished", ago(HOUR), {
        import_id: uuid(2),
        file_name: "trade-show-leads.csv",
        counts: { total: 18, accepted: 14, rejected_invalid: 1, duplicate: 1, suppressed: 0, blocked_existing_client: 0, on_hold: 2 },
      }),
      NOW,
    );
    expect(v.sentence).toBe("Import trade-show-leads.csv finished");
    expect(v.detail).toBe("14 accepted, 2 on hold, 1 duplicate, 1 rejected · 1 h ago");
    expect(v.href).toBe(`/import/${uuid(2)}`);
    expect(v.icon).toBe("import");
  });

  it("import finished without a file name still reads well", () => {
    const v = describeNotification(base(2, "import_finished", ago(HOUR), { import_id: uuid(2), file_name: null, counts: { total: 1, accepted: 1, rejected_invalid: 0, duplicate: 0, suppressed: 0, blocked_existing_client: 0, on_hold: 0 } }), NOW);
    expect(v.sentence).toBe("Import finished");
    expect(describeNotification(base(3, "import_failed", ago(HOUR), { import_id: uuid(3), file_name: null }), NOW).sentence).toBe("Import failed");
    expect(describeNotification(base(3, "import_failed", ago(HOUR), { import_id: uuid(3), file_name: "a.csv" }), NOW).sentence).toBe("Import a.csv failed");
  });

  it("Discover search finished: the shortlist size and 'ready to confirm'", () => {
    const v = describeNotification(base(4, "discovery_finished", ago(HOUR), { run_id: uuid(4), shortlisted: 22 }), NOW);
    expect(v.sentence).toBe("Discover search finished: 22 companies shortlisted");
    expect(v.parts[1]).toEqual({ text: "22 companies shortlisted", strong: true });
    expect(v.detail).toBe("Shortlist ready to confirm · 1 h ago");
    expect(v.href).toBe("/discover");
    expect(v.icon).toBe("discover");
    expect(describeNotification(base(4, "discovery_finished", ago(HOUR), { run_id: uuid(4), shortlisted: 1 }), NOW).sentence).toBe("Discover search finished: 1 company shortlisted");
  });

  it("holds name the person the way the Holds board does: you, a teammate, automatically", () => {
    const hold = (kind: "hold_placed" | "hold_released", actor: string | null) =>
      describeNotification(base(5, kind, ago(26 * HOUR), { company: { id: "c9", name: "Holtby Clinics" }, reason: "MANUAL", actor }), NOW);
    expect(hold("hold_placed", "teammate").sentence).toBe("Holtby Clinics was put on hold by a teammate");
    expect(hold("hold_placed", "teammate").detail).toBe("Yesterday");
    expect(hold("hold_placed", "you").sentence).toBe("Holtby Clinics was put on hold by you");
    expect(hold("hold_placed", "automatic").sentence).toBe("Holtby Clinics was put on hold automatically");
    expect(hold("hold_released", "you").sentence).toBe("Holtby Clinics was released from hold by you");
    expect(hold("hold_placed", "teammate").href).toBe("/companies/c9");
    expect(hold("hold_placed", "teammate").icon).toBe("hold");
  });

  it("offers selected for an ICP version", () => {
    const v = describeNotification(base(6, "offer_selected", ago(50 * HOUR), { icp_version: 4, offer_kinds: ["NO_BRAINER_A", "REGULAR"] }), NOW);
    expect(v.sentence).toBe("Offers selected for ICP version 4");
    expect(v.detail).toBe("2 days ago");
    expect(v.href).toBe("/offers");
    expect(describeNotification(base(6, "offer_selected", ago(HOUR), { icp_version: 4, offer_kinds: ["REGULAR"] }), NOW).sentence).toBe("Offer selected for ICP version 4");
  });

  describe("follow-up due (CR-015 phase B)", () => {
    const due = (extra: Record<string, unknown> = {}, at = "2026-12-07T00:00:00.000Z") =>
      base(12, "follow_up_due", at, { company: { id: "c12", name: "Harbour Cold Chain" }, outreach_id: uuid(12), channel: "email", follow_up_on: "2026-12-07", ...extra });

    it("names the company in bold, says where the message went and the date, and opens the Due list of the Outreach page", () => {
      const v = describeNotification(due(), NOW);
      expect(v.sentence).toBe("Follow-up due: Harbour Cold Chain");
      expect(v.parts).toEqual([{ text: "Follow-up due: " }, { text: "Harbour Cold Chain", strong: true }]);
      expect(v.detail).toBe("Email message, follow-up date 7 Dec 2026 · Yesterday");
      expect(v.href).toBe("/outreach?filter=due");
      expect(v.icon).toBe("follow_up");
      expect(v.key).toBe(`follow_up_due:${uuid(12)}`);
      expect(v.unread).toBe(true);
    });

    it("says LinkedIn for a LinkedIn message, and the time since the date arrived like every other row", () => {
      expect(describeNotification(due({ channel: "linkedin" }), NOW).detail).toBe("LinkedIn message, follow-up date 7 Dec 2026 · Yesterday");
      expect(describeNotification(due({ channel: "email", follow_up_on: "2026-12-08" }, "2026-12-08T00:00:00.000Z"), NOW).detail).toBe("Email message, follow-up date 8 Dec 2026 · 12 h ago");
      expect(describeNotification(due({ follow_up_on: "2026-11-30" }, "2026-11-30T00:00:00.000Z"), NOW).detail).toBe("Email message, follow-up date 30 Nov 2026 · 8 days ago");
    });

    it("the company name is plain text: a name that looks like markup stays in the text", () => {
      const v = describeNotification(due({ company: { id: "c12", name: "<img src=x onerror=alert(1)>" } }), NOW);
      expect(v.parts[1]).toEqual({ text: "<img src=x onerror=alert(1)>", strong: true });
      expect(v.href).toBe("/outreach?filter=due"); // the link never contains the name
    });

    it("a read item reads as read", () => {
      expect(describeNotification({ ...due(), read: true } as NotificationItem, NOW).unread).toBe(false);
    });

    it("is a valid contract item, and the key must end with the message id", () => {
      expect(NotificationItem.safeParse(due()).success).toBe(true);
      expect(NotificationItem.safeParse(due({ outreach_id: uuid(99) })).success).toBe(false);
    });

    it("the new words have no em dash or en dash", () => {
      for (const channel of ["email", "linkedin"]) {
        const v = describeNotification(due({ channel }), NOW);
        expect(`${v.sentence} ${v.detail}`).not.toMatch(/[\u2014\u2013]/);
      }
    });
  });

  it("failed and confirmed searches follow the same pattern", () => {
    expect(describeNotification(base(7, "discovery_failed", ago(HOUR), { run_id: uuid(7) }), NOW).sentence).toBe("Discover search failed");
    expect(describeNotification(base(8, "discovery_confirmed", ago(HOUR), { run_id: uuid(8), shortlisted: 18 }), NOW).sentence).toBe("Discover shortlist confirmed: 18 companies");
  });

  it("names are text: a name that looks like markup stays in the text", () => {
    const v = describeNotification(base(1, "research_finished", ago(HOUR), { company: { id: "c1", name: "<img src=x onerror=alert(1)>" }, run_id: uuid(1), outcome: "RESEARCHED" }), NOW);
    expect(v.parts[1]).toEqual({ text: "<img src=x onerror=alert(1)>", strong: true });
  });

  it("shows a read row as read", () => {
    const v = describeNotification({ ...base(1, "research_finished", ago(HOUR), { company: { id: "c1", name: "A" }, run_id: uuid(1), outcome: "RESEARCHED" }), read: true } as NotificationItem, NOW);
    expect(v.unread).toBe(false);
  });

  it("every sample item above is a valid contract item (the words are built from real shapes)", () => {
    const item = base(1, "research_finished", ago(HOUR), { company: { id: "c1", name: "A" }, run_id: uuid(1), outcome: "RESEARCHED" });
    expect(NotificationItem.safeParse(item).success).toBe(true);
  });

  it("the bell's words: 'Notifications, 3 unread' comes from the unread label", () => {
    expect(unreadLabel(3)).toBe("3 unread");
  });
});

describe("the LinkedIn companion in the bell (CR-016 phase E2)", () => {
  const stopped = (code: NeedsPersonCode, extra: Record<string, unknown> = {}) =>
    base(21, "linkedin_needs_person", ago(12 * MIN), { company: { id: "c21", name: "Brightfield Packaging" }, task_id: uuid(21), task_kind: "MESSAGE", code, ...extra });
  const accepted = (extra: Record<string, unknown> = {}) => base(22, "linkedin_connection_accepted", ago(2 * HOUR), { company: { id: "c22", name: "Marlow Dairy" }, contact_id: uuid(22), ...extra });

  it("a stopped task names the company and says a person is needed, with the reason for the code and when", () => {
    const v = describeNotification(stopped("LOGIN_NEEDED"), NOW);
    expect(v.sentence).toBe("The LinkedIn companion stopped at Brightfield Packaging: a person is needed");
    expect(v.parts[1]).toEqual({ text: "Brightfield Packaging", strong: true });
    expect(v.detail).toBe(`${NEEDS_PERSON_WORDS.LOGIN_NEEDED.bell} · 12 min ago`);
    expect(v.icon).toBe("linkedin_needs_person");
    expect(v.unread).toBe(true);
  });

  it("it links to the finished tasks of the queue, never to a person", () => {
    const v = describeNotification(stopped("CHALLENGE_SHOWN"), NOW);
    expect(v.href).toBe("/linkedin?state=finished");
  });

  it("every code has its own words in the bell, and a delivery that is not certain says so", () => {
    const seen = new Set<string>();
    for (const code of NEEDS_PERSON_CODES) {
      const v = describeNotification(stopped(code), NOW);
      expect(NotificationItem.safeParse(stopped(code)).success, code).toBe(true);
      expect(v.detail, code).toContain(NEEDS_PERSON_WORDS[code].bell);
      seen.add(v.detail);
    }
    expect(seen.size).toBe(NEEDS_PERSON_CODES.length);
    expect(describeNotification(stopped("DELIVERY_UNKNOWN"), NOW).detail).toMatch(/may or may not|not sure|unknown|cannot tell/i);
  });

  it("an accepted request names the company only and links to the contacts of that company", () => {
    const v = describeNotification(accepted(), NOW);
    expect(v.sentence).toBe("A contact accepted your request at Marlow Dairy");
    expect(v.parts[1]).toEqual({ text: "Marlow Dairy", strong: true });
    expect(v.detail).toBe("2 h ago");
    expect(v.icon).toBe("linkedin_accepted");
    expect(v.href).toBe("/companies/c22#linkedin-contacts");
  });

  it("no name of a person and no profile link is in the words (every role reads the bell)", () => {
    for (const item of [stopped("LOGIN_NEEDED"), accepted()]) {
      const v = describeNotification(item, NOW);
      expect(JSON.stringify(v)).not.toMatch(/https?:|linkedin\.com|@/);
    }
    // the contract has no field for a contact's name or link, so the item cannot carry one
    expect(NotificationItem.safeParse(accepted({ contact_name: "Maya Okafor" })).success).toBe(true); // unknown keys are dropped, not shown
    expect(JSON.stringify(describeNotification(accepted({ contact_name: "Maya Okafor" }), NOW))).not.toContain("Maya");
  });

  it("the company name is plain text: a name that looks like markup stays in the text and out of the link", () => {
    const name = "<img src=x onerror=alert(1)>";
    for (const item of [stopped("LOGIN_NEEDED", { company: { id: "c21", name } }), accepted({ company: { id: "c22", name } })]) {
      const v = describeNotification(item, NOW);
      expect(v.parts[1]).toEqual({ text: name, strong: true });
      expect(v.href).not.toContain("img");
    }
  });

  it("the key must end with the id of the task or of the contact", () => {
    expect(NotificationItem.safeParse(stopped("LOGIN_NEEDED", { task_id: uuid(99) })).success).toBe(false);
    expect(NotificationItem.safeParse(accepted({ contact_id: uuid(99) })).success).toBe(false);
  });

  it("the new words have no em dash or en dash", () => {
    for (const item of [...NEEDS_PERSON_CODES.map((c) => stopped(c)), accepted()]) {
      const v = describeNotification(item, NOW);
      expect(`${v.sentence} ${v.detail}`).not.toMatch(/[\u2014\u2013]/);
    }
  });
});

describe("local read state (the screen changes before the server answers)", () => {
  const item = (n: number, read: boolean) => base(n, "discovery_failed", ago(n * MIN), { run_id: uuid(n), read });
  const state: NotificationState = { items: [item(1, false), item(2, false), item(3, true)], unread: 2 };

  it("marking one unread event read takes one off the number", () => {
    const next = withItemRead(state, state.items[0].key);
    expect(next.unread).toBe(1);
    expect(next.items.map((i) => i.read)).toEqual([true, false, true]);
  });

  it("marking a read or unknown event changes nothing (the same object comes back)", () => {
    expect(withItemRead(state, state.items[2].key)).toBe(state);
    expect(withItemRead(state, `discovery_failed:${uuid(99)}`)).toBe(state);
  });

  it("mark all as read clears the number and every row; doing it twice changes nothing", () => {
    const next = withAllRead(state);
    expect(next.unread).toBe(0);
    expect(next.items.every((i) => i.read)).toBe(true);
    expect(withAllRead(next)).toBe(next);
  });

  it("the number never goes below zero", () => {
    expect(withItemRead({ items: [item(1, false)], unread: 0 }, item(1, false).key).unread).toBe(0);
  });
});

describe("polling: every 60 s and when the tab or window gets focus, never while the tab is hidden", () => {
  function fakeEnv(startHidden = false) {
    let now = 1_000_000;
    let hidden = startHidden;
    let nextId = 1;
    const timers = new Map<number, { fn: () => void; ms: number; at: number }>();
    const visibilityListeners = new Set<() => void>();
    const focusListeners = new Set<() => void>();
    const env: PollerEnv = {
      setInterval: (fn, ms) => {
        const id = nextId++;
        timers.set(id, { fn, ms, at: now + ms });
        return id;
      },
      clearInterval: (id) => void timers.delete(id as number),
      now: () => now,
      isHidden: () => hidden,
      onVisibilityChange: (cb) => {
        visibilityListeners.add(cb);
        return () => visibilityListeners.delete(cb);
      },
      onFocus: (cb) => {
        focusListeners.add(cb);
        return () => focusListeners.delete(cb);
      },
    };
    return {
      env,
      advance(ms: number) {
        const end = now + ms;
        for (;;) {
          const due = [...timers.values()].filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
          if (!due) break;
          now = due.at;
          due.at += due.ms;
          due.fn();
        }
        now = end;
      },
      setHidden(h: boolean) {
        hidden = h;
        visibilityListeners.forEach((cb) => cb());
      },
      focus: () => focusListeners.forEach((cb) => cb()),
      timerCount: () => timers.size,
      listenerCount: () => visibilityListeners.size + focusListeners.size,
    };
  }

  it("checks every 60 seconds and does not check at the start (the first load is the caller's)", () => {
    const check = vi.fn();
    const f = fakeEnv();
    startPolling(check, f.env);
    expect(check).not.toHaveBeenCalled();
    f.advance(59_000);
    expect(check).not.toHaveBeenCalled();
    f.advance(1_000);
    expect(check).toHaveBeenCalledTimes(1);
    f.advance(120_000);
    expect(check).toHaveBeenCalledTimes(3);
  });

  it("does not check while the tab is hidden, and checks at once when it is shown again", () => {
    const check = vi.fn();
    const f = fakeEnv();
    startPolling(check, f.env);
    f.advance(30_000);
    f.setHidden(true);
    expect(f.timerCount()).toBe(0); // the timer is off
    f.advance(10 * 60_000);
    expect(check).not.toHaveBeenCalled();
    f.setHidden(false);
    expect(check).toHaveBeenCalledTimes(1);
    f.advance(60_000); // the 60 s count starts again from the moment it was shown
    expect(check).toHaveBeenCalledTimes(2);
  });

  it("starts without a timer when the tab is already hidden", () => {
    const check = vi.fn();
    const f = fakeEnv(true);
    startPolling(check, f.env);
    expect(f.timerCount()).toBe(0);
    f.advance(5 * 60_000);
    expect(check).not.toHaveBeenCalled();
    f.setHidden(false);
    expect(check).toHaveBeenCalledTimes(1);
  });

  it("checks when the window gets focus, but not twice for focus and visibility together", () => {
    const check = vi.fn();
    const f = fakeEnv();
    startPolling(check, f.env);
    f.advance(20_000);
    f.focus();
    expect(check).toHaveBeenCalledTimes(1);
    f.setHidden(false); // fires right after focus in a real browser
    expect(check).toHaveBeenCalledTimes(1);
    f.advance(POLL_MIN_GAP_MS);
    f.focus();
    expect(check).toHaveBeenCalledTimes(2);
  });

  it("ignores focus while hidden", () => {
    const check = vi.fn();
    const f = fakeEnv(true);
    startPolling(check, f.env);
    f.focus();
    expect(check).not.toHaveBeenCalled();
  });

  it("stop removes the timer and the listeners", () => {
    const check = vi.fn();
    const f = fakeEnv();
    const stop = startPolling(check, f.env);
    stop();
    expect(f.timerCount()).toBe(0);
    expect(f.listenerCount()).toBe(0);
    f.advance(5 * 60_000);
    f.focus();
    expect(check).not.toHaveBeenCalled();
  });
});
