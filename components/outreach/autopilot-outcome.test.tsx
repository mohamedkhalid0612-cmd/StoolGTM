/**
 * The outcome of an outreach record that Autopilot recorded (CR-018 phases F3 and F4), drawn to static markup: the tag "Recorded by Autopilot" next to an outcome the system set after it read a
 * reply, the longer words for a meeting the system saw confirmed, nothing extra for an outcome a person set, and the same chip in the list, on the phone cards, in the company history and in
 * the outcome selector. The meaning of the outcome does not change; only who recorded it. Owner: WS-FE.
 */
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { MeResponse } from "@/lib/contracts/org";
import type { OutreachMessageView } from "@/lib/contracts/outreach";
import type { Role } from "@/lib/contracts/status";
import { can } from "@/lib/ui/permissions";
import { MEETING_BY_AUTOPILOT_LABEL, outcomeLabelFor, OUTCOME_INFO, RECORDED_BY_AUTOPILOT_DESCRIPTION, RECORDED_BY_AUTOPILOT_LABEL, recordedByAutopilot } from "@/lib/ui/outreach";
import { SessionContext, type Session } from "@/components/shell/SessionProvider";
import { CompanyOutreachItem } from "./CompanyOutreachCard";
import { OutreachCards, OutreachTable } from "./OutreachList";
import { OutcomeChip, OutcomeSelect } from "./parts";

vi.mock("next/navigation", () => ({
  usePathname: () => "/outreach",
  useRouter: () => ({ replace() {}, push() {}, refresh() {}, prefetch() {} }),
  useSearchParams: () => new URLSearchParams(),
}));

const words = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .replace(/ ([,.])/g, "$1")
    .trim();
const DASHES = /[\u2013\u2014]/;
const count = (haystack: string, needle: string) => haystack.split(needle).length - 1;

function session(roles: Role[]): Session {
  const me: MeResponse = { user: { id: "u1", email: "sam@agency.example" }, org: { id: "o1", name: "Agency" }, roles };
  return { state: { status: "ready", me }, me, isAdmin: can(roles, "admin"), refresh: async () => {} };
}
const inSession = (roles: Role[], node: React.ReactNode) => renderToStaticMarkup(<SessionContext.Provider value={session(roles)}>{node}</SessionContext.Provider>);

const message = (over: Partial<OutreachMessageView> = {}): OutreachMessageView => ({
  id: "m1",
  draft_id: "00000000-0000-4000-8000-000000000008",
  company_id: "00000000-0000-4000-8000-0000000000c1",
  company_name: "Riverside Cold Storage",
  domain: "riverside.example",
  country: "GB",
  channel: "linkedin",
  sent_on: "2026-12-12",
  sent_by_you: true,
  outcome: null,
  outcome_at: null,
  follow_up_on: null,
  follow_up_due: false,
  company_note: null,
  can_update: false,
  created_at: "2026-12-12T09:00:00.000Z",
  ...over,
});

describe("who recorded the outcome", () => {
  it("only an outcome that is set and recorded by Autopilot counts", () => {
    expect(recordedByAutopilot({ outcome: "REPLIED", outcome_source: "autopilot" })).toBe(true);
    expect(recordedByAutopilot({ outcome: "REPLIED", outcome_source: "person" })).toBe(false);
    expect(recordedByAutopilot({ outcome: "REPLIED" })).toBe(false);
    expect(recordedByAutopilot({ outcome: null, outcome_source: "autopilot" })).toBe(false);
  });

  it("a meeting Autopilot saw confirmed has longer words; every other outcome keeps its label", () => {
    expect(outcomeLabelFor("MEETING", "autopilot")).toBe("Meeting booked (Autopilot saw the confirmation)");
    expect(outcomeLabelFor("MEETING", "person")).toBe(OUTCOME_INFO.MEETING.label);
    expect(outcomeLabelFor("REPLIED", "autopilot")).toBe(OUTCOME_INFO.REPLIED.label);
    expect(outcomeLabelFor(null, "autopilot")).toBe(OUTCOME_INFO[""].label);
  });

  it("the words have no em dash or en dash", () => {
    expect(`${RECORDED_BY_AUTOPILOT_LABEL} ${RECORDED_BY_AUTOPILOT_DESCRIPTION} ${MEETING_BY_AUTOPILOT_LABEL}`).not.toMatch(DASHES);
  });
});

describe("the read-only chip", () => {
  it("shows the tag next to a reply Autopilot recorded", () => {
    const out = renderToStaticMarkup(<OutcomeChip outcome="REPLIED" source="autopilot" />);
    expect(words(out)).toContain(OUTCOME_INFO.REPLIED.label);
    expect(words(out)).toContain(RECORDED_BY_AUTOPILOT_LABEL);
  });

  it("a meeting reads with the longer words and the tag", () => {
    const out = renderToStaticMarkup(<OutcomeChip outcome="MEETING" source="autopilot" />);
    expect(words(out)).toContain(MEETING_BY_AUTOPILOT_LABEL);
    expect(words(out)).toContain(RECORDED_BY_AUTOPILOT_LABEL);
  });

  it("an outcome a person set, a missing source and no outcome show nothing extra", () => {
    for (const source of ["person", null, undefined] as const) {
      const out = renderToStaticMarkup(<OutcomeChip outcome="MEETING" source={source} />);
      expect(words(out)).not.toContain("Autopilot");
    }
    expect(words(renderToStaticMarkup(<OutcomeChip outcome={null} source="autopilot" />))).not.toContain("Autopilot");
  });
});

describe("the lists", () => {
  const rows = [
    message({ id: "a", company_name: "Atlas Pallets", outcome: "REPLIED", outcome_at: "2026-12-14T10:00:00.000Z", outcome_source: "autopilot" }),
    message({ id: "b", company_name: "Riverside Cold Storage", outcome: "MEETING", outcome_at: "2026-12-15T10:00:00.000Z", outcome_source: "autopilot" }),
    message({ id: "c", company_name: "Kestrel Freight", outcome: "REPLIED", outcome_at: "2026-12-14T10:00:00.000Z", outcome_source: "person" }),
  ];

  it("the table and the phone cards say 'Recorded by Autopilot' on the two Autopilot rows and not on the person's row", () => {
    for (const out of [inSession(["reviewer"], <OutreachTable items={rows} onSaved={() => {}} />), inSession(["reviewer"], <OutreachCards items={rows} onSaved={() => {}} />)]) {
      expect(count(words(out), RECORDED_BY_AUTOPILOT_LABEL)).toBe(2);
      expect(words(out)).toContain(MEETING_BY_AUTOPILOT_LABEL);
    }
  });

  it("the company history shows the same tag", () => {
    const out = inSession(["reviewer"], <CompanyOutreachItem message={rows[1]} />);
    expect(words(out)).toContain(MEETING_BY_AUTOPILOT_LABEL);
    expect(words(out)).toContain(RECORDED_BY_AUTOPILOT_LABEL);
  });

  it("a person who may change the outcome still gets the selector, with the tag beside it", () => {
    const out = inSession(["reviewer"], <OutcomeSelect message={rows[1]} onSaved={() => {}} />);
    expect(out).toContain("<select");
    expect(words(out)).toContain(RECORDED_BY_AUTOPILOT_LABEL);
    expect(words(out)).toContain(MEETING_BY_AUTOPILOT_LABEL);
  });
});
