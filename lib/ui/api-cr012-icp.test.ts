import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupServer } from "msw/node";
import { api, setApiBaseUrl } from "./api";
import { draftsFor, draftsLine, readAgainConfirmLines, readsLine, savedBy, usageFigure, usageFull, websiteReadsFor } from "./api-cr012-icp";
import { generateIcpAndWait } from "./icp-generate";
import { generateOffersAndWait } from "./offers-generate";
import { compareTitle, noticeToneFor, offerCountWords, offersLabel, pickedIds, pickedNotice, selectedBanner, SELECT_CONFIRMATION_TEXT, STALE_REASON } from "./offers-cr012";
import { createHandlers } from "./mocks/handlers";
import { MOCK_READS_PER_DAY, type Cr012Mock } from "./mocks/icp-cr012";
import { seedM4d } from "./mocks/offers";
import { createMockDb } from "./mocks/state";
import { OFFER_GENERATIONS_PER_DAY } from "@/lib/contracts/offers";

const db = createMockDb({ signedIn: true });
const server = setupServer(...createHandlers(db));

beforeAll(() => {
  setApiBaseUrl("http://localhost:3000");
  server.listen({ onUnhandledRequest: "error" });
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => {
  Object.assign(db, createMockDb({ signedIn: true }));
  // The usage counts live on the db; a new test starts with none used and with the daily limits switched on (they are off by default in node, see Cr012Mock.enforce).
  (db as { cr012?: Cr012Mock }).cr012 = { readsAt: [], draftsAt: [], failReads: false, delayMs: 0, unreadable: 0, enforce: true };
  db.roles = ["admin"];
});

describe("usage lines", () => {
  const u = { used: 3, limit: 5 };
  it("says the count in plain words", () => {
    expect(readsLine(u)).toBe("3 of 5 website reads used in the last 24 hours");
    expect(draftsLine({ used: 0, limit: 10 })).toBe("0 of 10 offer drafts used in the last 24 hours");
    expect(usageFigure(u)).toBe("3 of 5");
  });
  it("is full only when the limit is reached", () => {
    expect(usageFull({ used: 4, limit: 5 })).toBe(false);
    expect(usageFull({ used: 5, limit: 5 })).toBe(true);
    expect(usageFull({ used: 6, limit: 5 })).toBe(true);
  });
});

describe("hiding the new fields gracefully", () => {
  it("shows the website reads and the drafts to admins only, and never when the server did not send them", () => {
    const reads = { used: 1, limit: 5 };
    expect(websiteReadsFor({ website_reads: reads }, true)).toEqual(reads);
    expect(websiteReadsFor({ website_reads: reads }, false)).toBeNull();
    expect(websiteReadsFor({}, true)).toBeNull();
    expect(websiteReadsFor(null, true)).toBeNull();
    const drafts = { used: 2, limit: 10 };
    expect(draftsFor({ drafts }, true)).toEqual(drafts);
    expect(draftsFor({ drafts }, false)).toBeNull();
    expect(draftsFor({}, true)).toBeNull();
    expect(draftsFor(undefined, true)).toBeNull();
  });
});

describe("the confirm step before Read my website again (ICP choice C1)", () => {
  it("names the new version, what stays in the shown one, and the cost", () => {
    const [what, cost] = readAgainConfirmLines({ newVersion: 4, shownVersion: 3, usage: { used: 2, limit: 5 } });
    expect(what).toBe("This reads your website now and saves the result as version 4. Changes made on this page and your niche are not carried over to it; they stay in version 3.");
    expect(cost).toBe("It uses one of the 5 website reads your organization has in 24 hours. 2 are used so far.");
  });
  it("leaves out the count and the kept-version sentence when they are not known", () => {
    const [what, cost] = readAgainConfirmLines({ newVersion: 1, shownVersion: null, usage: null });
    expect(what).toBe("This reads your website now and saves the result as version 1.");
    expect(cost).toBe("It uses one of the 5 website reads your organization has in 24 hours.");
  });
});

describe("who saved a version (ICP choice H1)", () => {
  it("says how it was made and shows the email only when the server sent one", () => {
    expect(savedBy({ source: "website", created_by_email: "asha@example.com" })).toEqual({ how: "Read from your website", email: "asha@example.com" });
    expect(savedBy({ source: "manual", created_by_email: null })).toEqual({ how: "Changed on this page", email: null });
    expect(savedBy({ source: "manual", created_by_email: "  " })).toEqual({ how: "Changed on this page", email: null });
    expect(savedBy({ source: "website" })).toEqual({ how: "Read from your website", email: null });
  });
});

describe("Offers wording (choices 9 to 12, 15 to 17)", () => {
  it("drops outreach everywhere a selected offer is described (O2)", () => {
    expect(SELECT_CONFIRMATION_TEXT).toBe("Your selected offer will be used to guide your lead generation.");
    expect(selectedBanner(["Why customers leave"], true)).toEqual({ title: "Selected: Why customers leave", line: "It guides your lead generation. You can select one more offer, or change your choice at any time." });
    expect(pickedNotice("A", 1).lines[0]).toBe("It will guide your lead generation. You can select one more offer, or find companies that match your ICP.");
    expect(pickedNotice("A", 2).lines[0]).toBe("Both selected offers now guide your lead generation. You can change your choice at any time.");
    for (const text of [selectedBanner(["A", "B"], true).line, pickedNotice("A", 1).lines[0], SELECT_CONFIRMATION_TEXT]) expect(text.toLowerCase()).not.toContain("outreach");
  });
  it("gives people who cannot choose offers only the short line (G2)", () => {
    expect(selectedBanner(["A"], false).line).toBe("It guides your lead generation.");
    expect(selectedBanner(["A", "B"], false)).toEqual({ title: "Selected: A and B", line: "They guide your lead generation." });
  });
  it("counts what is shown in the headings (H2)", () => {
    expect(offersLabel(3)).toBe("The three offers");
    expect(offersLabel(2)).toBe("The two offers");
    expect(compareTitle(3)).toBe("Compare the three offers");
    expect(compareTitle(2)).toBe("Compare the two offers");
    expect(offerCountWords(1)).toBe("offer");
  });
  it("is amber only when the server sent a warning (N2)", () => {
    expect(noticeToneFor([])).toBe("ok");
    expect(noticeToneFor(["Add your pricing."])).toBe("warn");
  });
  it("shows no offer as selected while the offers are out of date, and says why a button is disabled (S2)", () => {
    expect(pickedIds(["a", "b"], true)).toEqual([]);
    expect(pickedIds(["a", "b"], false)).toEqual(["a", "b"]);
    expect(STALE_REASON).toBe("Make offers for your current ICP first, then choose one.");
  });
});

describe("mock: the new fields on GET /api/icp and GET /api/offers", () => {
  it("sends the saver's email on every version and the reads count to admins only", async () => {
    await generateIcpAndWait({ website_url: "brightpath.example" });
    const asAdmin = await api.getIcp();
    expect(asAdmin.website_reads).toEqual({ used: 1, limit: MOCK_READS_PER_DAY });
    expect(asAdmin.versions.every((v) => typeof v.created_by_email === "string" && v.created_by_email.includes("@"))).toBe(true);
    db.roles = ["researcher"];
    const asResearcher = await api.getIcp();
    expect(asResearcher.website_reads).toBeUndefined();
    expect(asResearcher.versions[0].created_by_email).toBeTruthy();
  });

  it("counts the offer drafts for admins and hides the count from others", async () => {
    seedM4d(db, "m4d-offers");
    expect((await api.getOffers()).drafts).toEqual({ used: 0, limit: OFFER_GENERATIONS_PER_DAY });
    await generateOffersAndWait({});
    expect((await api.getOffers()).drafts?.used).toBe(1);
    db.roles = ["reviewer"];
    expect((await api.getOffers()).drafts).toBeUndefined();
  });

  it("refuses the sixth website read in 24 hours with the server's words, and does not count the refused one", async () => {
    for (let i = 0; i < MOCK_READS_PER_DAY; i++) await generateIcpAndWait({ website_url: "brightpath.example" });
    await expect(generateIcpAndWait({ website_url: "brightpath.example" })).rejects.toThrow(/today's limit for reading your website/);
    expect((await api.getIcp()).website_reads).toEqual({ used: MOCK_READS_PER_DAY, limit: MOCK_READS_PER_DAY });
  });

  it("keeps the counts but does not refuse anything when the limits are off (the default in node, which older test files rely on)", async () => {
    (db as { cr012?: Cr012Mock }).cr012!.enforce = false;
    for (let i = 0; i < MOCK_READS_PER_DAY + 2; i++) await generateIcpAndWait({ website_url: "brightpath.example" });
    expect((await api.getIcp()).website_reads?.used).toBe(MOCK_READS_PER_DAY + 2);
  });

  it("counts a failed website read too, and keeps the old version", async () => {
    await generateIcpAndWait({ website_url: "brightpath.example" });
    await expect(generateIcpAndWait({ website_url: "unreachable.example" })).rejects.toThrow(/could not read your website/);
    const s = await api.getIcp();
    expect(s.website_reads?.used).toBe(2);
    expect(s.versions).toHaveLength(1);
  });

  it("refuses the eleventh offer draft in 24 hours", async () => {
    seedM4d(db, "m4d-offers");
    for (let i = 0; i < OFFER_GENERATIONS_PER_DAY; i++) await generateOffersAndWait({});
    await expect(generateOffersAndWait({})).rejects.toThrow(/today's limit for making offers/);
    expect((await api.getOffers()).drafts).toEqual({ used: OFFER_GENERATIONS_PER_DAY, limit: OFFER_GENERATIONS_PER_DAY });
  });

  it("scores each version with the live code, so the part bars add up to the score", async () => {
    await generateIcpAndWait({ website_url: "brightpath.example" });
    const v = (await api.getIcp()).current;
    const c = v?.analysis?.confidence;
    expect(c?.breakdown?.parts.length).toBeGreaterThan(0);
    if (c?.breakdown) expect(Math.round(c.breakdown.parts.reduce((n, p) => n + p.points, 0))).toBe(c.score);
  });
});
