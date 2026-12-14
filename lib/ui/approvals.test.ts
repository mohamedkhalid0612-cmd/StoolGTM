import { afterEach, describe, expect, it, vi } from "vitest";
import { DRAFT_CONSENT_TEXT, RejectDraftInput, type DraftFlag, type DraftSegmentView, type DraftView, type DraftWarning } from "@/lib/contracts/draft";
import type { DraftState } from "@/lib/contracts/status";
import {
  actionGate,
  approveGate,
  approveRequest,
  copyNeedsConfirm,
  decisionSet,
  failureLines,
  failuresForSentence,
  FLAG_INFO,
  groupEvidence,
  highlighted,
  isTypingTarget,
  matchesFilter,
  neighbours,
  orderQueue,
  parseFilter,
  reasonsFromError,
  REJECT_REASON_MAX,
  REJECT_REASON_MIN,
  rewriteNeedsConfirm,
  scoreWords,
  sentenceDomId,
  shortcutFor,
  SHORTCUTS,
  shortDate,
  sourceDomId,
  sourceHost,
  stashNotice,
  stateNote,
  STILL_WORKING_STATES,
  REPLACED_TEXT,
  takeNotice,
  waitingLabel,
  warningNotes,
  whyOff,
  writeBlockedReason,
  writeRoleReason,
  WRITE_ROLE_TEXT,
} from "./approvals";

const OFF = { approve: false, reject: false, edit: false, revoke: false, copy: false, export: false };
const ON = { approve: true, reject: true, edit: true, revoke: false, copy: false, export: false };

type GateView = Pick<DraftView, "can" | "state" | "version" | "warnings" | "consent_required">;
const gateView = (over: Partial<GateView> = {}): GateView => ({ can: ON, state: "DRAFT_READY", version: 1, warnings: [], consent_required: false, ...over });

const seg = (type: DraftSegmentView["type"], factIds: string[]): DraftSegmentView => ({
  type,
  text: `text of a ${type}`,
  fact_ids: factIds,
  evidence: factIds.map((id) => ({ fact_id: id, label: "VERIFIED_SOURCE", claim: `claim ${id}`, snippet: `quote ${id}`, source_url: `https://example.test/${id}` })),
});

describe("the queue (PRD §6.5)", () => {
  it("parses the filter from the address and falls back to All", () => {
    expect(parseFilter("warnings")).toBe("warnings");
    expect(parseFilter("de")).toBe("de");
    for (const odd of [null, undefined, "", "ALL", "x", "warnings,de"]) expect(parseFilter(odd)).toBe("all");
  });

  it("All shows everything, Warnings shows any warning or injection flag, DE shows the consent flag", () => {
    const clean: { flags: DraftFlag[] } = { flags: [] };
    const warn: { flags: DraftFlag[] } = { flags: ["WARNINGS"] };
    const inject: { flags: DraftFlag[] } = { flags: ["WARNINGS", "INJECTION"] };
    const injectOnly: { flags: DraftFlag[] } = { flags: ["INJECTION"] };
    const de: { flags: DraftFlag[] } = { flags: ["DE_CONSENT"] };
    expect([clean, warn, inject, de].every((i) => matchesFilter(i, "all"))).toBe(true);
    expect([clean, warn, inject, injectOnly, de].map((i) => matchesFilter(i, "warnings"))).toEqual([false, true, true, true, false]);
    expect([clean, warn, inject, de].map((i) => matchesFilter(i, "de"))).toEqual([false, false, false, true]);
  });

  it("puts the longest waiting first, then by name, and does not change the list it was given", () => {
    const items = [
      { company_name: "Zed", waiting_since: "2026-12-09T10:00:00.000Z" },
      { company_name: "Beta", waiting_since: "2026-12-09T08:00:00.000Z" },
      { company_name: "Alpha", waiting_since: "2026-12-09T08:00:00.000Z" },
    ];
    const copy = [...items];
    expect(orderQueue(items).map((i) => i.company_name)).toEqual(["Alpha", "Beta", "Zed"]);
    expect(items).toEqual(copy);
  });

  it("says how long a draft has waited, short and long", () => {
    const now = Date.parse("2026-12-10T12:00:00.000Z");
    const ago = (ms: number) => new Date(now - ms).toISOString();
    expect(waitingLabel(ago(10_000), now)).toEqual({ short: "Just now", long: "just now" });
    expect(waitingLabel(ago(60_000), now)).toEqual({ short: "1 min", long: "1 minute" });
    expect(waitingLabel(ago(35 * 60_000), now)).toEqual({ short: "35 min", long: "35 minutes" });
    expect(waitingLabel(ago(2 * 3_600_000), now)).toEqual({ short: "2 h", long: "2 hours" });
    expect(waitingLabel(ago(26 * 3_600_000), now)).toEqual({ short: "1 d", long: "1 day" });
    expect(waitingLabel(ago(-5 * 60_000), now).short).toBe("Just now"); // a clock a little behind the server never shows a negative time
  });

  it("writes the score in words and says so when there is none", () => {
    expect(scoreWords({ met: 4, not_met: 0, unknown: 0 })).toBe("4 met, 0 not met, 0 unknown");
    expect(scoreWords(null)).toBe("No score");
  });

  it("finds the next and previous draft, also after the open one left the queue", () => {
    const ids = ["a", "b", "c"];
    expect(neighbours(ids, "b", 1)).toEqual({ inQueue: true, position: 2, total: 3, previousId: "a", nextId: "c" });
    expect(neighbours(ids, "a", 0)).toMatchObject({ previousId: null, nextId: "b" });
    expect(neighbours(ids, "c", 2)).toMatchObject({ previousId: "b", nextId: null });
    // "b" was approved and is gone: the queue is now a, c and the page remembers it sat at index 1
    expect(neighbours(["a", "c"], "b", 1)).toEqual({ inQueue: false, position: null, total: 2, previousId: "a", nextId: "c" });
    // an approved draft opened from its company: Next is the first draft waiting, there is no Previous
    expect(neighbours(ids, "z", null)).toEqual({ inQueue: false, position: null, total: 3, previousId: null, nextId: "a" });
    expect(neighbours([], "z", null)).toMatchObject({ previousId: null, nextId: null });
  });
});

describe("keyboard shortcuts (PRD §6.6: A, R, E, J, K)", () => {
  const free = { typing: false, dialogOpen: false };

  it("lists the five keys the PRD names, each with a label for the on-screen hint", () => {
    expect(SHORTCUTS.map((s) => s.key)).toEqual(["A", "R", "E", "J", "K"]);
    expect(SHORTCUTS.every((s) => s.label.length > 0)).toBe(true);
  });

  it("maps each key to its action, upper or lower case", () => {
    expect(shortcutFor({ key: "a" }, free)).toBe("approve");
    expect(shortcutFor({ key: "A" }, free)).toBe("approve");
    expect(shortcutFor({ key: "r" }, free)).toBe("reject");
    expect(shortcutFor({ key: "e" }, free)).toBe("edit");
    expect(shortcutFor({ key: "j" }, free)).toBe("next");
    expect(shortcutFor({ key: "k" }, free)).toBe("previous");
    for (const key of ["x", "Enter", " ", "1", "Escape", "ArrowDown"]) expect(shortcutFor({ key }, free)).toBeNull();
  });

  it("never fires while typing, while a dialog is open, with a modifier, for a held key, while composing, or when another handler took it", () => {
    expect(shortcutFor({ key: "a" }, { typing: true, dialogOpen: false })).toBeNull();
    expect(shortcutFor({ key: "a" }, { typing: false, dialogOpen: true })).toBeNull();
    expect(shortcutFor({ key: "k", ctrlKey: true }, free)).toBeNull(); // the shell keeps Ctrl+K for search
    expect(shortcutFor({ key: "k", metaKey: true }, free)).toBeNull();
    expect(shortcutFor({ key: "r", altKey: true }, free)).toBeNull();
    expect(shortcutFor({ key: "a", repeat: true }, free)).toBeNull(); // holding A can never approve twice
    expect(shortcutFor({ key: "a", isComposing: true }, free)).toBeNull();
    expect(shortcutFor({ key: "a", defaultPrevented: true }, free)).toBeNull();
  });

  it("treats text boxes, lists and editable areas as typing, and buttons and ticks as not typing", () => {
    expect(isTypingTarget({ tagName: "TEXTAREA" })).toBe(true);
    expect(isTypingTarget({ tagName: "SELECT" })).toBe(true);
    expect(isTypingTarget({ tagName: "INPUT", getAttribute: () => null })).toBe(true);
    expect(isTypingTarget({ tagName: "INPUT", getAttribute: (n) => (n === "type" ? "email" : null) })).toBe(true);
    expect(isTypingTarget({ tagName: "INPUT", getAttribute: (n) => (n === "type" ? "checkbox" : null) })).toBe(false);
    expect(isTypingTarget({ tagName: "BUTTON" })).toBe(false);
    expect(isTypingTarget({ tagName: "DIV", isContentEditable: true })).toBe(true);
    expect(isTypingTarget({ tagName: "DIV", getAttribute: (n) => (n === "role" ? "textbox" : null) })).toBe(true);
    expect(isTypingTarget(null)).toBe(false);
  });
});

describe("Approve: the consent gate and permissions (F5, F8)", () => {
  it("is on for a reviewer on a clean draft, and the request carries no consent", () => {
    const v = gateView();
    expect(approveGate(v, ["reviewer"], false, 1)).toEqual({ allowed: true, reason: null });
    expect(approveRequest(v, false)).toEqual({});
    expect(approveRequest(v, true)).toEqual({}); // a ticked box means nothing outside Germany
  });

  it("Germany: off until the consent box is ticked, with the reason in words; then on, and the request carries consent_confirmed: true", () => {
    const v = gateView({ consent_required: true, warnings: ["DE_CONSENT_REQUIRED"] });
    const off = approveGate(v, ["reviewer"], false, 1);
    expect(off.allowed).toBe(false);
    expect(off.reason).toMatch(/consent box/i);
    expect(approveRequest(v, false)).toEqual({});
    expect(approveGate(v, ["reviewer"], true, 1)).toEqual({ allowed: true, reason: null });
    expect(approveRequest(v, true)).toEqual({ consent_confirmed: true });
  });

  it("a ticked box does not turn Approve on when the server says the viewer may not approve", () => {
    const v = gateView({ can: OFF, consent_required: true });
    expect(approveGate(v, ["researcher"], true, 1).allowed).toBe(false);
  });

  it("a viewer who may not approve gets the role reason, a plain sentence, never a silent button", () => {
    const g = approveGate(gateView({ can: OFF }), ["researcher"], false, 1);
    expect(g.allowed).toBe(false);
    expect(g.reason).toBe("Only a reviewer or admin can approve drafts. You can read this draft, but not decide on it.");
    expect(approveGate(gateView({ can: OFF }), [], false, 1).reason).toMatch(/reviewer or admin/);
  });

  it("explains a hold, a newer version and each state in that order", () => {
    const onHold = gateView({ can: OFF, warnings: ["COMPANY_ON_HOLD"] });
    expect(approveGate(onHold, ["admin"], false, 1).reason).toMatch(/on hold/);
    expect(whyOff("approve", { state: "DRAFT_READY", version: 1, warnings: ["COMPANY_ON_HOLD"] }, ["researcher"], 2)).toMatch(/reviewer or admin/); // role first
    expect(whyOff("approve", { state: "DRAFT_READY", version: 1, warnings: ["COMPANY_ON_HOLD"] }, ["admin"], 2)).toMatch(/newer version/); // then the version
    expect(whyOff("approve", { state: "NEEDS_RESOLUTION", version: 1, warnings: [] }, ["admin"], 1)).toMatch(/needs a person/);
    expect(whyOff("approve", { state: "REJECTED", version: 1, warnings: [] }, ["admin"], 1)).toMatch(/rejected/);
    expect(whyOff("approve", { state: "VOIDED", version: 1, warnings: [] }, ["admin"], 1)).toMatch(/voided/);
    expect(whyOff("approve", { state: "APPROVED", version: 1, warnings: [] }, ["admin"], 1)).toMatch(/already approved/);
    expect(whyOff("edit", { state: "EXPORTED", version: 1, warnings: [] }, ["admin"], 1)).toMatch(/already copied or exported/);
    expect(whyOff("approve", { state: "GENERATING", version: 1, warnings: [] }, ["admin"], 1)).toMatch(/still being written/);
    // a replaced version (EDITED) is final: it is never described as still being written or checked
    expect(whyOff("approve", { state: "EDITED", version: 1, warnings: [] }, ["admin"], null)).toBe(REPLACED_TEXT);
    expect(whyOff("approve", { state: "EDITED", version: 1, warnings: [] }, ["admin"], 2)).toMatch(/newer version/);
    expect(whyOff("copy", { state: "DRAFT_READY", version: 1, warnings: [] }, ["admin"], 1)).toMatch(/Approve the draft first/);
    expect(whyOff("revoke", { state: "DRAFT_READY", version: 1, warnings: [] }, ["admin"], 1)).toMatch(/Only an approved draft/);
  });

  it("the other buttons follow the server's `can`", () => {
    expect(actionGate("reject", gateView(), ["reviewer"], 1)).toEqual({ allowed: true, reason: null });
    expect(actionGate("edit", gateView({ can: OFF }), ["researcher"], 1).allowed).toBe(false);
    expect(actionGate("copy", gateView({ state: "APPROVED", can: { ...OFF, copy: true } }), ["reviewer"], 1).allowed).toBe(true);
    expect(actionGate("revoke", gateView({ state: "EXPORTED", can: OFF }), ["reviewer"], 1).reason).toBe("This draft was already copied or exported, so it can't be changed.");
    expect(actionGate("copy", gateView({ state: "VOIDED", can: OFF }), ["reviewer"], 1).reason).toMatch(/voided/);
  });

  it("shows decision buttons only where a decision exists", () => {
    const sets: Record<DraftState, ReturnType<typeof decisionSet>> = {
      GENERATING: "none",
      VALIDATING: "none",
      REGENERATING: "none",
      NEEDS_RESOLUTION: "none",
      DRAFT_READY: "decide",
      EDITED: "none",
      APPROVED: "after",
      REJECTED: "none",
      REVOKED: "decide",
      VOIDED: "none",
      EXPORTED: "copy",
      SENT: "none", // the contract has the word, but this product never sends: nothing can reach it
    };
    for (const [state, set] of Object.entries(sets)) expect(decisionSet(state as DraftState)).toBe(set);
  });

  it("asks before the first copy only (it ends the right to revoke)", () => {
    expect(copyNeedsConfirm("APPROVED")).toBe(true);
    expect(copyNeedsConfirm("EXPORTED")).toBe(false);
    expect(copyNeedsConfirm("DRAFT_READY")).toBe(false);
  });

  it("uses the contract's own limits for a rejection reason", () => {
    expect(RejectDraftInput.safeParse({ reason: "x".repeat(REJECT_REASON_MIN) }).success).toBe(true);
    expect(RejectDraftInput.safeParse({ reason: "x".repeat(REJECT_REASON_MIN - 1) }).success).toBe(false);
    expect(RejectDraftInput.safeParse({ reason: "x".repeat(REJECT_REASON_MAX) }).success).toBe(true);
    expect(RejectDraftInput.safeParse({ reason: "x".repeat(REJECT_REASON_MAX + 1) }).success).toBe(false);
  });

  it("the consent sentence is the contract's, word for word", () => {
    expect(DRAFT_CONSENT_TEXT).toBe("I have confirmed that this company has given prior consent to receive this kind of message.");
  });
});

describe("the company page: when 'Write a draft' is off", () => {
  it("is on for a researched company with no draft, or whose newest version can be written again", () => {
    expect(writeBlockedReason("RESEARCHED", null)).toBeNull();
    for (const s of ["DRAFT_READY", "REVOKED", "REJECTED", "NEEDS_RESOLUTION"] as const) expect(writeBlockedReason("RESEARCHED", s)).toBeNull();
  });

  it("is off, with a plain reason, for a company that is not researched", () => {
    expect(writeBlockedReason("ON_HOLD", null)).toMatch(/hold/);
    expect(writeBlockedReason("IMPORTED", null)).toMatch(/Research has to run first/);
    expect(writeBlockedReason("RESEARCHING", null)).toMatch(/not finished/);
    expect(writeBlockedReason("SUPPRESSED", null)).toMatch(/do-not-contact/);
    expect(writeBlockedReason("BLOCKED_EXISTING_CLIENT", null)).toMatch(/existing client/);
    expect(writeBlockedReason("SOMETHING_NEW", null)).toMatch(/researched company/);
  });

  it("is off while a draft is being written, and when the newest version is approved, exported or voided", () => {
    expect(writeBlockedReason("RESEARCHED", "APPROVED")).toMatch(/Revoke/);
    expect(writeBlockedReason("RESEARCHED", "EXPORTED")).toMatch(/can't be replaced/);
    expect(writeBlockedReason("RESEARCHED", "VOIDED")).toMatch(/voided/);
    for (const s of ["GENERATING", "VALIDATING", "REGENERATING", "EDITED"] as const) expect(writeBlockedReason("RESEARCHED", s)).toMatch(/being written or checked/);
  });

  it("is for a researcher or admin (PRD 5.2): a person who holds only the Reviewer role is told so, and a person with both roles may write", () => {
    expect(writeRoleReason(["reviewer"])).toBe(WRITE_ROLE_TEXT);
    expect(WRITE_ROLE_TEXT).toMatch(/^Only a researcher or admin can write a draft\./);
    for (const roles of [["researcher"], ["admin"], ["reviewer", "researcher"], ["reviewer", "admin"]]) expect(writeRoleReason(roles)).toBeNull();
    expect(writeRoleReason([])).toBe(WRITE_ROLE_TEXT); // no roles grant nothing; the card only asks once the session is loaded
  });

  it("asks before replacing a version somebody could still approve", () => {
    expect(rewriteNeedsConfirm("DRAFT_READY")).toBe(true);
    expect(rewriteNeedsConfirm("REVOKED")).toBe(true);
    for (const s of ["REJECTED", "NEEDS_RESOLUTION", "APPROVED", null] as const) expect(rewriteNeedsConfirm(s)).toBe(false);
  });
});

describe("words for states and warnings", () => {
  const view = (state: DraftState, over: Partial<Pick<DraftView, "approved_at" | "rejection_reason">> = {}) => ({ state, approved_at: null, rejection_reason: null, ...over });

  it("a draft that needs a person is never described as ready", () => {
    const n = stateNote(view("NEEDS_RESOLUTION"), 1, 1);
    expect(n?.tone).toBe("warn");
    expect(n?.title).toMatch(/Needs a person/);
    expect(n?.title).toMatch(/not ready/);
    expect(n?.title.startsWith("Needs a person")).toBe(true);
    expect(`${n?.title} ${n?.text}`).not.toMatch(/\b(is|are|now) ready\b|waiting (in the queue|for review)/i);
    expect(n?.text).toMatch(/can't be approved or copied/);
  });

  it("an older version says that only the newest can be acted on", () => {
    const n = stateNote(view("DRAFT_READY"), 3, 1);
    expect(n?.title).toBe("This is an older version");
    expect(n?.text).toMatch(/Version 3 is the newest/);
  });

  it("each state has its words; a draft ready for review has none (the page header says it)", () => {
    expect(stateNote(view("DRAFT_READY"), 1, 1)).toBeNull();
    expect(stateNote(view("APPROVED"), 1, 1)?.text).toMatch(/revoke/);
    expect(stateNote(view("EXPORTED"), 1, 1)?.text).toMatch(/can't be revoked/);
    expect(stateNote(view("REJECTED", { rejection_reason: "Too general." }), 1, 1)?.text).toBe("Reason given: Too general.");
    expect(stateNote(view("REJECTED"), 1, 1)?.text).toMatch(/rejected/);
    expect(stateNote(view("VOIDED"), 1, 1)?.tone).toBe("danger");
    expect(stateNote(view("REVOKED"), 1, 1)?.tone).toBe("warn");
    // EDITED is set on the old version when a newer one replaces it (an edit or Write again)
    expect(stateNote(view("EDITED"), 2, 1)?.title).toBe("This is an older version");
    const replaced = stateNote(view("EDITED"), null, 1)!;
    expect(replaced.title).toBe("Replaced by a newer version");
    expect(replaced.text).toMatch(/after an edit or Write again/);
    expect(`${replaced.title} ${replaced.text}`).not.toMatch(/being written|being checked|reviewer changed/i);
    expect(stateNote(view("VALIDATING"), 1, 1)?.title).toMatch(/Still being written/);
  });

  it("lists warnings most important first, in plain words with no codes", () => {
    const all: DraftWarning[] = ["RESEARCH_UPDATED", "SELF_APPROVAL", "DE_CONSENT_REQUIRED", "INJECTION_TEXT_DETECTED", "COMPANY_ON_HOLD"];
    const notes = warningNotes(all);
    expect(notes.map((n) => n.warning)).toEqual(["COMPANY_ON_HOLD", "INJECTION_TEXT_DETECTED", "DE_CONSENT_REQUIRED", "SELF_APPROVAL", "RESEARCH_UPDATED"]);
    expect(warningNotes([])).toEqual([]);
    const words = [...notes.map((n) => `${n.title} ${n.text}`), ...stateNoteTexts(), ...Object.values(FLAG_INFO).map((f) => `${f.label} ${f.description}`)].join(" ");
    expect(words).not.toMatch(/[A-Z]{2,}_[A-Z_]{2,}/); // no INJECTION_TEXT_DETECTED, DE_CONSENT_REQUIRED, VALIDATION_FAILED …
    expect(notes.find((n) => n.warning === "INJECTION_TEXT_DETECTED")?.title).toMatch(/looked like instructions and was ignored/);
    expect(notes.find((n) => n.warning === "SELF_APPROVAL")?.text).toMatch(/recorded as a self-approval/);
  });

  it("once the draft is decided, the notices that only matter before a decision are left out", () => {
    const all: DraftWarning[] = ["COMPANY_ON_HOLD", "INJECTION_TEXT_DETECTED", "DE_CONSENT_REQUIRED", "SELF_APPROVAL", "RESEARCH_UPDATED"];
    const before = warningNotes(all, "DRAFT_READY").map((n) => n.warning);
    expect(before).toEqual(all);
    for (const state of ["APPROVED", "EXPORTED", "REJECTED", "NEEDS_RESOLUTION"] as const) {
      expect(warningNotes(all, state).map((n) => n.warning)).toEqual(["INJECTION_TEXT_DETECTED", "RESEARCH_UPDATED"]); // what the reviewer saw about the text stays
    }
    expect(warningNotes(all, "REVOKED")).toHaveLength(5); // revoked is back in review
    expect(warningNotes(all)).toHaveLength(5); // no state given: all of them
  });

  function stateNoteTexts(): string[] {
    const states: DraftState[] = ["NEEDS_RESOLUTION", "APPROVED", "EXPORTED", "REJECTED", "VOIDED", "REVOKED", "GENERATING"];
    return states.map((s) => {
      const n = stateNote(view(s), 1, 1);
      return `${n?.title} ${n?.text}`;
    });
  }

  it("names the filters and flags the way the queue shows them", () => {
    expect(FLAG_INFO.DE_CONSENT.label).toBe("DE consent");
    expect(FLAG_INFO.WARNINGS.label).toBe("Warnings");
  });
});

describe("why a draft failed its checks, and why an edit was refused", () => {
  const validation = {
    passed: false,
    failures: [
      { rule: "V3" as const, segment: 2, message: "A number does not appear in the quote it cites." },
      { rule: "V1" as const, segment: 0, message: "This sentence cites something that is not a verified source." },
      { rule: "V6" as const, segment: null, message: "The offer claims a result nobody proved." },
    ],
  };

  it("lists failures in sentence order, the whole-draft ones first, with the rule in words", () => {
    const lines = failureLines(validation);
    expect(lines.map((l) => l.where)).toEqual(["The whole draft", "Sentence 1", "Sentence 3"]);
    expect(lines[1].rule).toBe("Every sentence about the company cites at least one verified fact.");
    expect(lines[0].rule).toBe("No unproven claim about the sender's own results.");
  });

  it("finds the failures of one sentence (0-based in, 1-based out) and none when the draft passed", () => {
    expect(failuresForSentence(validation, 0)).toHaveLength(1);
    expect(failuresForSentence(validation, 1)).toEqual([]);
    expect(failureLines({ passed: true, failures: [] })).toEqual([]);
    expect(failureLines(null)).toEqual([]);
  });

  it("reads the pinned fields: `subject` and `segments.<index>`, one reason per failure line, without the rule code", () => {
    expect(reasonsFromError("x", { "segments.2": "V1: Cites no source.", subject: "V3: A name is not in the quote." })).toEqual([
      { where: "Sentence 3", text: "Cites no source." },
      { where: "Subject", text: "A name is not in the quote." },
    ]);
    // several failures on one key are joined by a space
    expect(reasonsFromError("x", { "segments.0": "V3: 120 does not appear in the quote. V4: A guess is stated as a fact." })).toEqual([
      { where: "Sentence 1", text: "120 does not appear in the quote." },
      { where: "Sentence 1", text: "A guess is stated as a fact." },
    ]);
  });

  it("keeps a plain message that holds no rule code, tolerates a zod path and an unknown key, and falls back to the one-line message", () => {
    expect(reasonsFromError("x", { "segments.1.text": "Write at least one character." })).toEqual([{ where: "Sentence 2", text: "Write at least one character." }]);
    expect(reasonsFromError("x", { other: "Hmm." })).toEqual([{ where: null, text: "Hmm." }]);
    expect(reasonsFromError("Nothing was saved.", {})).toEqual([{ where: null, text: "Nothing was saved." }]);
  });
});

describe("sentences and their evidence (PRD §6.6)", () => {
  const segments = [seg("statement", ["f_3"]), seg("statement", ["f_4", "f_3"]), seg("question", []), seg("sender_statement", []), seg("statement", [])];

  it("makes one card per fact, numbered in the order of first use, and says which sentences use it", () => {
    const g = groupEvidence(segments);
    expect(g.cards.map((c) => [c.key, c.number, c.usedIn])).toEqual([
      ["f_3", 1, [1, 2]],
      ["f_4", 2, [2]],
    ]);
    expect(g.noSource).toEqual([
      { sentence: 3, type: "question" },
      { sentence: 4, type: "sender_statement" },
      { sentence: 5, type: "statement" },
    ]);
  });

  it("lights up the cards of a sentence, and the sentences of a card (hover and keyboard focus use the same model)", () => {
    expect(highlighted(segments, { kind: "sentence", number: 2 })).toEqual({ sentences: new Set([2]), sources: new Set(["f_4", "f_3"]) });
    expect(highlighted(segments, { kind: "source", key: "f_3" })).toEqual({ sentences: new Set([1, 2]), sources: new Set(["f_3"]) });
    expect(highlighted(segments, { kind: "sentence", number: 3 })).toEqual({ sentences: new Set([3]), sources: new Set() });
    expect(highlighted(segments, null)).toEqual({ sentences: new Set(), sources: new Set() });
  });

  it("builds DOM ids that are safe whatever the fact id holds", () => {
    expect(sentenceDomId(3)).toBe("draft-sentence-3");
    expect(sourceDomId("f_3")).toBe("draft-source-f_3");
    expect(sourceDomId('a b"c<d>')).toBe("draft-source-a-b-c-d-");
  });

  it("links a source only when it is an http or https address", () => {
    expect(sourceHost("https://www.northwind.example/careers")).toBe("www.northwind.example");
    expect(sourceHost("http://northwind.example/")).toBe("northwind.example");
    for (const bad of ["javascript:alert(1)", "data:text/html,<b>x</b>", "ftp://x.example", "not a url", "", undefined]) expect(sourceHost(bad)).toBeNull();
  });

  it("writes dates as dates only, and nothing for a missing or broken date", () => {
    expect(shortDate("2026-11-19T10:30:00.000Z")).toMatch(/19 Nov 2026/);
    expect(shortDate(null)).toBeNull();
    expect(shortDate("nonsense")).toBeNull();
  });
});

describe("the one-time notice carried to the next page", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is shown once and then gone", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("sessionStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
    stashNotice("Saved as version 3.");
    expect(takeNotice()).toBe("Saved as version 3.");
    expect(takeNotice()).toBeNull();
  });

  it("does nothing, and does not throw, when storage is not there or refuses", () => {
    expect(() => stashNotice("x")).not.toThrow();
    expect(takeNotice()).toBeNull();
    vi.stubGlobal("sessionStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {},
    });
    expect(() => stashNotice("x")).not.toThrow();
    expect(takeNotice()).toBeNull();
  });
});

describe("a replaced version (EDITED) is final", () => {
  it("the approval page looks again every few seconds only while a draft is still being written or checked, never for a replaced version", () => {
    expect([...STILL_WORKING_STATES]).toEqual(["GENERATING", "VALIDATING", "REGENERATING"]);
    expect(STILL_WORKING_STATES).not.toContain("EDITED");
  });
});
