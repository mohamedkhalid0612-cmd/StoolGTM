import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DRAFT_FOOTER_REMINDER, type DraftPersonaSummary, type DraftQueueItem, type DraftSegmentView, type DraftView } from "@/lib/contracts/draft";
import {
  PERSONA_CRITERIA,
  PERSONA_CRITERION_TEXT,
  PERSONA_LOW_WARNING,
  PERSONA_SCORE_LABEL,
  PERSONA_SCORE_MAX_PER_VERSION,
  type PersonaScoreView,
} from "@/lib/contracts/persona-score";
import type { DraftState, Role } from "@/lib/contracts/status";
import { ApiClientError } from "@/lib/ui/api";
import { WRITE_ROLE_TEXT } from "@/lib/ui/approvals";
import { QueueBody, QueueCards, QueueTable } from "./ApprovalsView";
import { DecisionPanel } from "./DecisionPanel";
import { PersonaChip } from "./PersonaChip";
import { PersonaPanel, PersonaSection } from "./PersonaPanel";
import { PersonaRewrite } from "./PersonaRewrite";
import { DRAFT_ID, HIGH_PROPOSAL, LOW_PROPOSAL, MEDIUM_PROPOSAL, proposalOf, scoreView, TASK_ID } from "./persona-fixtures";
import {
  INITIAL_PERSONA_STATE,
  personaPanelApplies,
  phaseOf,
  plainScoreError,
  queueChipOf,
  REWRITE_NOT_NEWEST,
  rewriteFeedbackOf,
  rewriteGate,
  rewriteText,
  weakAreaWords,
  SCORE_CONFLICT_TEXT,
  scoreGate,
  scoreLimitText,
  scoringsLeftWords,
  type PersonaState,
} from "./persona-model";

vi.mock("next/navigation", () => ({
  usePathname: () => "/approvals",
  useRouter: () => ({ replace() {}, push() {}, refresh() {}, prefetch() {} }),
}));

const noop = () => {};
const NOW = Date.parse("2026-12-10T12:00:00.000Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();

/** What a person reads: tags removed, the five entities React writes decoded, one space between words. */
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .replace(/ ([,.:;])/g, "$1");

const settled: PersonaState = { ...INITIAL_PERSONA_STATE, loading: false };
const state = (over: Partial<PersonaState>): PersonaState => ({ ...settled, ...over });

const panel = (s: PersonaState, draftState: DraftState = "DRAFT_READY", company = "Northwind Logistics") =>
  renderToStaticMarkup(<PersonaPanel company={company} draftState={draftState} state={s} onScore={noop} onReload={noop} />);

/** The opening tag and words of the button with this visible text. */
function button(html: string, label: string): string {
  const re = new RegExp(`<button\\b[^>]*>(?:(?!</button>)[\\s\\S])*?${label}(?:(?!</button>)[\\s\\S])*?</button>`);
  const m = re.exec(html);
  if (!m) throw new Error(`no button "${label}" in the markup`);
  return m[0];
}
const hasButton = (html: string, label: string) => new RegExp(`<button\\b[^>]*>(?:(?!</button>)[\\s\\S])*?${label}`).test(html);
const isOff = (html: string, label: string) => /aria-disabled="true"/.test(button(html, label)) || /\bdisabled=""/.test(button(html, label));
const buttonLabels = (html: string) => [...html.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)].map((m) => text(m[1]).trim());

const READY_HIGH = state({ view: scoreView(HIGH_PROPOSAL) });
const READY_MEDIUM = state({ view: scoreView(MEDIUM_PROPOSAL) });
const READY_LOW = state({ view: scoreView(LOW_PROPOSAL) });
const NOT_SCORED = state({ view: scoreView(null) });
const PENDING = state({ view: scoreView(null, { state: "PENDING", scorings_used: 1, can_score: false }), pending: { taskId: null, message: null, lastError: null } });
const FAILED = state({ view: scoreView(null, { state: "FAILED", failure: "The AI did not return a usable answer.", scorings_used: 1 }) });

const ALL_STATES: [string, PersonaState][] = [
  ["loading", INITIAL_PERSONA_STATE],
  ["could not load", state({ loadError: "We could not reach the server. Check your connection and try again." })],
  ["not scored", NOT_SCORED],
  ["pending", PENDING],
  ["ready high", READY_HIGH],
  ["ready medium", READY_MEDIUM],
  ["ready low", READY_LOW],
  ["failed", FAILED],
];

describe("a scored message: READY", () => {
  const html = panel(READY_MEDIUM);
  const result = READY_MEDIUM.view!.result!;

  it("has a plain title and a heading structure that is in order: h2, then one h3 per reader", () => {
    expect(text(html)).toContain("How likely readers may react");
    expect([...html.matchAll(/<h([1-6])\b/g)].map((m) => m[1])).toEqual(["2", "3", "3", "3", "3", "3"]);
  });

  it("says the band in words, the overall score and the lowest reader", () => {
    const t = text(html);
    expect(t).toContain("Medium confidence");
    expect(t).toContain(`Overall score: ${result.overall} out of 100`);
    expect(t).toContain(`Lowest reader: ${result.lowest} out of 100`);
    for (const [s, word] of [[READY_HIGH, "High confidence"], [READY_LOW, "Low confidence"]] as const) expect(text(panel(s))).toContain(word);
  });

  it("shows the honesty label exactly as the contract's constant, and when it was scored", () => {
    expect(text(html)).toContain(PERSONA_SCORE_LABEL);
    expect(text(html)).toContain("Scored on 11 Dec 2026.");
    for (const [, s] of ALL_STATES.filter(([, s]) => s.view?.result)) expect(text(panel(s))).toContain(PERSONA_SCORE_LABEL);
  });

  it("the label and the warning are never retyped in the screen's source: they are imported from the contract", () => {
    for (const file of ["PersonaPanel.tsx", "persona-model.ts", "PersonaChip.tsx"]) {
      const source = readFileSync(new URL(`./${file}`, import.meta.url), "utf8");
      expect(source, file).not.toContain("An AI estimate made from");
      expect(source, file).not.toContain("Low confidence: at least one");
    }
  });

  it("a Low band shows the contract's warning in a status region, not in a dialog; High and Medium show none", () => {
    const low = panel(READY_LOW);
    expect(text(low)).toContain(PERSONA_LOW_WARNING);
    // the warning is the text of a banner whose own element is role="status"
    const escaped = PERSONA_LOW_WARNING.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    expect(low).toMatch(new RegExp(`<div role="status" class="[^"]*"><svg[^>]*>(?:(?!</svg>)[\\s\\S])*</svg><div class="min-w-0 flex-1">${escaped}</div></div>`));
    expect(low).not.toMatch(/<dialog|role="(?:alert)?dialog"|aria-modal/);
    for (const s of [READY_HIGH, READY_MEDIUM]) expect(text(panel(s))).not.toContain("Low confidence");
    expect(text(html)).not.toContain(PERSONA_LOW_WARNING);
  });

  it("shows five reader cards in a list, each with the job title, a score, four criteria with the reader's question and a rating in words", () => {
    expect(html).toContain('<ul aria-label="The five likely readers"');
    expect(html.match(/<h3\b/g)).toHaveLength(5);
    expect(html.match(/<ul aria-label="Ratings from this reader"/g)).toHaveLength(5);
    const t = text(html);
    result.personas.forEach((p) => {
      expect(t).toContain(p.role);
      expect(t).toContain(`Reader score: ${p.score} out of 100`);
      expect(t).toContain(p.comment);
    });
    for (const c of PERSONA_CRITERIA) {
      expect(t.split(PERSONA_CRITERION_TEXT[c]).length - 1).toBe(5); // the question, once per reader
    }
    expect(t.split("Relevance").length - 1).toBe(5);
    expect(t.split("Clarity").length - 1).toBe(5);
    expect(t.split("Trust").length - 1).toBe(5);
    expect(t.split("Action").length - 1).toBe(5);
    // 20 ratings in words ("4 of 5"), none missing
    expect(t.match(/Rating: \d of 5/g)).toHaveLength(20);
  });

  it("the dots are decoration only: hidden from screen readers, and the rating is written in words beside them", () => {
    expect(html.match(/<span aria-hidden="true" class="inline-flex items-center gap-1">/g)).toHaveLength(20);
    expect(html.match(/<span aria-hidden="true" class="inline-flex items-center gap-1">(?:<span class="size-2\.5[^"]*"><\/span>){5}<\/span>/g)).toHaveLength(20);
  });

  it("tags each role: 'AI guess' when the AI proposed it, 'From your ICP' when it comes from the ICP", () => {
    const t = text(html);
    expect(t.split("From your ICP").length - 1).toBe(3);
    expect(t.split("AI guess").length - 1).toBe(2 + 5); // two tags, and the five "(AI guesses)" summaries contain "AI guess"
    const tags = [...html.matchAll(/shadow-\[inset_0_0_0_1px_var\(--p-line\)\]">(AI guess|From your ICP)</g)].map((m) => m[1]);
    expect(tags).toEqual(["From your ICP", "From your ICP", "From your ICP", "AI guess", "AI guess"]);
  });

  it("keeps the details of each reader in a collapsed native details element, shown as guesses", () => {
    expect(html.match(/<details\b/g)).toHaveLength(5);
    expect(html).not.toMatch(/<details[^>]*\bopen\b/);
    expect(html.match(/<summary\b/g)).toHaveLength(5);
    const t = text(html);
    expect(t.split("What this reader probably cares about").length - 1).toBe(5);
    expect(t.split("What would probably put them off").length - 1).toBe(5);
    expect(t.split("More about this reader (AI guesses)").length - 1).toBe(5);
    result.personas.forEach((p) => {
      expect(t).toContain(p.priority);
      expect(t).toContain(p.concern);
    });
  });

  it("gives the criteria in the fixed order whatever order the server sent them in", () => {
    const shuffled = scoreView(MEDIUM_PROPOSAL);
    shuffled.result!.personas = shuffled.result!.personas.map((p) => ({ ...p, ratings: [...p.ratings].reverse() }));
    const t = text(panel(state({ view: shuffled })));
    const first = t.slice(t.indexOf("Head of Recruitment"));
    expect(first.indexOf("Relevance")).toBeLessThan(first.indexOf("Clarity"));
    expect(first.indexOf("Clarity")).toBeLessThan(first.indexOf("Trust"));
    expect(first.indexOf("Trust")).toBeLessThan(first.indexOf("Action"));
  });

  it("never builds a link, an attribute or markup from what the AI wrote", () => {
    const hostile = proposalOf([
      { role: "<script>alert(x)</script>", ratings: [4, 4, 4, 4], comment: '<img src=x onerror="alert(y)"> and <script>alert(z)</script>', priority: "<b>bold</b> javascript:alert(w)", concern: "<iframe src=//evil.example></iframe>" },
      { role: "Operations Director", ratings: [4, 4, 4, 4] },
      { role: "Finance Director", ratings: [4, 4, 4, 4] },
      { role: "Fleet Manager", ratings: [4, 4, 4, 4] },
      { role: "HR Business Partner", ratings: [4, 4, 4, 4] },
    ]);
    const out = panel(state({ view: scoreView(hostile) }));
    expect(out).not.toMatch(/<script|<img[ >]|<iframe|<b>bold/);
    expect(out).not.toContain("href=");
    expect(out).not.toContain("onerror=\"");
    expect(out).toContain("&lt;script&gt;alert(x)&lt;/script&gt;");
    const t = text(out);
    expect(t).toContain("<script>alert(x)</script>"); // visible as text
    expect(t).toContain('<img src=x onerror="alert(y)"> and <script>alert(z)</script>');
    expect(t).toContain("<iframe src=//evil.example></iframe>");
    expect(t).toContain("javascript:alert(w)");
    for (const file of ["PersonaPanel.tsx", "persona-model.ts", "PersonaChip.tsx", "usePersonaScores.ts", "persona-controller.ts"]) {
      expect(readFileSync(new URL(`./${file}`, import.meta.url), "utf8"), file).not.toMatch(/dangerouslySetInnerHTML|innerHTML|eval\(|new Function/);
    }
  });
});

describe("not scored yet", () => {
  it("says so, offers 'Score this message' (named for the company) and the count left", () => {
    const html = panel(NOT_SCORED);
    expect(text(html)).toContain("Not scored yet");
    expect(hasButton(html, "Score this message")).toBe(true);
    expect(isOff(html, "Score this message")).toBe(false);
    expect(button(html, "Score this message")).toContain('aria-label="Score this message for Northwind Logistics"');
    expect(text(html)).toContain("3 of 3 scorings left");
    expect(text(html)).not.toContain(PERSONA_SCORE_LABEL); // the label sits beside a result
    expect(html).not.toContain("<h3");
  });

  it("without permission to score (can_score false) there is no button, only the reason in words", () => {
    const html = panel(state({ view: scoreView(null, { can_score: false }) }));
    expect(hasButton(html, "Score this message")).toBe(false);
    expect(text(html)).toContain("Not scored yet");
    expect(text(html)).toContain("This message can't be scored right now.");
  });
});

describe("scoring in progress", () => {
  it("says 'Scoring in progress' in a polite live region", () => {
    const html = panel(PENDING);
    expect(html).toMatch(/<div role="status" aria-live="polite"[^>]*>(?:(?!<\/div><\/div><\/div>)[\s\S])*Scoring in progress/);
    expect(text(html)).toContain("Scoring in progress");
  });

  it("in development shows the 202 message and the queue box with the task number", () => {
    const html = panel(state({ view: scoreView(null), pending: { taskId: TASK_ID, message: "Waiting for the AI step.", lastError: null } }));
    expect(text(html)).toContain("Scoring in progress");
    expect(text(html)).toContain("Waiting for the AI step.");
    expect(text(html)).toContain("process the pending AI tasks");
    expect(text(html)).toContain(TASK_ID);
  });

  it("an answer the person's click is waiting for already reads as in progress, and the button stays in place but off, with the reason", () => {
    const html = panel(state({ view: scoreView(null), starting: true }));
    expect(text(html)).toContain("Scoring in progress");
    expect(isOff(html, "Score this message")).toBe(true);
    expect(text(html)).toContain("A scoring is in progress. You can score again when it finishes.");
    expect(button(html, "Score this message")).toMatch(/aria-describedby="[^"]+"/);
  });

  it("keeps the earlier result on screen while a newer scoring is pending", () => {
    const html = panel(state({ view: scoreView(HIGH_PROPOSAL, { state: "PENDING", scorings_used: 2, can_score: false }), pending: { taskId: null, message: null, lastError: null } }));
    const t = text(html);
    expect(t).toContain("Scoring in progress");
    expect(t).toContain("The last finished scoring of this version:");
    expect(t).toContain("High confidence");
    expect(html.match(/<h3\b/g)).toHaveLength(5);
    expect(isOff(html, "Score again")).toBe(true);
  });
});

describe("a scoring that did not finish: FAILED", () => {
  it("says the message is not affected, gives the reason, and offers 'Try again'", () => {
    const html = panel(FAILED);
    const t = text(html);
    expect(t).toContain("The scoring did not finish. Your message is not affected.");
    expect(t).toContain("The AI did not return a usable answer.");
    expect(hasButton(html, "Try again")).toBe(true);
    expect(isOff(html, "Try again")).toBe(false);
    expect(button(html, "Try again")).toContain('aria-label="Try again: score the message for Northwind Logistics"');
    expect(t).toContain("2 of 3 scorings left");
  });

  it("has no button when the message cannot be scored, and says no reason was recorded when there is none", () => {
    const html = panel(state({ view: scoreView(null, { state: "FAILED", failure: null, can_score: false }) }));
    expect(hasButton(html, "Try again")).toBe(false);
    expect(text(html)).toContain("No reason was recorded.");
  });

  it("keeps the earlier result on screen", () => {
    const html = panel(state({ view: scoreView(MEDIUM_PROPOSAL, { state: "FAILED", failure: "Not usable.", scorings_used: 2 }) }));
    expect(text(html)).toContain("The scoring did not finish. Your message is not affected.");
    expect(text(html)).toContain("Medium confidence");
    expect(html.match(/<h3\b/g)).toHaveLength(5);
  });
});

describe("Score again", () => {
  it("is on for a scored message, with the count computed from the numbers used and the most allowed", () => {
    const html = panel(state({ view: scoreView(HIGH_PROPOSAL, { scorings_used: 1 }) }));
    expect(isOff(html, "Score again")).toBe(false);
    expect(text(html)).toContain("2 of 3 scorings left");
    expect(button(html, "Score again")).toContain('aria-label="Score again: the message for Northwind Logistics"');
    expect(text(panel(state({ view: scoreView(HIGH_PROPOSAL, { scorings_used: 2 }) })))).toContain("1 of 3 scorings left");
    expect(scoringsLeftWords({ scorings_used: 7, scorings_max: 3 })).toBe("0 of 3 scorings left"); // never a negative number
  });

  it("no scorings left: the button is off and the reason is written next to it and tied to it", () => {
    const html = panel(state({ view: scoreView(HIGH_PROPOSAL, { scorings_used: 3, can_score: false }) }));
    expect(isOff(html, "Score again")).toBe(true);
    expect(text(html)).toContain("0 of 3 scorings left");
    expect(text(html)).toContain(`All ${PERSONA_SCORE_MAX_PER_VERSION} scorings for this version are used. Edit the message to make a new version, which can be scored again.`);
    const id = /aria-describedby="([^"]+)"/.exec(button(html, "Score again"))?.[1];
    expect(id).toBeTruthy();
    expect(html).toContain(`id="${id}"`);
  });

  it("can_score false with scorings left: off, with a plain reason", () => {
    const html = panel(state({ view: scoreView(HIGH_PROPOSAL, { scorings_used: 1, can_score: false }) }));
    expect(isOff(html, "Score again")).toBe(true);
    expect(text(html)).toContain("This message can't be scored right now.");
  });

  it("a draft that moved on to a state that is not scored (exported) keeps its score and cannot be scored again", () => {
    const html = panel(state({ view: scoreView(HIGH_PROPOSAL) }), "EXPORTED");
    expect(text(html)).toContain("High confidence");
    expect(isOff(html, "Score again")).toBe(true);
    expect(text(html)).toContain("This message can't be scored in its current state.");
  });

  it("an off button has no click handler and stays reachable: aria-disabled, never the disabled attribute", () => {
    const html = panel(state({ view: scoreView(HIGH_PROPOSAL, { scorings_used: 3, can_score: false }) }));
    expect(button(html, "Score again")).toContain('aria-disabled="true"');
    expect(button(html, "Score again")).not.toMatch(/\sdisabled=/);
  });
});

describe("loading and a failed load", () => {
  it("says it is reading, marks the card busy and shows no buttons", () => {
    const html = panel(INITIAL_PERSONA_STATE);
    expect(text(html)).toContain("Reading the reader scores…");
    expect(html).toContain('aria-busy="true"');
    expect(buttonLabels(html)).toEqual([]);
  });

  it("a failed load says the message and the decision are not affected, and can be tried again", () => {
    const html = panel(state({ loadError: "We could not reach the server. Check your connection and try again." }));
    expect(text(html)).toContain("We could not load the reader scores");
    expect(text(html)).toContain("Your message and your decision are not affected.");
    expect(text(html)).toContain("We could not reach the server.");
    expect(buttonLabels(html)).toEqual(["Try again"]);
  });
});

describe("a click the server refused", () => {
  it("409 and 429 become plain sentences with no codes", () => {
    const conflict = plainScoreError(new ApiClientError(409, "CONFLICT", "A scoring of this draft version is already pending."));
    const limit = plainScoreError(new ApiClientError(429, "RATE_LIMITED", "Rate limited."));
    expect(conflict).toBe(SCORE_CONFLICT_TEXT);
    expect(limit).toBe(scoreLimitText());
    for (const s of [conflict, limit]) expect(s).not.toMatch(/\b(?:409|429|CONFLICT|RATE_LIMITED|HTTP|error)\b/i);
    expect(plainScoreError(new ApiClientError(0, "NETWORK", "We could not reach the server. Check your connection and try again."))).toBe("We could not reach the server. Check your connection and try again.");
    expect(plainScoreError(new Error("boom"))).toBe("Something went wrong. Please try again.");
  });

  it("is shown in the panel under a plain title, beside whatever is already there", () => {
    const html = panel(state({ view: scoreView(HIGH_PROPOSAL, { scorings_used: 3, can_score: false }), notice: scoreLimitText() }));
    expect(text(html)).toContain("The scoring did not start");
    expect(text(html)).toContain(scoreLimitText());
    expect(text(html)).toContain("High confidence");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Write again when the readers rated the version below High (owner decision P-44, 2026-12-14)
// ---------------------------------------------------------------------------------------------------------------------

const COMPANY_ID = "00000000-0000-4000-8000-0000000000c1";
const OPEN_GATE = { allowed: true, reason: null };

/** The panel as PersonaSection draws it for the newest version and a researcher: with the Write again box whenever it applies. */
const panelWithRewrite = (s: PersonaState, draftState: DraftState = "DRAFT_READY", gate: { allowed: boolean; reason: string | null } = OPEN_GATE) => {
  const feedback = rewriteFeedbackOf(s, 2);
  const rewrite = feedback ? <PersonaRewrite companyId={COMPANY_ID} company="Northwind Logistics" version={2} draftState={draftState} feedback={feedback} gate={gate} /> : null;
  return renderToStaticMarkup(<PersonaPanel company="Northwind Logistics" draftState={draftState} state={s} onScore={noop} onReload={noop} rewrite={rewrite} />);
};

describe("Write again below High (P-44)", () => {
  it("is offered for a Medium or Low result, never for High, an unscored, failed-without-result or loading panel", () => {
    expect(rewriteFeedbackOf(READY_HIGH, 2)).toBeNull();
    expect(rewriteFeedbackOf(NOT_SCORED, 2)).toBeNull();
    expect(rewriteFeedbackOf(FAILED, 2)).toBeNull();
    expect(rewriteFeedbackOf(INITIAL_PERSONA_STATE, 2)).toBeNull();
    expect(rewriteFeedbackOf(READY_MEDIUM, 2)?.band).toBe("MEDIUM");
    expect(rewriteFeedbackOf(READY_LOW, 2)?.band).toBe("LOW");
    for (const s of [READY_HIGH, NOT_SCORED, FAILED, PENDING]) expect(hasButton(panelWithRewrite(s), "Write again")).toBe(false);
    for (const s of [READY_MEDIUM, READY_LOW]) expect(hasButton(panelWithRewrite(s), "Write again")).toBe(true);
  });

  it("waits while a new scoring runs, and uses the last finished result when the newest scoring failed", () => {
    const rescoring = state({ view: { ...scoreView(LOW_PROPOSAL), state: "PENDING", can_score: false }, pending: { taskId: null, message: null, lastError: null } });
    expect(rewriteFeedbackOf(rescoring, 2)).toBeNull();
    const failedAfterLow = state({ view: { ...scoreView(LOW_PROPOSAL), state: "FAILED", failure: "The AI did not return a usable answer." } });
    expect(rewriteFeedbackOf(failedAfterLow, 2)?.band).toBe("LOW");
  });

  it("says in plain words which questions scored lowest, with the same numbers the AI is given", () => {
    const f = rewriteFeedbackOf(READY_MEDIUM, 2)!;
    expect(weakAreaWords(f)).toBe("Clarity (3 of 5), Trust (3 of 5), Action (3 of 5) and Relevance (3.8 of 5)");
    expect(rewriteText(f)).toBe(
      "The readers rated Clarity (3 of 5), Trust (3 of 5), Action (3 of 5) and Relevance (3.8 of 5) lowest. Write a new version and the AI is told to improve those first. This version stays in the list as history.",
    );
    const one = { from_version: 1, band: "MEDIUM" as const, weak: [{ criterion: "ACTION" as const, average: 2.4 }] };
    expect(rewriteText(one)).toBe("The readers rated Action (2.4 of 5) lowest. Write a new version and the AI is told to improve that first. This version stays in the list as history.");
    expect(weakAreaWords({ ...one, weak: [...one.weak, { criterion: "TRUST", average: 3 }] })).toBe("Action (2.4 of 5) and Trust (3 of 5)");
    const t = text(panelWithRewrite(READY_MEDIUM));
    expect(t).toContain("Below High confidence");
    expect(t).toContain(rewriteText(f));
  });

  it("the button names the company, is on for a person who may write, and asks first before replacing a version that could be approved", () => {
    const html = panelWithRewrite(READY_LOW);
    const b = button(html, "Write again");
    expect(b).toContain('aria-label="Write again: a new version of the message for Northwind Logistics"');
    expect(isOff(html, "Write again")).toBe(false);
    const dialog = /<dialog\b[\s\S]*?<\/dialog>/.exec(html)?.[0] ?? "";
    expect(text(dialog)).toContain("Write a new version?");
    expect(text(dialog)).toContain("Version 2 is waiting for review. The new version becomes the one that can be approved. Version 2 stays in the list as history.");
    expect(buttonLabels(dialog)).toEqual(["Cancel", "Yes, write again"]);
    expect(dialog).not.toMatch(/<dialog[^>]*\sopen/); // closed until the button is pressed
  });

  it("the gate: only the newest version, only a researcher or admin, only a state that may be written again; the server decides every time", () => {
    expect(rewriteGate({ roles: ["researcher"], draftState: "DRAFT_READY", isNewest: true })).toEqual({ allowed: true, reason: null });
    expect(rewriteGate({ roles: ["admin"], draftState: "REVOKED", isNewest: true })).toEqual({ allowed: true, reason: null });
    expect(rewriteGate({ roles: ["reviewer"], draftState: "DRAFT_READY", isNewest: true })).toEqual({ allowed: false, reason: WRITE_ROLE_TEXT });
    expect(rewriteGate({ roles: [], draftState: "DRAFT_READY", isNewest: true })).toEqual({ allowed: false, reason: WRITE_ROLE_TEXT });
    expect(rewriteGate({ roles: ["researcher"], draftState: "APPROVED", isNewest: true }).reason).toMatch(/approved\. Revoke the approval first/);
    expect(rewriteGate({ roles: ["researcher"], draftState: "EXPORTED", isNewest: true }).reason).toMatch(/already copied or exported/);
    expect(rewriteGate({ roles: ["admin"], draftState: "DRAFT_READY", isNewest: false })).toEqual({ allowed: false, reason: REWRITE_NOT_NEWEST });
  });

  it("an off button stays in place, dimmed, with the reason linked to it", () => {
    const html = panelWithRewrite(READY_LOW, "DRAFT_READY", { allowed: false, reason: WRITE_ROLE_TEXT });
    const b = button(html, "Write again");
    expect(isOff(html, "Write again")).toBe(true);
    const id = /aria-describedby="([^"]+)"/.exec(b)?.[1];
    expect(id).toBeTruthy();
    expect(html).toContain(`id="${id}"`);
    expect(text(html)).toContain(WRITE_ROLE_TEXT);
  });

  it("the scoring button keeps working beside it: Score again stays on, with the same words", () => {
    const withBox = panelWithRewrite(READY_LOW);
    expect(button(withBox, "Score again")).toBe(button(panel(READY_LOW), "Score again"));
  });
});

describe("the data wrapper", () => {
  it("renders the reading state first (the effects that read and poll run in the browser)", () => {
    const html = renderToStaticMarkup(<PersonaSection draftId={DRAFT_ID} company="Northwind Logistics" draftState="DRAFT_READY" companyId="00000000-0000-4000-8000-0000000000c1" version={1} isNewest roles={["researcher"]} />);
    expect(text(html)).toContain("How likely readers may react");
    expect(text(html)).toContain("Reading the reader scores…");
  });
});

describe("when the panel is shown", () => {
  it("for a draft that can be scored, and for a draft that already has a score or a scoring in progress; not for one that never will be", () => {
    for (const s of ["DRAFT_READY", "EDITED", "APPROVED"] as DraftState[]) expect(personaPanelApplies(s, undefined)).toBe(true);
    for (const s of ["NEEDS_RESOLUTION", "REJECTED", "VOIDED", "GENERATING", "REVOKED"] as DraftState[]) expect(personaPanelApplies(s, undefined)).toBe(false);
    expect(personaPanelApplies("EXPORTED", { state: "READY", band: "HIGH", overall: 80 })).toBe(true);
    expect(personaPanelApplies("EXPORTED", { state: "NOT_SCORED", band: null, overall: null })).toBe(false);
    expect(personaPanelApplies("REJECTED", { state: "READY", band: "LOW", overall: 20 })).toBe(true);
    expect(personaPanelApplies("EXPORTED", null)).toBe(false);
  });

  it("the gate adds nothing the server did not say, except a running scoring and an unscored state", () => {
    expect(scoreGate(READY_HIGH, "DRAFT_READY")).toEqual({ allowed: true, reason: null });
    expect(scoreGate(INITIAL_PERSONA_STATE, "DRAFT_READY").allowed).toBe(false);
    expect(scoreGate(state({ view: scoreView(null, { can_score: false }) }), "DRAFT_READY").allowed).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// ADVISORY: the decision buttons never depend on the score (acceptance case 6)
// ---------------------------------------------------------------------------------------------------------------------

const SEGMENTS: DraftSegmentView[] = [{ type: "question", text: "Is the depot changing how you plan recruitment?", fact_ids: [], evidence: [] }];
const ALLOWED = { approve: true, reject: true, edit: true, revoke: false, copy: false, export: false };
const AFTER = { approve: false, reject: false, edit: false, revoke: true, copy: true, export: true };
const COPYING = { approve: false, reject: false, edit: false, revoke: false, copy: true, export: true };

function draft(over: Partial<DraftView> = {}): DraftView {
  return {
    id: DRAFT_ID,
    company_id: "00000000-0000-4000-8000-0000000000c1",
    company_name: "Northwind Logistics",
    domain: "northwind.example",
    country: "GB",
    version: 1,
    state: "DRAFT_READY",
    subject: "Your new depot in Leeds",
    segments: SEGMENTS,
    footer: DRAFT_FOOTER_REMINDER,
    validation: { passed: true, failures: [] },
    warnings: [],
    consent_required: false,
    consent_confirmed: false,
    requested_by_you: false,
    approved_at: null,
    rejection_reason: null,
    can: ALLOWED,
    created_at: ago(3_600_000),
    ...over,
  };
}
const decisions = (v: DraftView, roles: Role[]) =>
  renderToStaticMarkup(<DecisionPanel view={v} roles={roles} newestVersion={v.version} consent={false} onConsent={noop} busy={null} onApprove={noop} onReject={noop} onEdit={noop} onRevoke={noop} onCopy={noop} onExport={noop} />);

const SUMMARIES: [string, DraftPersonaSummary | null | undefined][] = [
  ["absent", undefined],
  ["never scored (null)", null],
  ["not scored", { state: "NOT_SCORED", band: null, overall: null }],
  ["pending", { state: "PENDING", band: null, overall: null }],
  ["failed", { state: "FAILED", band: null, overall: null }],
  ["ready, High", { state: "READY", band: "HIGH", overall: 80 }],
  ["ready, Medium", { state: "READY", band: "MEDIUM", overall: 60 }],
  ["ready, Low", { state: "READY", band: "LOW", overall: 20 }],
];

describe("ADVISORY: the score never changes a decision button", () => {
  const sets: [string, Partial<DraftView>, string[]][] = [
    ["a draft ready for a decision", { state: "DRAFT_READY", can: ALLOWED }, ["Reject…", "Edit", "Approve"]],
    ["an approved draft", { state: "APPROVED", can: AFTER, approved_at: ago(60_000) }, ["Revoke approval", "Copy email", "Copy for LinkedIn", "Export CSV"]],
    ["an exported draft", { state: "EXPORTED", can: COPYING }, ["Copy email", "Copy for LinkedIn", "Export CSV"]],
  ];

  it("Approve, Edit, Reject, Copy and Export are drawn exactly the same for every persona state: on, in the same order, with the same words", () => {
    for (const [name, over, labels] of sets) {
      for (const roles of [["reviewer"], ["admin"]] as Role[][]) {
        const baseline = decisions(draft(over), roles);
        for (const [what, persona] of SUMMARIES) {
          const html = decisions(draft({ ...over, persona }), roles);
          expect(html, `${name} / ${what}`).toBe(baseline);
          const at = labels.map((l) => text(html).indexOf(l));
          expect(at.every((i) => i >= 0), `${name} / ${what} words`).toBe(true);
          for (const l of labels) expect(/aria-disabled="true"/.test(button(html, l)), `${name} / ${what} / ${l} on`).toBe(false);
        }
      }
    }
    // and the order is the one M5 gave them
    const ready = text(decisions(draft(), ["reviewer"]));
    expect(ready.indexOf("Reject…")).toBeLessThan(ready.indexOf("Edit"));
    expect(ready.indexOf("Edit")).toBeLessThan(ready.indexOf("Approve"));
  });

  it("a Low band, a failed scoring and a missing score leave Approve on exactly like a High one", () => {
    for (const [what, persona] of SUMMARIES) expect(/aria-disabled="true"/.test(button(decisions(draft({ persona }), ["reviewer"]), "Approve")), what).toBe(false);
  });

  it("the persona panel has no decision button of its own and never mentions sending: its only buttons score the message or write a new version (P-44)", () => {
    for (const [name, s] of ALL_STATES) {
      for (const html of [panel(s), panelWithRewrite(s)]) {
        // the closed "Write a new version?" dialog is in the markup but not on screen; its own buttons are checked in the Write again tests
        const labels = buttonLabels(html.replace(/<dialog\b[\s\S]*?<\/dialog>/g, ""));
        for (const l of labels) expect(["Score this message", "Score again", "Try again", "Write again"], `${name}: ${l}`).toContain(l);
        expect(text(html), name).not.toMatch(/\bsend\b|approve all|bulk/i);
      }
    }
  });

  it("nothing that draws or gates a decision button reads the persona data (a source guard)", () => {
    const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
    for (const file of ["./DecisionPanel.tsx", "./ConsentBox.tsx", "./RejectDialog.tsx", "./EditForm.tsx", "../../lib/ui/approvals.ts", "../../lib/ui/permissions.ts"]) {
      expect(read(file), file).not.toMatch(/persona/i);
    }
    const view = read("./ApprovalView.tsx");
    const block = /<DecisionPanel[\s\S]*?\/>/.exec(view)?.[0] ?? "";
    expect(block).toContain("onApprove={doApprove}");
    expect(block).not.toMatch(/persona/i);
    // every other mention in the page is the import or the one place that mounts the panel
    const mentions = view.split("\n").filter((l) => /persona/i.test(l));
    for (const l of mentions) expect(l).toMatch(/import .*persona|personaPanelApplies\(view\.state, view\.persona\)|CR-014|nothing that draws or gates/i);
    expect(mentions.length).toBeLessThanOrEqual(4);
  });

  it("scoring state is held apart from the decision state: the approval page's busy flag has no 'score' action", () => {
    const decisionPanel = readFileSync(new URL("./DecisionPanel.tsx", import.meta.url), "utf8");
    expect(decisionPanel).toMatch(/export type Busy = null \| "approve" \| "reject" \| "revoke" \| "copy-email" \| "copy-linkedin" \| "export";/);
  });

  it("the keyboard shortcuts are unchanged: A, R and E still name Approve, Reject and Edit on the buttons", () => {
    const html = decisions(draft({ persona: { state: "READY", band: "LOW", overall: 10 } }), ["reviewer"]);
    expect(button(html, "Approve")).toContain('aria-keyshortcuts="A"');
    expect(button(html, "Reject…")).toContain('aria-keyshortcuts="R"');
    expect(button(html, "Edit")).toContain('aria-keyshortcuts="E"');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The queue chip
// ---------------------------------------------------------------------------------------------------------------------

describe("the queue chip", () => {
  const item = (over: Partial<DraftQueueItem>): DraftQueueItem => ({
    id: "00000000-0000-4000-8000-000000000001",
    company_id: "00000000-0000-4000-8000-0000000000c1",
    company_name: "Northwind Logistics",
    domain: "northwind.example",
    country: "GB",
    version: 2,
    state: "DRAFT_READY",
    score: { met: 4, not_met: 0, unknown: 0 },
    flags: [],
    waiting_since: ago(2 * 3_600_000),
    ...over,
  });
  const chip = (p: DraftPersonaSummary | null | undefined) => renderToStaticMarkup(<PersonaChip persona={p} />);
  const chipText = (p: DraftPersonaSummary | null | undefined) => text(chip(p)).trim();

  it("reads 'Confidence: Medium, 78 out of 100' for a scored draft, in words, for each band", () => {
    expect(chipText({ state: "READY", band: "MEDIUM", overall: 78 })).toBe("Confidence: Medium, 78 out of 100");
    expect(chipText({ state: "READY", band: "HIGH", overall: 91 })).toBe("Confidence: High, 91 out of 100");
    expect(chipText({ state: "READY", band: "LOW", overall: 31 })).toBe("Confidence: Low, 31 out of 100");
  });

  it("reads 'Scoring in progress' and 'Not scored yet', and shows nothing when the answer has no persona", () => {
    expect(chipText({ state: "PENDING", band: null, overall: null })).toBe("Scoring in progress");
    expect(chipText({ state: "NOT_SCORED", band: null, overall: null })).toBe("Not scored yet");
    expect(chipText(null)).toBe("Not scored yet"); // the contract's null: never scored
    expect(chipText({ state: "FAILED", band: null, overall: null })).toBe("Not scored yet"); // design P6
    expect(chipText({ state: "READY", band: null, overall: null })).toBe("Not scored yet"); // never a made-up number
    expect(chip(undefined)).toBe("");
    expect(queueChipOf(undefined)).toBeNull();
  });

  it("is not colour alone (an icon and words), and is plain text: not a tab stop, no pop-up", () => {
    const html = chip({ state: "READY", band: "LOW", overall: 31 });
    expect(html).toContain('<svg');
    expect(html).toContain('aria-hidden="true"');
    expect(html).not.toMatch(/tabindex|role="tooltip"|<button|<a /);
  });

  const withPersona = (p: DraftPersonaSummary | null) => [
    item({ persona: p }),
    item({ id: "00000000-0000-4000-8000-000000000003", company_name: "Lumen Wholesale", domain: "lumen.example", flags: ["WARNINGS", "INJECTION"], waiting_since: ago(5 * 3_600_000), score: { met: 3, not_met: 1, unknown: 0 }, persona: p }),
    item({ id: "00000000-0000-4000-8000-000000000004", company_name: "Falke Logistik GmbH", domain: "falke.example", country: "DE", flags: ["DE_CONSENT"], waiting_since: ago(26 * 3_600_000), score: null, persona: p }),
  ];
  const plain = () => withPersona(null).map(({ persona, ...rest }) => (void persona, rest) as DraftQueueItem);
  const stripChips = (html: string) => html.replace(/<span class="inline-flex max-w-full[^"]*">[\s\S]*?<\/span>/g, "").replace(/<span class="mt-1\.5 block"><\/span>/g, "");

  it("appears under the company name in the table and in the phone cards, for each state", () => {
    for (const [what, p, words] of [
      ["scored", { state: "READY", band: "MEDIUM", overall: 78 }, "Confidence: Medium, 78 out of 100"],
      ["pending", { state: "PENDING", band: null, overall: null }, "Scoring in progress"],
      ["not scored", { state: "NOT_SCORED", band: null, overall: null }, "Not scored yet"],
    ] as const) {
      const items = withPersona(p);
      expect(text(renderToStaticMarkup(<QueueTable items={items} now={NOW} />)).split(words).length - 1, `${what} table`).toBe(3);
      expect(text(renderToStaticMarkup(<QueueCards items={items} now={NOW} />)).split(words).length - 1, `${what} cards`).toBe(3);
    }
  });

  it("shows nothing for a row whose answer has no persona, and the markup is then exactly what it was before CR-014", () => {
    const html = renderToStaticMarkup(<QueueTable items={plain()} now={NOW} />);
    expect(html).not.toMatch(/Confidence:|Scoring in progress|Not scored yet|mt-1\.5 block/);
  });

  it("does not change the row layout, the columns, the flags, the counts or the order", () => {
    const withChips = withPersona({ state: "READY", band: "LOW", overall: 31 });
    for (const Rows of [QueueTable, QueueCards]) {
      const before = renderToStaticMarkup(<Rows items={plain()} now={NOW} />);
      const after = renderToStaticMarkup(<Rows items={withChips} now={NOW} />);
      expect(stripChips(after)).toBe(before);
    }
    const counts = { all: 3, warnings: 1, de: 1 };
    const body = (items: DraftQueueItem[]) => renderToStaticMarkup(<QueueBody data={{ items, counts }} error={null} filter="all" onFilter={noop} onRetry={noop} now={NOW} />);
    /** The company names in the order they appear in the first table row onward (string positions move when a chip is added; the order must not). */
    const order = (html: string) => ["Falke", "Lumen", "Northwind"].sort((a, b) => html.indexOf(a, html.indexOf("<table")) - html.indexOf(b, html.indexOf("<table")));
    expect(order(body(withChips))).toEqual(["Falke", "Lumen", "Northwind"]);
    expect(order(body(plain()))).toEqual(order(body(withChips)));
    for (const s of ["3 drafts shown, longest waiting first", "All · 3", "Warnings · 1", "Germany (DE) · 1", "Warnings", "Instruction-like text", "DE consent"]) expect(text(body(withChips))).toContain(s);
    // a Low band is the same row as a High one: it neither sorts nor flags
    const high = withPersona({ state: "READY", band: "HIGH", overall: 90 });
    expect(order(body(high))).toEqual(order(body(withChips)));
    expect(text(body(withChips)).match(/Warnings/g)).toHaveLength(text(body(high)).match(/Warnings/g)!.length);
  });
});

// A last check that the fixtures are what they claim to be, so a test above cannot pass on a wrong band.
describe("fixtures", () => {
  it("the three bands are the three bands, computed by the contract", () => {
    expect(scoreView(HIGH_PROPOSAL).result?.band).toBe("HIGH");
    expect(scoreView(MEDIUM_PROPOSAL).result?.band).toBe("MEDIUM");
    expect(scoreView(LOW_PROPOSAL).result?.band).toBe("LOW");
    expect(scoreView(LOW_PROPOSAL).warning).toBe(PERSONA_LOW_WARNING);
    expect(phaseOf(READY_LOW)).toBe("ready");
    expect(PERSONA_SCORE_LABEL.length).toBeGreaterThan(20);
    const _typed: PersonaScoreView = scoreView();
    expect(_typed.scorings_max).toBe(3);
  });
});
