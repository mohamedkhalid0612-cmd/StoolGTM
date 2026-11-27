import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupServer } from "msw/node";
import { http, HttpResponse } from "msw";
import { GUARANTEE_LABEL, OFFER_DRAFT_NOTICE, Offer, OffersState } from "@/lib/contracts/offers";
import { api, ApiClientError, setApiBaseUrl } from "./api";
import { createHandlers } from "./mocks/handlers";
import { createMockDb } from "./mocks/state";
import { seedM4d, UNSAFE_REASON } from "./mocks/offers";
import { draftFrom, editFromDraft, fromLines, needsPricing, offerToText, orderedOffers } from "./offers";
import { generateOffersAndWait, pendingOffersTask, resumeOffersTask } from "./offers-generate";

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
  seedM4d(db, "m4d");
});

describe("mock offers routes follow the contract", () => {
  it("starts empty, then makes exactly three valid offers", async () => {
    const empty = await api.getOffers();
    expect(empty.offers).toHaveLength(0);
    expect(empty.current_icp_version).toBe(1);
    const made = await api.generateOffers({});
    expect("offers" in made && made.offers.map((o) => o.kind)).toEqual(["NO_BRAINER_A", "NO_BRAINER_B", "REGULAR"]);
    for (const o of (made as { offers: unknown[] }).offers) expect(Offer.safeParse(o).success).toBe(true);
    expect(OffersState.safeParse(await api.getOffers()).success).toBe(true);
  });

  it("refuses without a complete ICP", async () => {
    db.icpVersions = [];
    await expect(api.generateOffers({})).rejects.toMatchObject({ status: 409 });
  });

  it("regenerating one kind changes only that offer", async () => {
    await api.generateOffers({});
    const before = (await api.getOffers()).offers;
    await api.generateOffers({ kinds: ["REGULAR"] });
    const after = (await api.getOffers()).offers;
    expect(after).toHaveLength(3);
    expect(after.find((o) => o.kind === "REGULAR")?.id).not.toBe(before.find((o) => o.kind === "REGULAR")?.id);
    expect(after.find((o) => o.kind === "NO_BRAINER_A")?.id).toBe(before.find((o) => o.kind === "NO_BRAINER_A")?.id);
  });

  it("edits save as EDITED, keep the label, and an unsafe edit is refused with a plain reason", async () => {
    await api.generateOffers({});
    const a = (await api.getOffers()).offers.find((o) => o.kind === "NO_BRAINER_A")!;
    const saved = await api.editOffer(a.id, { headline: "A fixed-scope first project" });
    expect(saved.status).toBe("EDITED");
    if (saved.kind !== "REGULAR") expect(saved.risk_reversal.label).toBe(GUARANTEE_LABEL);
    const err = await api.editOffer(a.id, { promise: "We double your revenue" }).catch((e) => e);
    expect(err).toBeInstanceOf(ApiClientError);
    expect(err.message).toBe(UNSAFE_REASON);
    expect(err.fields.promise).toBe(UNSAFE_REASON);
  });

  it("select needs a confirmation, replaces the earlier choice, and the hand-off works", async () => {
    await expect(api.getSelectedOffer()).rejects.toMatchObject({ status: 409, message: "Choose an offer first" });
    await api.generateOffers({});
    const [a, b] = (await api.getOffers()).offers;
    await api.selectOffer({ offer_id: a.id, confirm: true });
    await api.selectOffer({ offer_id: b.id, confirm: true });
    expect((await api.getOffers()).selected_offer_id).toBe(b.id);
    expect((await api.getSelectedOffer()).offer.id).toBe(b.id);
  });

  it("offers made for an older ICP version are stale and cannot be selected", async () => {
    seedM4d(db, "m4d-stale");
    const s = await api.getOffers();
    expect(s.stale).toBe(true);
    expect(s.icp_version).toBe(1);
    expect(s.current_icp_version).toBe(2);
    await expect(api.selectOffer({ offer_id: s.offers[0].id, confirm: true })).rejects.toMatchObject({ status: 409 });
    await api.generateOffers({});
    expect((await api.getOffers()).stale).toBe(false);
  });

  it("non-admins can read but not generate", async () => {
    db.roles = ["reviewer"];
    await expect(api.getOffers()).resolves.toBeTruthy();
    await expect(api.generateOffers({})).rejects.toMatchObject({ status: 403 });
  });
});

describe("generateOffersAndWait", () => {
  it("polls the dev queue until the answer is saved", async () => {
    const done = { icp_version: 1, offers: (await (async () => { seedM4d(db, "m4d-offers"); return api.getOffers(); })()).offers, warnings: [] };
    let polls = 0;
    server.use(
      http.post("*/api/offers/generate", () => HttpResponse.json({ status: "waiting_for_ai", task_id: "6f1c1d5e-1b1c-4c53-9d0a-0f7d0a2f9b11", message: "Waiting" }, { status: 202 })),
      http.get("*/api/offers/generate/:id", () => (++polls < 3 ? HttpResponse.json({ status: "waiting_for_ai", task_id: "6f1c1d5e-1b1c-4c53-9d0a-0f7d0a2f9b11", message: "Waiting", last_error: polls === 2 ? "Rejected once" : undefined }) : HttpResponse.json({ status: "done", ...done }))),
    );
    const seen: (string | undefined)[] = [];
    const res = await generateOffersAndWait({}, (w) => seen.push(w.lastError), { sleep: async () => undefined });
    expect(res.offers).toHaveLength(3);
    expect(seen).toEqual([undefined, undefined, "Rejected once"]);
  });

  it("reports a failed task as a plain error", async () => {
    server.use(
      http.post("*/api/offers/generate", () => HttpResponse.json({ status: "waiting_for_ai", task_id: "6f1c1d5e-1b1c-4c53-9d0a-0f7d0a2f9b11", message: "Waiting" }, { status: 202 })),
      http.get("*/api/offers/generate/:id", () => HttpResponse.json({ status: "failed", error: { code: "AI_FAILED", message: "The AI could not make offers." } })),
    );
    await expect(generateOffersAndWait({}, undefined, { sleep: async () => undefined })).rejects.toThrow("The AI could not make offers.");
  });
});

describe("helpers", () => {
  it("orders the cards A, B, regular and flags missing pricing", async () => {
    await api.generateOffers({});
    const offers = (await api.getOffers()).offers;
    expect(orderedOffers([...offers].reverse()).map((o) => o.kind)).toEqual(["NO_BRAINER_A", "NO_BRAINER_B", "REGULAR"]);
    expect(needsPricing(offers.find((o) => o.kind === "REGULAR")!)).toBe(true);
    expect(needsPricing(offers.find((o) => o.kind === "NO_BRAINER_A")!)).toBe(false);
  });

  it("copies plain text that carries the draft notice and the guarantee label", async () => {
    await api.generateOffers({});
    const a = (await api.getOffers()).offers.find((o) => o.kind === "NO_BRAINER_A")!;
    const text = offerToText(a, OFFER_DRAFT_NOTICE, GUARANTEE_LABEL);
    expect(text).toContain(OFFER_DRAFT_NOTICE);
    expect(text).toContain(GUARANTEE_LABEL);
    expect(text).not.toMatch(/<[a-z]/i);
  });

  it("sends only the fields that changed, and never the label or approval flag", async () => {
    await api.generateOffers({});
    const a = (await api.getOffers()).offers.find((o) => o.kind === "NO_BRAINER_A")!;
    const d = draftFrom(a);
    expect(() => editFromDraft(a, d)).not.toThrow();
    expect(editFromDraft(a, d)).toEqual({});
    const input = editFromDraft(a, { ...d, name: "New name", rr_conditions: `${d.rr_conditions}\nAnother condition for the customer` });
    expect(Object.keys(input).sort()).toEqual(["name", "risk_reversal"]);
    expect(JSON.stringify(input)).not.toContain("requires_approval");
    expect(JSON.stringify(input)).not.toContain("label");
    expect(fromLines(" a \n\n b\r\n")).toEqual(["a", "b"]);
  });

  it("shows offer text as text: markup in a name stays inert text in the copy", () => {
    const text = offerToText({ kind: "REGULAR", name: "<img src=x onerror=alert(1)>", headline: "h", description: "d", customer_benefits: [], deliverables: [], limitations: [], cta: "c", pricing_model: null } as never, "n", "g");
    expect(text).toContain("<img src=x onerror=alert(1)>");
  });
});

describe("M4d audit fixes: a reload while the AI step runs, and clearing a field", () => {
  const TASK = "6f1c1d5e-1b1c-4c53-9d0a-0f7d0a2f9b11";
  let store: Record<string, string>;
  beforeEach(() => {
    store = {};
    Object.defineProperty(globalThis, "sessionStorage", {
      configurable: true,
      value: { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => void (store[k] = v), removeItem: (k: string) => void delete store[k] },
    });
  });
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "sessionStorage");
  });

  it("remembers the waiting task, and a reload picks it up again instead of starting a second request", async () => {
    await api.generateOffers({}); // three valid offers exist in the mock database
    const done = { icp_version: 1, offers: (await api.getOffers()).offers, warnings: [] };
    expect(done.offers).toHaveLength(3);
    server.use(
      http.post("*/api/offers/generate", () => HttpResponse.json({ status: "waiting_for_ai", task_id: TASK, message: "Waiting" }, { status: 202 })),
      http.get("*/api/offers/generate/:id", () => HttpResponse.json({ status: "waiting_for_ai", task_id: TASK, message: "Waiting" })),
    );
    // the first page starts the request and is "closed" while it waits
    const first = generateOffersAndWait({}, undefined, { sleep: () => new Promise((r) => setTimeout(r, 5)), maxMs: 40 });
    await new Promise((r) => setTimeout(r, 10));
    expect(pendingOffersTask()).toBe(TASK);
    await first.catch(() => undefined);
    store["offers-pending-task"] = TASK; // (the first page was reloaded before it finished)
    // the new page resumes: no POST this time
    let posts = 0;
    server.use(
      http.post("*/api/offers/generate", () => {
        posts += 1;
        return HttpResponse.json({ status: "waiting_for_ai", task_id: "x", message: "no" }, { status: 202 });
      }),
      http.get("*/api/offers/generate/:id", () => HttpResponse.json({ status: "done", ...done })),
    );
    const res = await resumeOffersTask(undefined, { sleep: async () => undefined });
    expect(res?.offers).toHaveLength(3);
    expect(posts).toBe(0);
    expect(pendingOffersTask()).toBeNull(); // done: nothing left to resume
  });

  it("returns nothing when no task is waiting, and forgets a task that no longer exists", async () => {
    expect(await resumeOffersTask(undefined, { sleep: async () => undefined })).toBeNull();
    store["offers-pending-task"] = TASK;
    server.use(http.get("*/api/offers/generate/:id", () => HttpResponse.json({ error: { code: "NOT_FOUND", message: "Not found" } }, { status: 404 })));
    expect(await resumeOffersTask(undefined, { sleep: async () => undefined })).toBeNull();
    expect(pendingOffersTask()).toBeNull();
  });

  it("emptying the timeframe or the 'why it is attractive' line sends an empty value so it is cleared", async () => {
    await api.generateOffers({});
    const a = (await api.getOffers()).offers.find((o) => o.kind === "NO_BRAINER_A")!;
    const d = draftFrom(a);
    expect(editFromDraft(a, { ...d, timeframe: "", why_compelling: "" })).toMatchObject({ timeframe: "", why_compelling: "" });
    expect(editFromDraft(a, d)).toEqual({});
  });
});
