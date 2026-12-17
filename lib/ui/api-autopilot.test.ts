/**
 * The Autopilot client against the practice-mode server (lib/ui/mocks/autopilot.ts), which follows lib/contracts/autopilot.ts and project-docs/cr018-kickoff.md: every role reads the
 * settings, the status and the summary; only an Admin writes the settings and uses Pause and Resume; the held list is for a Reviewer or Admin (a Researcher gets 403, because it names
 * companies); turning Autopilot on needs the typed phrase (409 without it); a number above its ceiling is a 400; Resume while Autopilot is off is a 409. Nothing here runs the loop or
 * talks to LinkedIn: the mock only holds numbers. Owner: WS-FE.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupServer } from "msw/node";
import {
  AUTOPILOT_CONFIRMATION_PHRASE,
  AUTOPILOT_HOLD_REASONS,
  AUTOPILOT_LIMIT_CEILINGS,
  AutopilotHeldList,
  AutopilotSettingsView,
  AutopilotStatus,
  type AutopilotSettingsInput,
} from "@/lib/contracts/autopilot";
import type { Role } from "@/lib/contracts/status";
import { ApiClientError, setApiBaseUrl } from "./api";
import { autopilotApi } from "./api-autopilot";
import { AUTOPILOT_CONFIRMATION_MESSAGE, AUTOPILOT_RESUME_OFF_MESSAGE, autopilotState } from "./mocks/autopilot";
import { seedAutopilot } from "./mocks/autopilot-seed";
import { createHandlers } from "./mocks/handlers";
import { createMockDb } from "./mocks/state";

const db = createMockDb({ signedIn: true });
const server = setupServer(...createHandlers(db));

beforeAll(() => {
  setApiBaseUrl("http://localhost:3000");
  server.listen({ onUnhandledRequest: "error" });
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function fresh(seed: string, roles: Role[] = ["admin"]) {
  Object.assign(db, createMockDb({ signedIn: true, roles }));
  db.linkedin = undefined; // Object.assign keeps keys the new database does not have
  db.autopilot = undefined;
  seedAutopilot(db, seed);
}
beforeEach(() => fresh("autopilot"));

const input = (over: Partial<AutopilotSettingsInput> = {}): AutopilotSettingsInput => ({ enabled: true, min_band: "HIGH", discovery_runs_per_day: 1, companies_per_day: 3, follow_up_after_days: 5, ...over });
const refusal = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof ApiClientError) return e;
    throw e;
  }
  throw new Error("expected the call to be refused");
};

describe("reading (every role)", () => {
  for (const roles of [["admin"], ["reviewer"], ["researcher"]] as Role[][]) {
    it(`${roles[0]} reads the settings with their ceilings, the status and the summary`, async () => {
      fresh("autopilot", roles);
      const settings = AutopilotSettingsView.parse(await autopilotApi.getSettings());
      expect(settings.ceilings).toEqual({ discovery_runs_per_day: AUTOPILOT_LIMIT_CEILINGS.discovery_runs_per_day, companies_per_day: AUTOPILOT_LIMIT_CEILINGS.companies_per_day });
      const status = AutopilotStatus.parse(await autopilotApi.status());
      expect(status.state).toBe("RUNNING");
      const summary = await autopilotApi.summary();
      expect(summary.numbers.companies_started).toBeGreaterThan(0);
    });
  }

  it("an organization that never saved settings reads the defaults, with Autopilot off", async () => {
    Object.assign(db, createMockDb({ signedIn: true }));
    db.autopilot = undefined;
    const settings = await autopilotApi.getSettings();
    expect(settings).toMatchObject({ enabled: false, min_band: "HIGH", paused: false });
    expect((await autopilotApi.status()).state).toBe("OFF");
    expect((await autopilotApi.status()).today.released).toBe(0);
  });

  it("the empty sample set is on and able to work, with zeros and nothing held", async () => {
    fresh("autopilot-empty");
    expect((await autopilotApi.status()).state).toBe("RUNNING");
    expect((await autopilotApi.status()).held_total).toBe(0);
  });

  it("the sample sets show each of the four states", async () => {
    const states: Record<string, string> = { autopilot: "RUNNING", "autopilot-off": "OFF", "autopilot-paused": "PAUSED", "autopilot-blocked": "BLOCKED" };
    for (const [seed, state] of Object.entries(states)) {
      fresh(seed);
      expect((await autopilotApi.status()).state, seed).toBe(state);
    }
    fresh("autopilot-blocked");
    const blocked = await autopilotApi.status();
    expect(blocked.blocked_by.length).toBeGreaterThan(0);
  });

  it("a day other than today has its own numbers, and a day nothing ran has zeros", async () => {
    const summary = await autopilotApi.summary("2020-01-01");
    expect(summary.day).toBe("2020-01-01");
    expect(Object.values(summary.numbers).every((n) => n === 0)).toBe(true);
  });
});

describe("writing the settings (Admin only)", () => {
  it("an Admin saves new numbers while Autopilot stays where it is, with no phrase", async () => {
    fresh("autopilot");
    const saved = await autopilotApi.saveSettings(input({ companies_per_day: 7 }));
    expect(saved).toMatchObject({ enabled: true, companies_per_day: 7 });
    expect((await autopilotApi.getSettings()).companies_per_day).toBe(7);
  });

  it("switching on without the phrase is refused (409) and nothing changes; with the phrase it works", async () => {
    fresh("autopilot-off");
    const err = await refusal(autopilotApi.saveSettings(input()));
    expect(err.status).toBe(409);
    expect(err.message).toBe(AUTOPILOT_CONFIRMATION_MESSAGE);
    expect((await autopilotApi.getSettings()).enabled).toBe(false);
    const wrong = await refusal(autopilotApi.saveSettings(input({ confirmation: "start autopilot" })));
    expect(wrong.status).toBe(409);
    expect((await autopilotApi.getSettings()).enabled).toBe(false);
    const on = await autopilotApi.saveSettings(input({ confirmation: AUTOPILOT_CONFIRMATION_PHRASE }));
    expect(on.enabled).toBe(true);
    expect((await autopilotApi.status()).state).toBe("RUNNING");
  });

  it("switching off needs no phrase", async () => {
    fresh("autopilot");
    const off = await autopilotApi.saveSettings(input({ enabled: false }));
    expect(off.enabled).toBe(false);
    expect((await autopilotApi.status()).state).toBe("OFF");
  });

  it("the phrase is never stored or sent back", async () => {
    fresh("autopilot-off");
    const on = await autopilotApi.saveSettings(input({ confirmation: AUTOPILOT_CONFIRMATION_PHRASE }));
    expect(JSON.stringify(on)).not.toContain(AUTOPILOT_CONFIRMATION_PHRASE);
    expect(JSON.stringify(autopilotState(db))).not.toContain(AUTOPILOT_CONFIRMATION_PHRASE);
  });

  it("a number above its ceiling, a band that is not allowed and a follow-up delay outside 2 to 30 days are 400 with the field named", async () => {
    fresh("autopilot");
    const tooMany = await refusal(autopilotApi.saveSettings(input({ companies_per_day: AUTOPILOT_LIMIT_CEILINGS.companies_per_day + 1 })));
    expect(tooMany.status).toBe(400);
    expect(Object.keys(tooMany.fields)).toContain("companies_per_day");
    const tooManyRuns = await refusal(autopilotApi.saveSettings(input({ discovery_runs_per_day: AUTOPILOT_LIMIT_CEILINGS.discovery_runs_per_day + 1 })));
    expect(Object.keys(tooManyRuns.fields)).toContain("discovery_runs_per_day");
    const lowBand = await refusal(autopilotApi.saveSettings({ ...input(), min_band: "LOW" } as unknown as AutopilotSettingsInput));
    expect(Object.keys(lowBand.fields)).toContain("min_band");
    for (const days of [1, 31]) {
      const e = await refusal(autopilotApi.saveSettings(input({ follow_up_after_days: days })));
      expect(Object.keys(e.fields), String(days)).toContain("follow_up_after_days");
    }
    expect((await autopilotApi.getSettings()).companies_per_day).toBe(3);
  });

  for (const roles of [["reviewer"], ["researcher"]] as Role[][]) {
    it(`a ${roles[0]} cannot write the settings (403) and the settings stay as they were`, async () => {
      fresh("autopilot-off", roles);
      const err = await refusal(autopilotApi.saveSettings(input({ confirmation: AUTOPILOT_CONFIRMATION_PHRASE })));
      expect(err.status).toBe(403);
      expect((await autopilotApi.getSettings()).enabled).toBe(false);
    });
  }
});

describe("Pause and Resume (Admin only)", () => {
  it("Pause stops it at once and says who: a person; Resume starts it again", async () => {
    fresh("autopilot");
    const paused = await autopilotApi.control("PAUSE");
    expect(paused).toMatchObject({ paused: true, pause_reason: "MANUAL" });
    expect(paused.paused_at).not.toBeNull();
    expect((await autopilotApi.status()).state).toBe("PAUSED");
    const resumed = await autopilotApi.control("RESUME");
    expect(resumed).toMatchObject({ paused: false, pause_reason: null, paused_at: null });
    expect((await autopilotApi.status()).state).toBe("RUNNING");
  });

  it("Resume while Autopilot is off is a 409 with the plain sentence", async () => {
    fresh("autopilot-off");
    const err = await refusal(autopilotApi.control("RESUME"));
    expect(err.status).toBe(409);
    expect(err.message).toBe(AUTOPILOT_RESUME_OFF_MESSAGE);
  });

  for (const roles of [["reviewer"], ["researcher"]] as Role[][]) {
    it(`a ${roles[0]} cannot Pause or Resume (403)`, async () => {
      fresh("autopilot", roles);
      expect((await refusal(autopilotApi.control("PAUSE"))).status).toBe(403);
      fresh("autopilot-paused", roles);
      expect((await refusal(autopilotApi.control("RESUME"))).status).toBe(403);
      expect((await autopilotApi.status()).state).toBe("PAUSED");
    });
  }
});

describe("the held list (Reviewer or Admin)", () => {
  it("is newest first, shows every hold reason on at least one item, and carries no name, link or text", async () => {
    fresh("autopilot");
    const all = AutopilotHeldList.parse(await autopilotApi.held({ limit: 50 }));
    expect(all.total).toBe(all.items.length);
    expect(all.items.map((i) => i.held_at)).toEqual([...all.items.map((i) => i.held_at)].sort().reverse());
    const seen = new Set(all.items.flatMap((i) => i.reasons));
    for (const reason of AUTOPILOT_HOLD_REASONS) expect(seen.has(reason), reason).toBe(true);
    expect(all.items.some((i) => i.draft_kind === "FOLLOW_UP")).toBe(true);
    expect(all.items.some((i) => i.band === null && i.overall === null)).toBe(true);
    for (const item of all.items) expect(Object.keys(item).sort()).toEqual(["band", "company", "draft_id", "draft_kind", "held_at", "overall", "reasons"]);
    expect(JSON.stringify(all)).not.toMatch(/linkedin\.com|https?:\/\//);
  });

  it("is read a page at a time, and the pages add up to the whole list without repeats", async () => {
    fresh("autopilot");
    const first = await autopilotApi.held({ limit: 5 });
    expect(first.items).toHaveLength(5);
    expect(first.next_cursor).not.toBeNull();
    const ids = [...first.items.map((i) => i.draft_id)];
    let cursor = first.next_cursor;
    let guard = 0;
    while (cursor && guard++ < 10) {
      const page = await autopilotApi.held({ limit: 5, cursor });
      ids.push(...page.items.map((i) => i.draft_id));
      cursor = page.next_cursor;
    }
    expect(ids).toHaveLength(first.total);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("a cursor that is not one of ours is refused (400)", async () => {
    fresh("autopilot");
    expect((await refusal(autopilotApi.held({ cursor: "not-a-page" }))).status).toBe(400);
  });

  it("an Admin and a Reviewer read it, a Researcher gets 403 and no company name", async () => {
    for (const roles of [["admin"], ["reviewer"]] as Role[][]) {
      fresh("autopilot", roles);
      expect((await autopilotApi.held()).items.length).toBeGreaterThan(0);
    }
    fresh("autopilot", ["researcher"]);
    const err = await refusal(autopilotApi.held());
    expect(err.status).toBe(403);
    expect(err.message).not.toMatch(/Storage|Pallets|Freight|Foods/);
    // The status a Researcher may read has only the number.
    const status = await autopilotApi.status();
    expect(status.held_total).toBeGreaterThan(0);
    expect(JSON.stringify(status)).not.toMatch(/Storage|Pallets|Freight|Foods/);
  });

  it("an Autopilot that is off or has nothing held has an empty list", async () => {
    for (const seed of ["autopilot-off", "autopilot-empty"]) {
      fresh(seed);
      expect(await autopilotApi.held()).toEqual({ items: [], next_cursor: null, total: 0 });
    }
  });
});

describe("what the client does not have", () => {
  it("has no function for the tick: it is for the scheduler with a shared secret", () => {
    expect(Object.keys(autopilotApi).sort()).toEqual(["control", "getSettings", "held", "saveSettings", "status", "summary"]);
  });
});
