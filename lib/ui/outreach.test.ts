import { describe, expect, it } from "vitest";
import {
  OUTREACH_CHANNEL_LABEL,
  OUTREACH_FOLLOW_UP_AFTER_OUTCOME_MESSAGE,
  OUTREACH_FOLLOW_UP_DATE_MESSAGE,
  OUTREACH_FOLLOW_UP_MAX_DAYS,
  OUTREACH_FOLLOW_UP_QUICK_PICKS,
  OUTREACH_NOTHING_SENT_NOTE,
  OUTREACH_OUTCOME_LABEL,
  OUTREACH_SENT_DATE_MESSAGE,
  OutreachMessageView,
  linkedinCompanySearchUrl,
  replyRate,
  type OutreachList,
  type OutreachNumbers,
} from "@/lib/contracts/outreach";
import {
  CHOOSE_CHANNEL_MESSAGE,
  COMPANY_NOTE_INFO,
  FOLLOW_UP_REMINDER_NOTE,
  FOLLOW_UP_VIEWER_TEXT,
  MARK_SENT_VIEWER_TEXT,
  NO_REMINDER_LABEL,
  PICK_A_DATE_LABEL,
  PICK_FOLLOW_UP_DATE_MESSAGE,
  OUTCOME_CHOICES,
  OUTCOME_INFO,
  OUTREACH_CARDS,
  OUTREACH_FILTER_VIEW,
  applySaved,
  channelWords,
  checkFollowUpDate,
  checkMarkSent,
  emptyWords,
  followUpBounds,
  followUpChoices,
  followUpDateFor,
  followUpEditChoices,
  followUpMode,
  followUpQuickPicks,
  followUpText,
  fromChoice,
  markedByWords,
  outcomeWords,
  outreachCardNote,
  outreachCardValue,
  outreachHref,
  outreachPanelMode,
  parseOutreachFilter,
  rateText,
  sentDateBounds,
  sentLine,
  toChoice,
} from "./outreach";

const message = (over: Partial<OutreachMessageView> = {}): OutreachMessageView => ({
  id: "m1",
  draft_id: "d1",
  company_id: "c1",
  company_name: "Northwind Logistics",
  domain: "northwind.example",
  country: "GB",
  channel: "email",
  sent_on: "2026-12-12",
  sent_by_you: true,
  outcome: null,
  outcome_at: null,
  follow_up_on: null,
  follow_up_due: false,
  company_note: null,
  can_update: true,
  created_at: "2026-12-12T09:00:00.000Z",
  ...over,
});

describe("outcomes: the five choices of the selector", () => {
  it("are None yet, Replied, Meeting booked, No reply and Bounced, in that order", () => {
    expect(OUTCOME_CHOICES.map((c) => c.label)).toEqual(["None yet", "Replied", "Meeting booked", "No reply", "Bounced"]);
    expect(OUTCOME_CHOICES.map((c) => c.value)).toEqual(["", "REPLIED", "MEETING", "NO_REPLY", "BOUNCED"]);
  });

  it("use the contract's labels, never their own", () => {
    for (const c of OUTCOME_CHOICES.slice(1)) expect(c.label).toBe(OUTREACH_OUTCOME_LABEL[c.value as keyof typeof OUTREACH_OUTCOME_LABEL]);
  });

  it("a select value maps back to the contract's outcome: empty is null, anything unknown is refused", () => {
    expect(fromChoice("")).toBeNull();
    expect(fromChoice("MEETING")).toBe("MEETING");
    expect(fromChoice("meeting")).toBeUndefined();
    expect(fromChoice("SENT")).toBeUndefined();
    expect(toChoice(null)).toBe("");
    expect(toChoice("BOUNCED")).toBe("BOUNCED");
  });

  it("every choice has plain words for the read-only chip, and bounced is not shown as good news", () => {
    for (const c of OUTCOME_CHOICES) {
      expect(OUTCOME_INFO[c.value].label.length).toBeGreaterThan(0);
      expect(OUTCOME_INFO[c.value].description.length).toBeGreaterThan(0);
    }
    expect(OUTCOME_INFO[""].label).toBe("Waiting for outcome");
    expect(OUTCOME_INFO.REPLIED.tone).toBe("success");
    expect(OUTCOME_INFO.BOUNCED.tone).toBe("warning");
    expect(outcomeWords(null)).toBe("None yet");
    expect(outcomeWords("NO_REPLY")).toBe("No reply");
  });
});

describe("words for a sent message", () => {
  it("the calm line names the date and the channel", () => {
    expect(sentLine({ sent_on: "2026-12-12", channel: "email" })).toBe("Marked as sent on 12 Dec 2026 by email");
    expect(sentLine({ sent_on: "2026-01-05", channel: "linkedin" })).toBe("Marked as sent on 5 Jan 2026 by LinkedIn");
  });

  it("channel words follow the contract", () => {
    expect(channelWords("email")).toBe(OUTREACH_CHANNEL_LABEL.email);
    expect(channelWords("linkedin")).toBe("LinkedIn");
  });

  it("says who marked it without a name", () => {
    expect(markedByWords({ sent_by_you: true })).toBe("You marked this message as sent.");
    expect(markedByWords({ sent_by_you: false })).toBe("Someone on your team marked this message as sent.");
  });

  it("the follow-up date is text, or nothing", () => {
    expect(followUpText({ follow_up_on: "2026-12-19" })).toBe("19 Dec 2026");
    expect(followUpText({ follow_up_on: null })).toBeNull();
  });

  it("a company note has a label and a sentence for each of the three states, and none claims the message was blocked", () => {
    expect(Object.keys(COMPANY_NOTE_INFO).sort()).toEqual(["BLOCKED_EXISTING_CLIENT", "ON_HOLD", "SUPPRESSED"]);
    for (const n of Object.values(COMPANY_NOTE_INFO)) {
      expect(n.label.length).toBeGreaterThan(0);
      expect(n.description).toContain("You can still record an outcome");
    }
  });

  it("new copy has no em dash and no jargon", () => {
    const words = [
      ...OUTCOME_CHOICES.map((c) => c.label),
      ...Object.values(OUTCOME_INFO).flatMap((i) => [i.label, i.description]),
      ...Object.values(COMPANY_NOTE_INFO).flatMap((i) => [i.label, i.description]),
      CHOOSE_CHANNEL_MESSAGE,
      MARK_SENT_VIEWER_TEXT,
      emptyWords("all", false).body,
      emptyWords("due", true).body,
      ...OUTREACH_CARDS.map((c) => outreachCardNote(c.key, { leads_total: 1, contacted: 1, replied: 1, meetings: 1, follow_ups_due: 1 })),
    ].join(" ");
    expect(words).not.toContain("—");
    expect(words).not.toMatch(/\b(KPI|payload|webhook|API|CRM funnel|conversion)\b/i);
  });
});

describe("the filters of the Outreach page", () => {
  it("are All, Waiting for outcome and Due", () => {
    expect(OUTREACH_FILTER_VIEW.map((f) => f.label)).toEqual(["All", "Waiting for outcome", "Due"]);
    expect(OUTREACH_FILTER_VIEW.map((f) => f.value)).toEqual(["all", "no_outcome", "due"]);
  });

  it("read the page address: anything unknown is All", () => {
    expect(parseOutreachFilter("due")).toBe("due");
    expect(parseOutreachFilter("no_outcome")).toBe("no_outcome");
    expect(parseOutreachFilter("all")).toBe("all");
    expect(parseOutreachFilter(null)).toBe("all");
    expect(parseOutreachFilter("DUE")).toBe("all");
    expect(parseOutreachFilter("<script>")).toBe("all");
  });

  it("build the address Home links to", () => {
    expect(outreachHref("all")).toBe("/outreach");
    expect(outreachHref("due")).toBe("/outreach?filter=due");
    expect(outreachHref("no_outcome")).toBe("/outreach?filter=no_outcome");
  });

  it("empty lists say what to do in plain words", () => {
    expect(emptyWords("all", false).title).toBe("No sent messages yet");
    expect(emptyWords("all", false).body).toContain("Mark as sent");
    expect(emptyWords("no_outcome", true).title).toBe("No message is waiting for an outcome");
    expect(emptyWords("due", true).title).toBe("No follow-up is due");
    // With nothing sent at all, a filter is not blamed: the first words are the same whatever the filter.
    expect(emptyWords("due", false)).toEqual(emptyWords("all", false));
  });
});

describe("applySaved keeps the counts true when an outcome changes", () => {
  const list = (items: OutreachMessageView[], counts: OutreachList["counts"]): OutreachList => ({ items, counts });

  it("setting an outcome takes the message out of Waiting and out of Due", () => {
    const due = message({ id: "a", follow_up_on: "2026-12-14", follow_up_due: true });
    const other = message({ id: "b" });
    const before = list([due, other], { all: 2, no_outcome: 2, due: 1 });
    const saved = message({ id: "a", outcome: "REPLIED", outcome_at: "2026-12-15T10:00:00.000Z", follow_up_on: null, follow_up_due: false });
    const after = applySaved(before, saved);
    expect(after.counts).toEqual({ all: 2, no_outcome: 1, due: 0 });
    expect(after.items.map((i) => i.id)).toEqual(["a", "b"]); // the row stays where it was
    expect(after.items[0].outcome).toBe("REPLIED");
    expect(after.items[1]).toBe(other);
  });

  it("clearing an outcome puts it back in Waiting", () => {
    const done = message({ id: "a", outcome: "NO_REPLY" });
    const after = applySaved(list([done], { all: 1, no_outcome: 0, due: 0 }), message({ id: "a", outcome: null }));
    expect(after.counts).toEqual({ all: 1, no_outcome: 1, due: 0 });
  });

  it("a new follow-up date of today puts the message in Due; a later date, or no date, takes it out", () => {
    const waiting = message({ id: "a" });
    const before = list([waiting, message({ id: "b" })], { all: 2, no_outcome: 2, due: 0 });
    const dueToday = applySaved(before, message({ id: "a", follow_up_on: "2026-12-15", follow_up_due: true }));
    expect(dueToday.counts).toEqual({ all: 2, no_outcome: 2, due: 1 });
    expect(dueToday.items[0].follow_up_on).toBe("2026-12-15");
    const later = applySaved(dueToday, message({ id: "a", follow_up_on: "2026-12-20", follow_up_due: false }));
    expect(later.counts.due).toBe(0);
    const again = applySaved(later, message({ id: "a", follow_up_on: "2026-12-15", follow_up_due: true }));
    expect(again.counts.due).toBe(1);
    const cleared = applySaved(again, message({ id: "a", follow_up_on: null, follow_up_due: false }));
    expect(cleared.counts).toEqual({ all: 2, no_outcome: 2, due: 0 });
    expect(cleared.items.map((i) => i.id)).toEqual(["a", "b"]); // the row stays where it was, even in the Due filter
  });

  it("a date that changes while the message stays due, or stays not due, does not move the count", () => {
    const due = list([message({ id: "a", follow_up_on: "2026-12-14", follow_up_due: true })], { all: 1, no_outcome: 1, due: 1 });
    expect(applySaved(due, message({ id: "a", follow_up_on: "2026-12-15", follow_up_due: true })).counts.due).toBe(1);
    const future = list([message({ id: "a", follow_up_on: "2026-12-20", follow_up_due: false })], { all: 1, no_outcome: 1, due: 0 });
    expect(applySaved(future, message({ id: "a", follow_up_on: "2026-12-25", follow_up_due: false })).counts.due).toBe(0);
  });

  it("changing one outcome to another changes nothing in the counts", () => {
    const before = list([message({ id: "a", outcome: "REPLIED" })], { all: 1, no_outcome: 0, due: 0 });
    expect(applySaved(before, message({ id: "a", outcome: "MEETING" })).counts).toEqual(before.counts);
  });

  it("a message that is not in the list leaves the list as it was, and a count never goes below 0", () => {
    const before = list([message({ id: "a" })], { all: 1, no_outcome: 0, due: 0 });
    expect(applySaved(before, message({ id: "zzz", outcome: "REPLIED" }))).toBe(before);
    // A count that was already behind (another person changed things) never shows a negative number.
    const stale = list([message({ id: "a", outcome: null })], { all: 1, no_outcome: 0, due: 0 });
    expect(applySaved(stale, message({ id: "a", outcome: "REPLIED" })).counts.no_outcome).toBe(0);
  });
});

describe("Mark as sent is checked before it is sent", () => {
  const today = "2026-12-15";

  it("needs a channel, in plain words", () => {
    expect(checkMarkSent({ channel: "", sentOn: today, today })).toEqual({ ok: false, field: "channel", message: "Choose email or LinkedIn first." });
  });

  it("an empty date box leaves sent_on out, so the server uses today", () => {
    expect(checkMarkSent({ channel: "email", sentOn: "", today })).toEqual({ ok: true, body: { channel: "email" } });
    expect(checkMarkSent({ channel: "linkedin", sentOn: "  ", today })).toEqual({ ok: true, body: { channel: "linkedin" } });
  });

  it("today and an earlier day are fine; the body carries the date as written", () => {
    expect(checkMarkSent({ channel: "email", sentOn: today, today })).toEqual({ ok: true, body: { channel: "email", sent_on: today } });
    expect(checkMarkSent({ channel: "linkedin", sentOn: "2026-12-01", today })).toEqual({ ok: true, body: { channel: "linkedin", sent_on: "2026-12-01" } });
  });

  it("the future is refused with the contract's sentence", () => {
    expect(checkMarkSent({ channel: "email", sentOn: "2026-12-16", today })).toEqual({ ok: false, field: "sent_on", message: OUTREACH_SENT_DATE_MESSAGE });
  });

  it("a year back is the limit: the day exactly 365 days ago is fine, one more is not", () => {
    const { min, max } = sentDateBounds(today);
    expect(max).toBe(today);
    expect(min).toBe("2025-12-15");
    expect(checkMarkSent({ channel: "email", sentOn: min, today }).ok).toBe(true);
    expect(checkMarkSent({ channel: "email", sentOn: "2025-12-14", today })).toEqual({ ok: false, field: "sent_on", message: OUTREACH_SENT_DATE_MESSAGE });
  });

  it("something that is not a date is refused, and never sent", () => {
    for (const bad of ["tomorrow", "15/12/2026", "2026-13-01", "2026-02-30"]) {
      expect(checkMarkSent({ channel: "email", sentOn: bad, today })).toEqual({ ok: false, field: "sent_on", message: OUTREACH_SENT_DATE_MESSAGE });
    }
  });
});

describe("follow-up quick picks count from today, and show the date they give", () => {
  const today = "2026-12-15";

  it("are 3, 5 and 7 days, the contract's own list", () => {
    expect([...OUTREACH_FOLLOW_UP_QUICK_PICKS]).toEqual([3, 5, 7]);
    const picks = followUpQuickPicks(today);
    expect(picks.map((p) => p.days)).toEqual([3, 5, 7]);
    expect(picks.map((p) => p.date)).toEqual(["2026-12-18", "2026-12-20", "2026-12-22"]);
    expect(picks.map((p) => p.value)).toEqual(["3", "5", "7"]);
  });

  it("put the date in the words, so nobody has to count", () => {
    expect(followUpQuickPicks(today).map((p) => p.label)).toEqual(["In 3 days (18 Dec 2026)", "In 5 days (20 Dec 2026)", "In 7 days (22 Dec 2026)"]);
  });

  it("cross a month and a year end", () => {
    expect(followUpQuickPicks("2026-12-30").map((p) => p.date)).toEqual(["2027-01-02", "2027-01-04", "2027-01-06"]);
    expect(followUpQuickPicks("2028-02-27").map((p) => p.date)).toEqual(["2028-03-01", "2028-03-03", "2028-03-05"]); // leap year
  });

  it("the Mark as sent box offers No reminder first, then the picks, then Pick a date", () => {
    expect(followUpChoices(today).map((c) => c.value)).toEqual(["none", "3", "5", "7", "date"]);
    expect(followUpChoices(today)[0]).toEqual({ value: "none", label: "No reminder" });
    expect(followUpChoices(today)[4]).toEqual({ value: "date", label: "Pick a date" });
    expect(NO_REMINDER_LABEL).toBe("No reminder");
    expect(PICK_A_DATE_LABEL).toBe("Pick a date");
  });

  it("the edit control names its action first: Set a date, or Change date once there is one", () => {
    expect(followUpEditChoices(today, false)[0]).toEqual({ value: "", label: "Set a date" });
    expect(followUpEditChoices(today, true)[0]).toEqual({ value: "", label: "Change date" });
    expect(followUpEditChoices(today, true).map((c) => c.value)).toEqual(["", "3", "5", "7", "date"]);
  });
});

describe("a follow-up date of your own is checked against today to a year ahead", () => {
  const today = "2026-12-15";

  it("the bounds are today and today plus 365 days", () => {
    expect(followUpBounds(today)).toEqual({ min: "2026-12-15", max: "2027-12-15" });
    expect(OUTREACH_FOLLOW_UP_MAX_DAYS).toBe(365);
  });

  it("today, the last day and anything between are fine", () => {
    for (const d of ["2026-12-15", "2026-12-31", "2027-12-15"]) expect(checkFollowUpDate(d, today)).toEqual({ ok: true, date: d });
  });

  it("yesterday and one day past the year are refused with the contract's sentence", () => {
    expect(checkFollowUpDate("2026-12-14", today)).toEqual({ ok: false, message: OUTREACH_FOLLOW_UP_DATE_MESSAGE });
    expect(checkFollowUpDate("2027-12-16", today)).toEqual({ ok: false, message: OUTREACH_FOLLOW_UP_DATE_MESSAGE });
    expect(OUTREACH_FOLLOW_UP_DATE_MESSAGE).toBe("Use a date from today to 365 days ahead.");
  });

  it("something that is not a date gets the same sentence; an empty box is asked for again", () => {
    for (const bad of ["soon", "15/12/2026", "2026-13-01", "2026-02-30"]) expect(checkFollowUpDate(bad, today)).toEqual({ ok: false, message: OUTREACH_FOLLOW_UP_DATE_MESSAGE });
    expect(checkFollowUpDate("", today)).toEqual({ ok: false, message: PICK_FOLLOW_UP_DATE_MESSAGE });
    expect(checkFollowUpDate("   ", today)).toEqual({ ok: false, message: PICK_FOLLOW_UP_DATE_MESSAGE });
  });

  it("a choice stands for its date: none for no reminder, a pick counted from today, the checked box for a date of your own", () => {
    expect(followUpDateFor("none", "2027-01-01", today)).toBeNull();
    expect(followUpDateFor("3", "", today)).toEqual({ ok: true, date: "2026-12-18" });
    expect(followUpDateFor("7", "2030-01-01", today)).toEqual({ ok: true, date: "2026-12-22" }); // a stale box is ignored
    expect(followUpDateFor("date", "2027-02-01", today)).toEqual({ ok: true, date: "2027-02-01" });
    expect(followUpDateFor("date", "2026-12-01", today)).toEqual({ ok: false, message: OUTREACH_FOLLOW_UP_DATE_MESSAGE });
  });
});

describe("Mark as sent carries the reminder", () => {
  const today = "2026-12-15";

  it("No reminder (the default) leaves follow_up_on out of the request", () => {
    const a = checkMarkSent({ channel: "email", sentOn: today, today });
    const b = checkMarkSent({ channel: "email", sentOn: today, today, followUp: { choice: "none", date: "" } });
    expect(a).toEqual({ ok: true, body: { channel: "email", sent_on: today } });
    expect(b).toEqual(a);
    expect(Object.keys((b as { body: object }).body)).not.toContain("follow_up_on");
  });

  it("a quick pick counts from TODAY, not from the day the message was sent", () => {
    const r = checkMarkSent({ channel: "linkedin", sentOn: "2026-12-01", today, followUp: { choice: "5", date: "" } });
    expect(r).toEqual({ ok: true, body: { channel: "linkedin", sent_on: "2026-12-01", follow_up_on: "2026-12-20" } });
    expect(checkMarkSent({ channel: "email", sentOn: "", today, followUp: { choice: "3", date: "" } })).toEqual({ ok: true, body: { channel: "email", follow_up_on: "2026-12-18" } });
    expect(checkMarkSent({ channel: "email", sentOn: today, today, followUp: { choice: "7", date: "" } })).toEqual({ ok: true, body: { channel: "email", sent_on: today, follow_up_on: "2026-12-22" } });
  });

  it("a date of your own goes in as written when it is from today to a year ahead", () => {
    expect(checkMarkSent({ channel: "email", sentOn: today, today, followUp: { choice: "date", date: "2027-03-01" } })).toEqual({ ok: true, body: { channel: "email", sent_on: today, follow_up_on: "2027-03-01" } });
  });

  it("a date outside the range is refused with the contract's fixed message, on the follow-up field, and nothing is built", () => {
    for (const date of ["2026-12-14", "2027-12-16", "2020-01-01"]) {
      expect(checkMarkSent({ channel: "email", sentOn: today, today, followUp: { choice: "date", date } })).toEqual({ ok: false, field: "follow_up_on", message: OUTREACH_FOLLOW_UP_DATE_MESSAGE });
    }
    expect(checkMarkSent({ channel: "email", sentOn: today, today, followUp: { choice: "date", date: "" } })).toEqual({ ok: false, field: "follow_up_on", message: PICK_FOLLOW_UP_DATE_MESSAGE });
  });

  it("the channel and the sent day are still checked first", () => {
    expect(checkMarkSent({ channel: "", sentOn: today, today, followUp: { choice: "date", date: "2020-01-01" } })).toMatchObject({ ok: false, field: "channel" });
    expect(checkMarkSent({ channel: "email", sentOn: "2026-12-16", today, followUp: { choice: "date", date: "2020-01-01" } })).toMatchObject({ ok: false, field: "sent_on" });
  });
});

describe("who may change a follow-up date", () => {
  it("Reviewer and Admin may, while no reply, meeting or bounce stands; No reply and no outcome allow it", () => {
    expect(followUpMode({ can_update: true, outcome: null })).toBe("edit");
    expect(followUpMode({ can_update: true, outcome: "NO_REPLY" })).toBe("edit");
  });

  it("a reply, a meeting or a bounce ends the reminders: no control (the server clears the date and refuses a new one)", () => {
    for (const outcome of ["REPLIED", "MEETING", "BOUNCED"] as const) expect(followUpMode({ can_update: true, outcome })).toBe("ended");
    expect(OUTREACH_FOLLOW_UP_AFTER_OUTCOME_MESSAGE).toContain("A reply, a meeting or a bounce ends the reminders.");
  });

  it("a person who may not update reads the date, whatever the outcome", () => {
    for (const outcome of [null, "NO_REPLY", "REPLIED", "MEETING", "BOUNCED"] as const) expect(followUpMode({ can_update: false, outcome })).toBe("read");
    expect(FOLLOW_UP_VIEWER_TEXT).toContain("reviewer or admin");
  });

  it("the new words are plain: no em dash, and nothing is promised to be sent", () => {
    const words = [NO_REMINDER_LABEL, PICK_A_DATE_LABEL, PICK_FOLLOW_UP_DATE_MESSAGE, FOLLOW_UP_REMINDER_NOTE, FOLLOW_UP_VIEWER_TEXT, ...followUpChoices("2026-12-15").map((c) => c.label), ...followUpEditChoices("2026-12-15", true).map((c) => c.label)];
    for (const w of words) expect(w).not.toMatch(/[\u2014\u2013]/);
    expect(FOLLOW_UP_REMINDER_NOTE).toContain("Nothing is sent.");
  });
});

describe("which box the approval view draws", () => {
  const sent = message();
  const base = { state: "EXPORTED" as const, outreach: { can_mark_sent: true, blocked_reason: null, sent: null } };

  it("an exported draft that may be marked shows the form", () => {
    expect(outreachPanelMode(base, ["reviewer"])).toBe("form");
    expect(outreachPanelMode(base, ["admin"])).toBe("form");
  });

  it("a draft that is marked shows the sent block, even for a person who may only read", () => {
    expect(outreachPanelMode({ state: "EXPORTED", outreach: { can_mark_sent: false, blocked_reason: null, sent } }, ["researcher"])).toBe("sent");
    expect(outreachPanelMode({ state: "EXPORTED", outreach: { can_mark_sent: false, blocked_reason: null, sent } }, ["reviewer"])).toBe("sent");
  });

  it("a hold, a suppression or a client record shows the server's sentence INSTEAD of the form", () => {
    const blocked = { state: "EXPORTED" as const, outreach: { can_mark_sent: true, blocked_reason: "This company is on hold.", sent: null } };
    expect(outreachPanelMode(blocked, ["admin"])).toBe("blocked");
    expect(outreachPanelMode({ ...blocked, outreach: { ...blocked.outreach, can_mark_sent: false } }, ["reviewer"])).toBe("blocked");
  });

  it("a Researcher on an exported draft reads why, and nothing is offered", () => {
    expect(outreachPanelMode({ state: "EXPORTED", outreach: { can_mark_sent: false, blocked_reason: null, sent: null } }, ["researcher"])).toBe("viewer");
    expect(MARK_SENT_VIEWER_TEXT).toContain("reviewer or admin");
  });

  it("no box for a draft that has not left the product, for an answer without `outreach`, or for an older version", () => {
    for (const state of ["DRAFT_READY", "APPROVED", "REJECTED", "NEEDS_RESOLUTION", "EDITED", "VOIDED"] as const) {
      expect(outreachPanelMode({ state, outreach: { can_mark_sent: false, blocked_reason: null, sent: null } }, ["admin"])).toBe("none");
    }
    expect(outreachPanelMode({ state: "EXPORTED", outreach: undefined }, ["admin"])).toBe("none");
    // Exported, a reviewer, but the server says no and gives no reason (an older version): nothing is invented.
    expect(outreachPanelMode({ state: "EXPORTED", outreach: { can_mark_sent: false, blocked_reason: null, sent: null } }, ["reviewer"])).toBe("none");
  });

  it("the note that nothing is sent is the contract's own sentence", () => {
    expect(OUTREACH_NOTHING_SENT_NOTE).toBe("This only records what you did. Nothing is sent by this product.");
  });
});

describe("the Home cards", () => {
  const n: OutreachNumbers = { leads_total: 120, contacted: 40, replied: 10, meetings: 4, follow_ups_due: 3 };

  it("are Leads, Contacted, Replied, Meetings, Reply rate and Follow-ups due, in that order", () => {
    expect(OUTREACH_CARDS.map((c) => c.title)).toEqual(["Leads", "Contacted", "Replied", "Meetings", "Reply rate", "Follow-ups due"]);
  });

  it("carry the numbers of the summary and the reply rate of the contract", () => {
    expect(OUTREACH_CARDS.map((c) => outreachCardValue(c.key, n))).toEqual([120, 40, 10, 4, 25, 3]);
    expect(outreachCardValue("rate", n)).toBe(replyRate(n));
  });

  it("the reply rate is n/a when nothing was contacted, and keeps one decimal", () => {
    expect(outreachCardValue("rate", { ...n, contacted: 0, replied: 0 })).toBeNull();
    expect(rateText(null)).toBe("n/a");
    expect(rateText(28.6)).toBe("28.6%");
    expect(rateText(25)).toBe("25%");
    expect(rateText(0)).toBe("0%");
    expect(outreachCardValue("rate", { ...n, contacted: 7, replied: 2 })).toBe(28.6);
  });

  it("Follow-ups due opens the Due filter; the figures that have no page of their own are not links", () => {
    const hrefs = Object.fromEntries(OUTREACH_CARDS.map((c) => [c.key, c.href ?? null]));
    expect(hrefs.due).toBe("/outreach?filter=due");
    expect(hrefs.leads).toBe("/companies");
    expect(hrefs.contacted).toBe("/outreach");
    expect(hrefs.replied).toBeNull();
    expect(hrefs.meetings).toBeNull();
    expect(hrefs.rate).toBeNull();
    for (const c of OUTREACH_CARDS) if (c.href) expect(c.linkWords).toBeTruthy();
  });

  it("the small lines are plain, and a quiet organization says so", () => {
    expect(outreachCardNote("rate", { ...n, contacted: 0 })).toBe("Nothing sent yet");
    expect(outreachCardNote("rate", n)).toBe("Replied out of contacted");
    expect(outreachCardNote("due", { ...n, follow_ups_due: 0 })).toBe("Nothing due");
    expect(outreachCardNote("due", n)).toBe("Date has arrived, no outcome yet");
  });
});

describe("Open on LinkedIn (decision 6): the address is built from the company name only", () => {
  it("is a LinkedIn company search with the name encoded", () => {
    expect(linkedinCompanySearchUrl("Northwind Logistics")).toBe("https://www.linkedin.com/search/results/companies/?keywords=Northwind%20Logistics");
    expect(linkedinCompanySearchUrl("Müller & Söhne GmbH")).toBe("https://www.linkedin.com/search/results/companies/?keywords=M%C3%BCller%20%26%20S%C3%B6hne%20GmbH");
  });

  it("a name cannot add a parameter, a path or a second address", () => {
    const url = new URL(linkedinCompanySearchUrl("Acme&redirect=https://evil.example/#frag"));
    expect(url.origin).toBe("https://www.linkedin.com");
    expect(url.pathname).toBe("/search/results/companies/");
    expect([...url.searchParams.keys()]).toEqual(["keywords"]);
    expect(url.searchParams.get("keywords")).toBe("Acme&redirect=https://evil.example/#frag");
    expect(url.hash).toBe("");
  });
});

describe("the contract's message view is what the screens read", () => {
  it("the test fixture itself is a valid OutreachMessageView (a change to the contract fails here first)", () => {
    expect(OutreachMessageView.safeParse(message()).success).toBe(true);
    expect(OutreachMessageView.safeParse({ ...message(), sent_on: "12/12/2026" }).success).toBe(false);
  });
});
