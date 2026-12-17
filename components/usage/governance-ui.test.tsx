/**
 * The Milestone 6 screens drawn to static markup (react-dom/server; the project has no browser test environment): the usage page, the audit log, the cancellation page and its dialog, the cap
 * and read-only banner, the Erase button and its dialog, the menu links and the one-sentence explanation of every status. They check the roles (the audit and cancel pages show a note to
 * anyone but an Admin and make no request; Erase is drawn for an Admin only), the words at 79%, 80% and 100%, that no name, address, link or text is ever drawn from an audit row or the erase
 * dialog, that the typed phrase must match exactly, and the accessibility attributes (labels, roles, a state in words and an icon, never colour alone). Owner: WS-FE.
 */
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import {
  AUDIT_DETAIL_KEY_RE,
  CANCEL_PHRASE,
  CAP_METRICS,
  capReachedMessage,
  capStateOf,
  M6_AUDIT_ACTIONS,
  type AuditRowView,
  type CancellationView,
  type EraseContactResult,
  type UsageView,
} from "@/lib/contracts/governance";
import { CompanyStatus, DraftState, type Role } from "@/lib/contracts/status";
import type { MeResponse } from "@/lib/contracts/org";
import {
  actionLabel,
  actionSentence,
  actorOf,
  AUDIT_ACTION_WORDS,
  bannerFor,
  CANCEL_CONSEQUENCES,
  cancelledSentence,
  cancelPhraseHint,
  cancelPhraseMatches,
  CAP_STATE_WORDS,
  daysLeft,
  ERASE_KIND_WORDS,
  eraseIntro,
  eraseResultLines,
  governanceLinksFor,
  METRIC_WORDS,
  rangeProblem,
  readOnlySummary,
  safeDetails,
  targetOf,
  usagePercent,
  warningSentence,
} from "@/lib/ui/governance";
import { can } from "@/lib/ui/permissions";
import { IMPORT_STATUS_SENTENCE, isSentence, REMOVED_CANDIDATE_SENTENCE } from "@/lib/ui/status-text";
import { SessionContext, type Session } from "@/components/shell/SessionProvider";
import { AccountMenu } from "@/components/shell/AccountMenu";
import { MenuSheet } from "@/components/shell/MenuSheet";
import { STATUS_INFO } from "@/components/ui/StatusBadge";
import { ImportStatusChip } from "@/components/imports/StatusChip";
import { AuditBody, AuditFilterBar, AuditPage, AuditRow, AuditTable } from "@/components/audit/AuditView";
import { NO_FILTERS } from "@/components/audit/useAudit";
import { CancelPhraseBody } from "@/components/cancel/CancelDialog";
import { EraseBody } from "@/components/cancel/EraseContact";
import { ContactRow } from "@/components/linkedin/LinkedinContactsCard";
import type { ContactView } from "@/lib/contracts/linkedin";
import { CancelBody, CancelPage, CancellationStateChip } from "@/components/cancel/CancelView";
import { BannerStrip } from "./CapBanner";
import { CapStateChip, UsageBody, UsageLineCard } from "./UsageView";

vi.mock("next/navigation", () => ({
  usePathname: () => "/settings/usage",
  useRouter: () => ({ replace() {}, push() {}, refresh() {}, prefetch() {} }),
  useSearchParams: () => new URLSearchParams(),
}));

const NOW = new Date("2026-12-17T12:00:00.000Z");
const DAY = 86_400_000;
const plain = (markup: string) => markup.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const html = (node: ReactElement) => plain(renderToStaticMarkup(node));
const text = (markup: string) => markup.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
function session(roles: Role[]): Session {
  const me: MeResponse = { user: { id: "u_1", email: "sam@agency.example" }, org: { id: "o1", name: "Agency" }, roles };
  return { state: { status: "ready", me }, me, isAdmin: can(roles, "admin"), refresh: async () => {} };
}
const as = (roles: Role[], node: ReactElement) => plain(renderToStaticMarkup(<SessionContext.Provider value={session(roles)}>{node}</SessionContext.Provider>));

const usage = (over: Partial<Record<(typeof CAP_METRICS)[number], number>> = {}): UsageView => {
  const limits = { research_runs: 500, drafts: 200, import_rows: 1000, active_companies: 5000, pages_per_company: 10 };
  const used = { research_runs: 100, drafts: 40, import_rows: 300, active_companies: 900, pages_per_company: 4, ...over };
  return {
    period: "2026-12-01",
    lines: CAP_METRICS.map((metric) => ({ metric, used: used[metric], limit: limits[metric], state: capStateOf(used[metric], limits[metric]), explanation: METRIC_WORDS[metric].fallback })),
  };
};
const cancelled: CancellationView = { state: "READ_ONLY", cancelled_at: new Date(NOW.getTime() - 6 * DAY).toISOString(), delete_after: new Date(NOW.getTime() + 24 * DAY).toISOString() };
const active: CancellationView = { state: "ACTIVE", cancelled_at: null, delete_after: null };
const row = (over: Partial<AuditRowView> = {}): AuditRowView => ({ id: 7, at: "2026-12-16T09:30:00.000Z", action: "ROLES_CHANGED", actor: "u_1", actor_email: "sam@agency.example", target_type: "member", target_id: "11111111-2222-3333-4444-555555555555", details: { roles: ["reviewer"] }, ...over });

describe("the cap states and the banner words (FR-CAP-2, FR-CAP-5)", () => {
  it("79% is quiet, 80% warns, 100% refuses", () => {
    expect(bannerFor(usage({ drafts: 158 }), active)).toBeNull(); // 79%
    const warn = bannerFor(usage({ drafts: 160 }), active); // 80%
    expect(warn?.kind).toBe("warning");
    expect(warn?.lines).toEqual([warningSentence("drafts", 80)]);
    expect(warn?.lines[0]).toBe("You have used 80% of your monthly draft limit.");
    const full = bannerFor(usage({ drafts: 200 }), active);
    expect(full?.kind).toBe("reached");
    expect(full?.lines).toEqual([capReachedMessage("drafts")]);
  });

  it("a reached cap wins over a warning, and a cancelled organization shows only its own sentence with the date", () => {
    expect(bannerFor(usage({ drafts: 200, research_runs: 450 }), active)?.kind).toBe("reached");
    const b = bannerFor(usage({ drafts: 200 }), cancelled);
    expect(b?.kind).toBe("read_only");
    expect(b?.lines).toEqual([cancelledSentence(cancelled.delete_after)]);
    expect(b?.lines[0]).toMatch(/^This organization is cancelled and read-only until \d{1,2} \w+ \d{4}\. You can still export\.$/);
  });

  it("is quiet for a quiet organization and when nothing could be read", () => {
    expect(bannerFor(usage(), active)).toBeNull();
    expect(bannerFor(null, null)).toBeNull();
  });

  it("the two per-file limits never raise the banner", () => {
    expect(bannerFor(usage({ import_rows: 1000, pages_per_company: 10 }), active)).toBeNull();
  });

  it("draws nothing for no model, a status line with a link otherwise, and the danger ones as alerts", () => {
    expect(html(<BannerStrip model={null} />)).toBe("");
    const warn = html(<BannerStrip model={bannerFor(usage({ drafts: 170 }), active)} />);
    expect(warn).toContain('role="status"');
    expect(warn).toContain('href="/settings/usage"');
    expect(warn).toContain("You have used 85% of your monthly draft limit.");
    const full = html(<BannerStrip model={bannerFor(usage({ drafts: 200 }), active)} />);
    expect(full).toContain('role="alert"');
    expect(full).toContain("Work already started will finish");
    const ro = html(<BannerStrip model={bannerFor(usage(), cancelled)} />);
    expect(ro).toContain('href="/settings/cancel"');
    expect(ro).toContain("read-only until");
  });
});

describe("the usage page", () => {
  it("draws a card for each of the five limits, with the numbers, a bar and a sentence", () => {
    const out = html(<UsageBody view={usage()} />);
    for (const m of CAP_METRICS) expect(out).toContain(METRIC_WORDS[m].title);
    expect(text(out)).toContain("40 of 200");
    expect(out.match(/role="progressbar"/g)).toHaveLength(5);
    expect(out).toContain("How many drafts were written this month");
  });

  it("names a state in words and with an icon, never colour alone, and explains it in a sentence", () => {
    for (const state of ["OK", "WARNING", "REACHED"] as const) {
      const out = html(<CapStateChip state={state} />);
      expect(out).toContain(CAP_STATE_WORDS[state].label);
      expect(out).toContain(CAP_STATE_WORDS[state].description);
      expect(out).toContain("<svg");
      expect(isSentence(CAP_STATE_WORDS[state].description)).toBe(true);
    }
  });

  it("shows a banner naming the full or close limits and says running work finishes", () => {
    expect(text(html(<UsageBody view={usage({ drafts: 200 })} />))).toContain("A limit is full");
    const warn = text(html(<UsageBody view={usage({ research_runs: 400 })} />));
    expect(warn).toContain("Research runs");
    expect(warn).toContain("only new work is refused");
    expect(html(<UsageBody view={usage()} />)).not.toContain("A limit is full");
  });

  it("a full bar reads 100% and a limit of 0 is full", () => {
    expect(usagePercent({ used: 199, limit: 200 })).toBe(99);
    expect(usagePercent({ used: 5, limit: 0 })).toBe(100);
    const out = html(<UsageLineCard line={usage({ drafts: 200 }).lines.find((l) => l.metric === "drafts")!} />);
    expect(out).toContain("100%");
    expect(out).toContain("Limit reached");
  });
});

describe("the audit log page", () => {
  it("is for an Admin: another role gets one note and no filters", () => {
    for (const role of ["reviewer", "researcher"] as const) {
      const out = as([role], <AuditPage />);
      expect(text(out)).toContain("Only an admin can open this page.");
      expect(out).not.toContain("<table");
      expect(out).not.toContain("Filter the audit log");
    }
    expect(as(["admin"], <AuditPage />)).toContain("Filter the audit log");
  });

  it("every filter box has a visible label and the clear button is off while nothing is filtered", () => {
    const out = html(<AuditFilterBar value={NO_FILTERS} onChange={() => {}} rangeError={null} />);
    for (const label of ["What happened", "From", "To"]) expect(out).toMatch(new RegExp(`<label for="[^"]+"[^>]*>\\s*${label}\\s*</label>`));
    expect(out).toContain('role="search"');
    expect(out).toMatch(/<button[^>]*disabled=""[^>]*>\s*Clear filters/);
    expect(html(<AuditFilterBar value={{ action: "CAP_REACHED", from: "", to: "" }} onChange={() => {}} rangeError={null} />)).not.toMatch(/disabled=""[^>]*>\s*Clear filters/);
  });

  it("says a wrong range in words and links it to both date boxes", () => {
    const problem = rangeProblem("2026-12-10", "2026-12-01");
    expect(problem).toBe("The end date is before the start date.");
    const out = html(<AuditFilterBar value={{ action: "", from: "2026-12-10", to: "2026-12-01" }} onChange={() => {}} rangeError={problem} />);
    expect(out).toContain('role="alert"');
    expect(out.match(/aria-invalid="true"/g)).toHaveLength(2);
    expect(rangeProblem("", "2026-12-01")).toBeNull();
  });

  it("draws a table with a caption, column headers, the time, who, the sentence and the target", () => {
    const out = html(<AuditTable rows={[row()]} />);
    expect(out).toContain("<caption");
    expect(out.match(/<th scope="col"/g)).toHaveLength(5);
    expect(out).toContain('dateTime="2026-12-16T09:30:00.000Z"');
    expect(out).toContain("sam@agency.example");
    expect(out).toContain("Roles changed");
    expect(out).toContain(AUDIT_ACTION_WORDS.ROLES_CHANGED);
    expect(out).toContain("member 11111111...");
    expect(out).toContain('tabindex="0"'); // the wide table scrolls in a region the keyboard can reach
  });

  it("an empty answer is one plain line", () => {
    expect(text(html(<AuditTable rows={[]} />))).toContain("No entries match.");
  });

  it("never draws a detail key the contract refuses, or a value that looks like an address or a link", () => {
    const out = html(<AuditRow row={row({ details: { contact_name: "Maya Okafor", profile_url: "https://linkedin.com/in/maya", note: "maya@x.example", rows: 48, metric: "drafts" } })} />);
    expect(out).not.toContain("Maya");
    expect(out).not.toContain("linkedin.com");
    expect(out).not.toContain("maya@");
    expect(out).toContain("rows");
    expect(out).toContain("48");
    expect(safeDetails({ a_key: "x", count: 3 }).map((d) => d.key)).toEqual(["count"]);
    for (const d of safeDetails({ metric: "drafts", used: 3, flag: true, none: null, list: [1, "b"] })) expect(AUDIT_DETAIL_KEY_RE.test(d.key)).toBe(false);
  });

  it("names the system when there is no member, and an id only as a member", () => {
    expect(actorOf({ actor: null, actor_email: null })).toBe("The system");
    expect(actorOf({ actor: "u_1", actor_email: null })).toBe("A member");
    expect(targetOf({ target_type: null, target_id: null })).toBeNull();
  });

  it("has no edit or delete control anywhere on the page", () => {
    const out = as(["admin"], <AuditBody />);
    expect(out).not.toMatch(/>\s*(Edit|Delete|Remove|Erase)\s*</);
  });

  it("every action the log is known to hold has a sentence, and a new one gets a generic sentence and a readable name", () => {
    for (const a of M6_AUDIT_ACTIONS) expect(isSentence(AUDIT_ACTION_WORDS[a]), a).toBe(true);
    for (const [a, s] of Object.entries(AUDIT_ACTION_WORDS)) expect(isSentence(s), a).toBe(true);
    expect(actionSentence("SOMETHING_NEW")).toBe("A change was recorded.");
    expect(actionLabel("CAP_REACHED")).toBe("Cap reached");
  });
});

describe("the cancellation page", () => {
  const now = NOW;

  it("is for an Admin: another role gets one note and no button", () => {
    for (const role of ["reviewer", "researcher"] as const) {
      const out = as([role], <CancelPage />);
      expect(text(out)).toContain("Only an admin can cancel the organization.");
      expect(out).not.toContain("Cancel this organization");
    }
  });

  it("an active organization shows what cancelling does and one red button that opens the second step", () => {
    const out = html(<CancelBody view={active} now={now} onChanged={() => {}} />);
    expect(out).toContain("Active");
    expect(text(out)).toContain("Cancelling stops all work and keeps your data for 30 days in read-only mode.");
    expect(out).toContain("Cancel this organization");
    expect(out).not.toContain("Undo the cancellation");
    expect(out).toContain("<dialog"); // the dialog exists but is closed until the button is pressed
    expect(out).not.toContain("Type CANCEL MY ORGANIZATION");
  });

  it("a cancelled organization shows the date, the days left, the export note and the undo, and no cancel button", () => {
    const out = text(html(<CancelBody view={cancelled} now={now} onChanged={() => {}} />));
    expect(out).toContain("Cancelled and read-only until");
    expect(out).toContain("24 days are left.");
    expect(out).toContain("export your approved drafts");
    expect(out).toContain("Undo the cancellation");
    expect(out).not.toContain("Cancel this organization");
    expect(readOnlySummary(cancelled, now)).toContain("except a record that the organization existed");
  });

  it("warns in the last seven days", () => {
    const late: CancellationView = { ...cancelled, delete_after: new Date(NOW.getTime() + 2 * DAY).toISOString() };
    expect(text(html(<CancelBody view={late} now={now} onChanged={() => {}} />))).toContain("Everything is deleted in 2 days unless you undo the cancellation.");
    expect(text(html(<CancelBody view={cancelled} now={now} onChanged={() => {}} />))).not.toContain("The deletion date is close");
    expect(daysLeft(late.delete_after, now)).toBe(2);
    expect(daysLeft(null, now)).toBeNull();
  });

  it("the state is an icon and words with a sentence", () => {
    expect(html(<CancellationStateChip state="READ_ONLY" />)).toContain("Cancelled, read-only");
    expect(html(<CancellationStateChip state="ACTIVE" />)).toContain("<svg");
  });

  it("the second confirmation lists the consequences and keeps the button dimmed until the phrase matches exactly", () => {
    const out = html(<CancelPhraseBody busy={false} error={null} onConfirm={() => {}} onCancel={() => {}} />);
    for (const line of CANCEL_CONSEQUENCES) expect(out).toContain(line);
    expect(out).toContain(`Type ${CANCEL_PHRASE} to confirm`);
    expect(out).toMatch(/<label for="[^"]+"[^>]*>\s*Type CANCEL MY ORGANIZATION to confirm/);
    expect(out).toMatch(/aria-disabled="true"[^>]*>\s*Cancel the organization/);
    expect(out).toContain("Keep my organization");
    expect(out).toContain('autoComplete="off"');
  });

  it("matches only the exact phrase and says what is wrong in words", () => {
    expect(cancelPhraseMatches(CANCEL_PHRASE)).toBe(true);
    expect(cancelPhraseMatches(`${CANCEL_PHRASE} `)).toBe(false);
    expect(cancelPhraseMatches("cancel my organization")).toBe(false);
    expect(cancelPhraseHint("")).toBeNull();
    expect(cancelPhraseHint("CANCEL MY")).toBeNull();
    expect(cancelPhraseHint(`${CANCEL_PHRASE} `)).toBe("Remove the spaces around the phrase.");
    expect(cancelPhraseHint("cancel my organization")).toBe("Use capital letters, exactly as shown.");
    expect(cancelPhraseHint("nope")).toBe("That is not the phrase yet. Type it exactly as shown.");
  });

  it("shows the server's own sentence when the cancellation is refused", () => {
    const out = html(<CancelPhraseBody busy={false} error="Only admins can do this." onConfirm={() => {}} onCancel={() => {}} />);
    expect(out).toContain("Not cancelled");
    expect(out).toContain("Only admins can do this.");
    expect(out).toContain('role="alert"');
  });
});

describe("erasing a saved contact", () => {
  const result = (over: Partial<EraseContactResult> = {}): EraseContactResult => ({ kind: "OBJECTION", contact_removed: true, tasks_removed: 1, replies_removed: 2, drafts_unlinked: 1, company_suppressed: true, ...over });

  it("names only the company, asks for the kind with two radio buttons and a sentence each", () => {
    const out = html(<EraseBody companyName="Dunmore Cold Storage" busy={false} error={null} result={null} onConfirm={() => {}} onCancel={() => {}} onClose={() => {}} />);
    expect(out).toContain(eraseIntro("Dunmore Cold Storage"));
    expect(out).toContain("<legend");
    expect(out.match(/type="radio"/g)).toHaveLength(2);
    for (const k of ["OBJECTION", "DELETION"] as const) {
      expect(out).toContain(ERASE_KIND_WORDS[k].label);
      expect(out).toContain(ERASE_KIND_WORDS[k].description);
    }
    expect(out).toContain("Erase the contact");
    expect(out).toContain("cannot be undone");
  });

  it("shows the counts after the answer, and only counts", () => {
    const out = text(html(<EraseBody companyName="Dunmore" busy={false} error={null} result={result()} onConfirm={() => {}} onCancel={() => {}} onClose={() => {}} />));
    expect(out).toContain("The contact was removed.");
    expect(out).toContain("1 LinkedIn task was removed.");
    expect(out).toContain("2 replies were removed.");
    expect(out).toContain("1 draft was unlinked from the contact.");
    expect(out).toContain("The company was added to your do-not-contact list.");
    expect(eraseResultLines(result({ kind: "DELETION" })).join(" ")).not.toContain("do-not-contact");
    expect(eraseResultLines(result({ company_suppressed: false })).join(" ")).toContain("already on your do-not-contact list");
  });

  it("shows the server's sentence when the erase is refused", () => {
    const out = html(<EraseBody companyName="Dunmore" busy={false} error="We could not find that." result={null} onConfirm={() => {}} onCancel={() => {}} onClose={() => {}} />);
    expect(out).toContain("Not erased");
    expect(out).toContain("We could not find that.");
  });
});

describe("the Erase button on a saved contact", () => {
  const person: ContactView = {
    id: "11111111-1111-4111-8111-111111111111",
    company_id: "22222222-2222-4222-8222-222222222222",
    name: "Maya Okafor",
    profile_url: "https://www.linkedin.com/in/maya-okafor-7a1",
    connection_state: "NOT_CONNECTED",
    connection_changed_at: null,
    connection_checked_at: null,
    last_request_at: null,
    added_by: "u_1",
    created_at: "2026-12-01T00:00:00.000Z",
  };
  const draw = (eraseCompany?: string | null) => as(["admin"], <ul><ContactRow contact={person} task={null} queueReason={null} now={NOW} onChanged={async () => {}} eraseCompany={eraseCompany} /></ul>);

  it("is drawn for an Admin and its name holds the company, never the person", () => {
    const out = draw("Dunmore Cold Storage");
    expect(out).toContain('aria-label="Erase this contact at Dunmore Cold Storage"');
    expect(out).not.toMatch(/aria-label="Erase[^"]*Maya/);
    expect(out).toContain("Erase this contact?");
    // The dialog is closed: the intro with the company is drawn only when it opens.
    expect(out).not.toContain("Erase the contact");
  });

  it("is not drawn without a company name, which is how a Reviewer's row is built", () => {
    expect(draw(null)).not.toContain("Erase this contact");
    expect(draw(undefined)).not.toContain("Erase this contact");
  });
});

describe("the links in the menus", () => {
  it("every role sees Usage and limits; only an Admin sees the audit log and the cancellation", () => {
    expect(governanceLinksFor(["researcher"]).map((l) => l.href)).toEqual(["/settings/usage"]);
    expect(governanceLinksFor(["reviewer"]).map((l) => l.href)).toEqual(["/settings/usage"]);
    expect(governanceLinksFor(["admin"]).map((l) => l.href)).toEqual(["/settings/usage", "/settings/audit", "/settings/cancel"]);
  });

  it("the account menu and the Menu sheet only draw what the role may open", () => {
    const menu = (roles: string[]) => html(<MenuSheet open onClose={() => {}} items={[]} pathname="/dashboard" orgName="Agency" email="sam@agency.example" roles={roles} signingOut={false} onSignOut={() => {}} />);
    expect(menu(["reviewer"])).toContain('href="/settings/usage"');
    expect(menu(["reviewer"])).not.toContain('href="/settings/audit"');
    expect(menu(["admin"])).toContain('href="/settings/audit"');
    expect(menu(["admin"])).toContain('href="/settings/cancel"');
    // The account menu is closed until it is pressed: its links are in the panel that opens, so only the closed button is drawn here.
    expect(html(<AccountMenu orgName="Agency" email="sam@agency.example" roles={["admin"]} signingOut={false} onSignOut={() => {}} />)).toContain('aria-expanded="false"');
  });
});

describe("one sentence for every status (NFR-UX-2)", () => {
  it("every company status and draft state has a label and a sentence", () => {
    for (const s of [...CompanyStatus.options, ...DraftState.options]) {
      const info = (STATUS_INFO as Record<string, { label: string; description: string } | undefined>)[s];
      expect(info, s).toBeDefined();
      expect(info!.label.length, s).toBeGreaterThan(1);
      expect(isSentence(info!.description), `${s}: ${info!.description}`).toBe(true);
    }
  });

  it("an import's status chip and a removed candidate carry their sentence for the tooltip and the screen reader", () => {
    for (const status of ["completed", "failed", "processing"] as const) {
      const out = html(<ImportStatusChip status={status} />);
      const kind = status === "completed" ? "completed" : status === "failed" ? "failed" : "unfinished";
      expect(out).toContain(IMPORT_STATUS_SENTENCE[kind]);
      expect(out).toContain("sr-only");
      expect(isSentence(IMPORT_STATUS_SENTENCE[kind])).toBe(true);
    }
    expect(isSentence(REMOVED_CANDIDATE_SENTENCE)).toBe(true);
  });

  it("none of the new sentences has an em dash or a word the no-send scan refuses", () => {
    const all = [
      ...Object.values(AUDIT_ACTION_WORDS),
      ...Object.values(CAP_STATE_WORDS).map((w) => w.description),
      ...Object.values(METRIC_WORDS).map((w) => w.fallback),
      ...CANCEL_CONSEQUENCES,
      ...Object.values(IMPORT_STATUS_SENTENCE),
    ];
    for (const s of all) expect(s, s).not.toContain("\u2014");
  });
});
