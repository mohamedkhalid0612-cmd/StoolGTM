import { describe, expect, it } from "vitest";
import { FIND_OUTCOMES, FIND_RETRY_DAYS, companyNameWords, pickBestCard, titleKeywordsFromRoles } from "./people";
import { ClaimedTask, CompanionResult, LINKEDIN_FIND_MAX_CANDIDATES, PersonCard, QueueTaskInput, doneCodeFitsKind, doneShapeFitsKind } from "./linkedin";

const card = (name: string, headline: string, slug = "jane-doe-1") => ({ name, headline, profile_url: `https://www.linkedin.com/in/${slug}` });

describe("CR-018 F2: people search contract", () => {
  it("a search task carries a company name and title phrases and no person; the card has exactly three fields", () => {
    const ok = { task_id: "t1", lease_expires_at: "2026-12-16T10:00:00Z", kind: "FIND_CONTACTS", company_name: "Acme Logistics", title_keywords: ["operations manager"], max_results: LINKEDIN_FIND_MAX_CANDIDATES };
    expect(ClaimedTask.safeParse(ok).success).toBe(true);
    expect(ClaimedTask.safeParse({ ...ok, profile_url: "https://www.linkedin.com/in/someone" }).success).toBe(true); // zod object strips unknown keys; the server never sends one
    expect(ClaimedTask.safeParse({ ...ok, title_keywords: [] }).success).toBe(false);
    expect(ClaimedTask.safeParse({ ...ok, title_keywords: Array(7).fill("manager") }).success).toBe(false);
    expect(PersonCard.safeParse(card("Jane Doe", "Operations Manager at Acme")).success).toBe(true);
    expect(PersonCard.safeParse({ ...card("Jane Doe", "x"), location: "Berlin" }).success).toBe(false);
    expect(PersonCard.safeParse(card("Jane Doe", "x", "a%2eb")).success).toBe(false);
  });
  it("a DONE result carries cards only for FIND_CONTACTS with FOUND, and the shape check says so", () => {
    const cards = [card("Jane Doe", "Operations Manager")];
    expect(CompanionResult.safeParse({ outcome: "DONE", code: "FOUND", candidates: cards }).success).toBe(true);
    expect(CompanionResult.safeParse({ outcome: "DONE", code: "FOUND", candidates: Array(6).fill(cards[0]) }).success).toBe(false);
    expect(doneCodeFitsKind("FIND_CONTACTS", "FOUND")).toBe(true);
    expect(doneCodeFitsKind("FIND_CONTACTS", "DELIVERED")).toBe(false);
    expect(doneShapeFitsKind("FIND_CONTACTS", { code: "FOUND", candidates: cards })).toBe(true);
    expect(doneShapeFitsKind("FIND_CONTACTS", { code: "FOUND" })).toBe(false);
    expect(doneShapeFitsKind("FIND_CONTACTS", { code: "NONE_FOUND", candidates: cards })).toBe(false);
    expect(doneShapeFitsKind("FIND_CONTACTS", { code: "NONE_FOUND" })).toBe(true);
    expect(doneShapeFitsKind("CONNECT", { code: "REQUESTED", candidates: cards })).toBe(false);
    expect(doneShapeFitsKind("FIND_CONTACTS", { code: "FOUND", candidates: cards, messages: [{ text: "x" }] })).toBe(false);
  });
  it("a person may queue a search for a company; the kind needs a company and nothing else", () => {
    expect(QueueTaskInput.safeParse({ kind: "FIND_CONTACTS", company_id: "00000000-0000-4000-8000-000000000001" }).success).toBe(true);
    expect(QueueTaskInput.safeParse({ kind: "FIND_CONTACTS", company_id: "00000000-0000-4000-8000-000000000001", contact_id: "00000000-0000-4000-8000-000000000002" }).success).toBe(false);
    expect(QueueTaskInput.safeParse({ kind: "FIND_CONTACTS" }).success).toBe(false);
  });
  it("title phrases come from the ICP roles: trimmed, lower case, unique, at most six, never too short", () => {
    expect(titleKeywordsFromRoles(["  Operations   Manager ", "operations manager", "X", "Head of Logistics"])).toEqual(["operations manager", "head of logistics"]);
    expect(titleKeywordsFromRoles(Array.from({ length: 10 }, (_, i) => `role number ${i}`))).toHaveLength(6);
    expect(titleKeywordsFromRoles([])).toEqual([]);
  });
  it("the best card is the one whose headline names the company and matches the most phrases, then the earliest phrase, then the page's own order", () => {
    const a = card("A", "Warehouse Operations Manager at Acme Logistics");
    const b = card("B", "Head of Logistics | Acme Logistics Ltd");
    const c = card("C", "Operations Manager and Head of Logistics at Acme");
    const d = card("D", "Intern at Acme Logistics");
    const e = card("E", "Operations Manager at Zenith Freight");
    const T = ["operations manager", "head of logistics"];
    expect(pickBestCard([d, a, b], T, "Acme Logistics Ltd")).toBe(a);
    expect(pickBestCard([a, b, c], T, "Acme")).toBe(c); // two phrases beat one
    expect(pickBestCard([e, a], T, "Acme Logistics")).toBe(a); // another company never qualifies
    expect(pickBestCard([e], T, "Acme Logistics")).toBeNull();
    expect(pickBestCard([b, a], ["head of logistics", "operations manager"], "Acme Logistics")).toBe(b);
    expect(pickBestCard([card("F", "Operations Manager at Acme Logistics"), card("G", "Operations Manager at Acme Logistics")], ["operations manager"], "Acme Logistics")?.name).toBe("F");
    expect(pickBestCard([d], ["operations manager"], "Acme Logistics")).toBeNull();
    expect(pickBestCard([], ["x y"], "Acme")).toBeNull();
    expect(pickBestCard([card("H", "Manager of operations at Acme")], ["operations manager"], "Acme")).not.toBeNull(); // whole words, any order
    expect(pickBestCard([card("I", "Operationsmanager at Acme")], ["operations manager"], "Acme")).toBeNull(); // not inside a longer word
    expect(pickBestCard([card("J", "Operations Manager at Acmeco")], ["operations manager"], "Acme")).toBeNull(); // the company word is a whole word
    expect(pickBestCard([card("K", "Operations Manager at The Ltd")], ["operations manager"], "The Ltd")).toBeNull(); // a name with no identifying word never matches
  });
  it("company names lose legal endings and filler words", () => {
    expect(companyNameWords("The Acme Logistics GmbH & Co. KG")).toEqual(["acme", "logistics"]);
    expect(companyNameWords("Müller Spedition AG")).toEqual(["müller", "spedition"]);
    expect(companyNameWords("Ltd")).toEqual([]);
  });
  it("the retry window and the outcomes are fixed", () => {
    expect(FIND_RETRY_DAYS).toBe(30);
    expect([...FIND_OUTCOMES]).toEqual(["SAVED", "NO_CARDS", "NO_MATCH", "ALL_DUPLICATES", "CONTACT_LIMIT"]);
  });
});
