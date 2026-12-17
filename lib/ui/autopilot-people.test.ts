/**
 * The people and reply part of the Autopilot settings (CR-018 phases F2 to F4), as pure functions: the three switches and the booking link, the rule that Answer replies needs Read replies and a
 * link, what is checked before anything is sent (the contract's own booking-link sentence), what the saved settings carry when Autopilot is switched off, the switch-on summary, the day
 * numbers as sentences, the two new Home figures and the hold reasons of an answer. No React here. Owner: WS-FE.
 */
import { describe, expect, it } from "vitest";
import { AUTOPILOT_DEFAULTS, AUTOPILOT_HOLD_WORDS, AUTOPILOT_LIMIT_CEILINGS, type AutopilotDayNumbers, type AutopilotSettingsView } from "@/lib/contracts/autopilot";
import { BOOKING_LINK_MESSAGE, normalizeBookingLink } from "@/lib/contracts/meetings";
import {
  answerReason,
  AUTOPILOT_PEOPLE_WARNING,
  bookingLinkProblem,
  bookingLinkToSave,
  changePeople,
  changePeopleSwitch,
  checkAutopilotForm,
  checkPeopleForm,
  dayNumberRows,
  daySentences,
  formFromSettings,
  HELD_KIND_LABEL,
  heldReasonWords,
  homeFigures,
  inputFromSaved,
  PEOPLE_SWITCHES,
  peopleChanged,
  peopleFromSettings,
  serverFieldErrors,
  startSummaryLines,
} from "./autopilot";

const LINK = "https://cal.com/sample-agency/intro";
const ceilings = { discovery_runs_per_day: AUTOPILOT_LIMIT_CEILINGS.discovery_runs_per_day, companies_per_day: AUTOPILOT_LIMIT_CEILINGS.companies_per_day } as const;
const saved = (over: Partial<AutopilotSettingsView> = {}): AutopilotSettingsView => ({
  enabled: true,
  min_band: AUTOPILOT_DEFAULTS.min_band,
  discovery_runs_per_day: AUTOPILOT_DEFAULTS.discovery_runs_per_day,
  companies_per_day: AUTOPILOT_DEFAULTS.companies_per_day,
  follow_up_after_days: AUTOPILOT_DEFAULTS.follow_up_after_days,
  paused: false,
  pause_reason: null,
  paused_at: null,
  updated_at: null,
  ceilings,
  ...over,
});
const numbers = (over: Partial<AutopilotDayNumbers> = {}): AutopilotDayNumbers => ({ discovery_runs: 1, companies_started: 3, drafts_written: 4, released: 2, held: 3, queued: 2, follow_ups_requested: 1, ...over });

describe("the three switches and the link start from the saved settings", () => {
  it("an answer with none of the new fields (an older server) means all off and no link", () => {
    expect(peopleFromSettings(saved())).toEqual({ find_contacts: false, read_replies: false, answer_replies: false, booking_link: "" });
  });
  it("shows what the server holds, and says when something changed", () => {
    const s = saved({ find_contacts: true, read_replies: true, answer_replies: true, booking_link: LINK });
    const form = peopleFromSettings(s);
    expect(form).toEqual({ find_contacts: true, read_replies: true, answer_replies: true, booking_link: LINK });
    expect(peopleChanged(form, s)).toBe(false);
    expect(peopleChanged({ ...form, find_contacts: false }, s)).toBe(true);
    expect(peopleChanged({ ...form, booking_link: `${LINK}x` }, s)).toBe(true);
  });
  it("there are exactly three switches, with plain sentences and no em dash", () => {
    expect(PEOPLE_SWITCHES.map((s) => s.label)).toEqual(["Find people on LinkedIn", "Read replies", "Answer replies"]);
    expect(PEOPLE_SWITCHES.map((s) => s.text).join(" ") + AUTOPILOT_PEOPLE_WARNING).not.toMatch(/[–—]/);
  });
});

describe("Answer replies needs Read replies and a booking link", () => {
  it("is off with a reason until Read replies is on", () => {
    expect(answerReason({ read_replies: false, booking_link: LINK })).toBe("Answer replies needs Read replies to be on first.");
  });
  it("is off with a reason until there is a link in the box, whatever the saved link is", () => {
    expect(answerReason({ read_replies: true, booking_link: "" })).toBe("Answer replies needs your booking link. Add it in the box below first.");
    expect(answerReason({ read_replies: true, booking_link: "not a link" })).toBe("Answer replies needs your booking link. Add it in the box below first.");
  });
  it("has no reason when both are there", () => {
    expect(answerReason({ read_replies: true, booking_link: LINK })).toBeNull();
  });
  it("switching Read replies off switches Answer replies off with it", () => {
    const on = { find_contacts: false, read_replies: true, answer_replies: true, booking_link: LINK };
    expect(changePeopleSwitch(on, "read_replies", false)).toMatchObject({ read_replies: false, answer_replies: false });
  });
  it("emptying the box switches Answer replies off, and a link keeps it on", () => {
    const on = { find_contacts: false, read_replies: true, answer_replies: true, booking_link: LINK };
    expect(changePeople(on, { booking_link: "" }).answer_replies).toBe(false);
    expect(changePeople(on, { booking_link: `${LINK}?a=1` }).answer_replies).toBe(true);
  });
  it("Answer replies cannot be switched on by the form while it has no reason to be off only", () => {
    const base = { find_contacts: false, read_replies: false, answer_replies: false, booking_link: "" };
    expect(changePeopleSwitch(base, "answer_replies", true).answer_replies).toBe(false);
    expect(changePeopleSwitch({ ...base, read_replies: true, booking_link: LINK }, "answer_replies", true).answer_replies).toBe(true);
  });
});

describe("the booking link", () => {
  it("an empty box is fine (no link); a safe https link is fine and is saved in its stored form", () => {
    expect(bookingLinkProblem("")).toBeNull();
    expect(bookingLinkProblem("   ")).toBeNull();
    expect(bookingLinkProblem(LINK)).toBeNull();
    expect(bookingLinkToSave(" HTTPS://Cal.com/sample-agency/intro ")).toBe(normalizeBookingLink(LINK));
    expect(bookingLinkToSave("")).toBeNull();
  });
  it("a link that is not safe gets the contract's own sentence, whatever is wrong with it", () => {
    for (const bad of ["http://cal.com/x", "cal.com/x", "https://localhost/x", "https://127.0.0.1/x", "https://user:pw@cal.com/x", "https://cal.com:8443/x", "https://cal.com/x#top", "https://cal.com/a b", "javascript:alert(1)"]) {
      expect(bookingLinkProblem(bad), bad).toBe(BOOKING_LINK_MESSAGE);
      expect(bookingLinkToSave(bad), bad).toBeNull();
    }
  });
});

describe("what is checked before the settings are sent", () => {
  it("a good people part becomes the fields of the request, with the link in its stored form or null", () => {
    expect(checkPeopleForm({ find_contacts: true, read_replies: true, answer_replies: true, booking_link: LINK })).toEqual({
      ok: true,
      fields: { find_contacts: true, read_replies: true, answer_replies: true, booking_link: normalizeBookingLink(LINK) },
    });
    expect(checkPeopleForm({ find_contacts: false, read_replies: false, answer_replies: false, booking_link: "" })).toMatchObject({ ok: true, fields: { booking_link: null } });
  });
  it("a bad link is refused on its own box with the contract's sentence", () => {
    const r = checkPeopleForm({ find_contacts: false, read_replies: false, answer_replies: false, booking_link: "http://cal.com/x" });
    expect(r).toEqual({ ok: false, errors: { booking_link: BOOKING_LINK_MESSAGE } });
  });
  it("Answer replies on without Read replies is refused on its own switch, in plain words", () => {
    const r = checkPeopleForm({ find_contacts: false, read_replies: false, answer_replies: true, booking_link: LINK });
    expect(r).toEqual({ ok: false, errors: { answer_replies: "Answer replies needs Read replies to be on first." } });
  });
  it("the whole form carries the people fields only when the screen gives them, so the old call is unchanged", () => {
    const form = formFromSettings(saved());
    const without = checkAutopilotForm(form, ceilings, true, true);
    expect(without.ok).toBe(true);
    if (without.ok) expect(Object.keys(without.input)).not.toContain("find_contacts");
    const people = { find_contacts: true, read_replies: true, answer_replies: false, booking_link: LINK };
    const withPeople = checkAutopilotForm(form, ceilings, true, true, undefined, people);
    expect(withPeople.ok).toBe(true);
    if (withPeople.ok) expect(withPeople.input).toMatchObject({ find_contacts: true, read_replies: true, answer_replies: false, booking_link: normalizeBookingLink(LINK) });
  });
  it("a people error and a number error are both reported", () => {
    const form = { ...formFromSettings(saved()), companies_per_day: "999" };
    const r = checkAutopilotForm(form, ceilings, true, true, undefined, { find_contacts: false, read_replies: false, answer_replies: false, booking_link: "ftp://x" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errors).sort()).toEqual(["booking_link", "companies_per_day"]);
  });
  it("the server's own refusal lands on the box it names", () => {
    expect(serverFieldErrors({ answer_replies: "Add your booking link first.", booking_link: "x", other: "y" })).toEqual({ answer_replies: "Add your booking link first.", booking_link: "x" });
  });
});

describe("switching Autopilot off does not touch the saved switches and link", () => {
  it("they travel with the request, so the server keeps them", () => {
    const s = saved({ find_contacts: true, read_replies: true, answer_replies: true, booking_link: LINK });
    expect(inputFromSaved(s, false)).toMatchObject({ enabled: false, find_contacts: true, read_replies: true, answer_replies: true, booking_link: LINK });
  });
  it("an answer without the fields sends nothing about them", () => {
    expect(Object.keys(inputFromSaved(saved(), false)).sort()).toEqual(["companies_per_day", "discovery_runs_per_day", "enabled", "follow_up_after_days", "min_band"]);
  });
});

describe("the switch-on summary", () => {
  const base = { min_band: "HIGH" as const, discovery_runs_per_day: 1, companies_per_day: 3, follow_up_after_days: 5 };
  it("lists a line for each of the three switches that is on, and none for one that is off", () => {
    const off = startSummaryLines({ ...base, find_contacts: false, read_replies: false, answer_replies: false });
    const on = startSummaryLines({ ...base, find_contacts: true, read_replies: true, answer_replies: true });
    expect(on.length - off.length).toBe(3);
    expect(on.join(" ")).toMatch(/searches LinkedIn/);
    expect(on.join(" ")).toMatch(/reads new replies/);
    expect(on.join(" ")).toMatch(/answers people who sound interested/);
    expect(off.join(" ")).not.toMatch(/searches LinkedIn|reads new replies/);
  });
});

describe("the day numbers of people and replies", () => {
  it("a number the server did not send is left out, and one it sent is shown even when it is 0", () => {
    expect(daySentences(numbers())).toEqual([]);
    expect(daySentences(numbers({ searches_queued: 0 }))).toEqual(["No people searches were queued today."]);
  });
  it("every number has a sentence in the loop's order, with the right singular and plural", () => {
    const all = daySentences(numbers({ searches_queued: 3, contacts_found: 1, replies_read: 4, answers_written: 2, handed_over: 1, meetings_booked: 1 }));
    expect(all).toEqual([
      "3 people searches were queued for the companion today.",
      "1 new contact was found and saved today.",
      "4 new replies were read today.",
      "2 answers to replies were written today.",
      "1 reply was handed over to a person today.",
      "1 meeting was booked today.",
    ]);
  });
  it("the old rows keep their six numbers and are not changed by the new ones", () => {
    expect(dayNumberRows(numbers({ searches_queued: 3 }))).toHaveLength(dayNumberRows(numbers()).length);
  });
  it("no sentence holds a name, a company or a reply, and none has a dash", () => {
    const all = daySentences(numbers({ searches_queued: 3, contacts_found: 2, replies_read: 4, answers_written: 2, handed_over: 3, meetings_booked: 1 })).join(" ");
    expect(all).not.toMatch(/[–—]/);
  });
});

describe("the Home figures", () => {
  it("are the four of F1 when the server sends no reply numbers", () => {
    expect(homeFigures({ today: numbers(), held_total: 2 }).map((f) => f.key)).toEqual(["started", "released", "queued", "held"]);
  });
  it("add replies waiting for you and meetings booked when it does, and the waiting replies draw attention", () => {
    const figures = homeFigures({ today: numbers(), held_total: 2, replies_waiting: 7, meetings_total: 2 });
    expect(figures.map((f) => f.key)).toEqual(["started", "released", "queued", "held", "replies", "meetings"]);
    expect(figures.find((f) => f.key === "replies")).toMatchObject({ label: "Replies waiting for you", value: "7", attention: true });
    expect(figures.find((f) => f.key === "meetings")).toMatchObject({ label: "Meetings booked", value: "2" });
    expect(homeFigures({ today: numbers(), held_total: 0, replies_waiting: 0, meetings_total: 0 }).find((f) => f.key === "replies")?.attention).toBe(false);
  });
});

describe("the held list names an answer to a reply", () => {
  it("has its own label, and the two new hold reasons use the contract's own words", () => {
    expect(HELD_KIND_LABEL.REPLY).toBe("Answer to a reply");
    expect(heldReasonWords(["NO_BOOKING_LINK", "REPLY_TURN_LIMIT"])).toEqual([AUTOPILOT_HOLD_WORDS.NO_BOOKING_LINK, AUTOPILOT_HOLD_WORDS.REPLY_TURN_LIMIT]);
    expect(AUTOPILOT_HOLD_WORDS.NO_BOOKING_LINK).toBeTruthy();
    expect(AUTOPILOT_HOLD_WORDS.REPLY_TURN_LIMIT).toBeTruthy();
  });
});
