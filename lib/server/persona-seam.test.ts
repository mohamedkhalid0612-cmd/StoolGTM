import { describe, expect, it } from "vitest";
import { PERSONA_CRITERIA } from "@/lib/contracts";
import { buildPersonaTaskFields, parsePersonaAnswer, PersonaShapeError, scorePersonas, scorers, type PersonaScorer } from "./persona-seam";

const ROLES = ["Head of Marketing", "Managing Director", "Operations Manager", "Finance Director", "IT Manager"];
const good = () => ({
  personas: ROLES.map((role) => ({
    role,
    role_from: "ICP",
    priority: "Finding new clients",
    concern: "Generic messages",
    ratings: PERSONA_CRITERIA.map((criterion) => ({ criterion, rating: 4 })),
    comment: "Clear and easy to answer.",
  })),
});
const job = {
  draft: { id: "d1", version: 1, subject: "A plan", segments: [{ type: "statement" as const, text: "You opened a warehouse.", fact_ids: ["f1"] }] },
  company: { name: "Acme Ltd", domain: "acme.example", country: "GB" },
  facts: [{ id: "f1", claim: "Opened a warehouse", label: "VERIFIED_SOURCE" as const, snippet: "our new warehouse opens", source_url: "https://acme.example/news", retrieved_at: "2026-12-11T09:00:00.000Z" }],
  offers: [{ kind: "NO_BRAINER_A", name: "Starter", headline: "A plan", description: "Three steps.", cta: "Book a call" }],
  icp: { decision_roles: ["Head of Marketing"], pain_points: [], objections: [] },
};

describe("persona seam (stand-in)", () => {
  it("accepts a well-formed answer", () => {
    expect(parsePersonaAnswer(good()).personas).toHaveLength(5);
  });

  it("refuses a badly shaped answer with a message that names fields and never quotes the answer", () => {
    const bad = good();
    bad.personas.pop();
    (bad.personas[0] as { comment: string }).comment = "SECRET-WORDS-IN-THE-ANSWER";
    let message = "";
    try {
      parsePersonaAnswer(bad);
    } catch (e) {
      expect(e).toBeInstanceOf(PersonaShapeError);
      message = (e as Error).message;
    }
    expect(message).toMatch(/personas/);
    expect(message).toMatch(/must be \{"personas"/);
    expect(message).not.toMatch(/SECRET-WORDS/);
  });

  it("checks the shape of what a scorer returns, and passes the retry reasons on", async () => {
    let seen: readonly string[] | undefined;
    const scorer: PersonaScorer = { propose: async (r) => ((seen = r.previous), good()) };
    await scorePersonas(job, scorer, ["The five readers must have different roles"]);
    expect(seen).toEqual(["The five readers must have different roles"]);
    await expect(scorePersonas(job, { propose: async () => ({ personas: [] }) })).rejects.toBeInstanceOf(PersonaShapeError);
  });

  it("builds a queue task of kind persona_score with no pages", () => {
    const f = buildPersonaTaskFields({ job });
    expect(f.kind).toBe("persona_score");
    expect(f.pages_read).toBe(0);
  });

  it("is joined: a mock scorer and an Anthropic scorer exist, and the mock's answer passes the shape check", async () => {
    expect(typeof scorers.mock).toBe("function");
    expect(typeof scorers.anthropic).toBe("function");
    const answer = await scorePersonas(job, scorers.mock!());
    expect(answer.personas).toHaveLength(5);
  });

  it("maps the real parser's schema error to PersonaShapeError (the one error the service retries) and passes any other error through", async () => {
    await expect(scorePersonas(job, { propose: async () => ({ personas: [] }) })).rejects.toBeInstanceOf(PersonaShapeError);
    const boom = new Error("network down");
    await expect(scorePersonas(job, { propose: async () => { throw boom; } })).rejects.toBe(boom);
  });
});
