/**
 * CR-018 review fix: when a prospect asks to be left alone the system suppresses the company (`suppressCompanyAsSystem`). The Supabase half moves the status with a compare-and-set on the status it just
 * read; if another write changed the status in between, nothing was updated and the company stayed unsuppressed with no retry. Now the call reads again and sets once more. Proved offline with a small
 * stand-in for the database client that answers the way PostgREST does (an update whose filter no longer matches returns no rows): a change in between is retried and the company ends SUPPRESSED; a
 * status that became final meanwhile is never moved; two changes in a row fail the call (never a silent miss); the domain entry is written once; and the Fake store stays idempotent. No database, no network.
 */
import { afterEach, describe, expect, it } from "vitest";
import { ORG as WORLD_ORG, newWorld, resetWorld, seedCompany } from "../../tests/support/cr016";
import { createReplyMethods } from "./reply-store";

interface Company {
  id: string;
  org_id: string;
  domain_normalized: string;
  status: string;
}

/** The part of the database client the call uses: companies (select, update with an equality filter on the status) and suppression_entries (upsert). `beforeUpdate` runs just before an update and may change the company, the way a second request would. */
function stand(company: Company | null, beforeUpdate: (n: number) => void = () => undefined) {
  const entries: { value: string }[] = [];
  const log: string[] = [];
  let updates = 0;
  const from = (table: string) => {
    const filters: Record<string, unknown> = {};
    let patch: Record<string, unknown> | null = null;
    let upsert: { value: string } | null = null;
    const q: Record<string, unknown> = {
      select: () => q,
      eq: (k: string, v: unknown) => {
        filters[k] = v;
        return q;
      },
      update: (p: Record<string, unknown>) => {
        patch = p;
        return q;
      },
      upsert: (row: { value: string }) => {
        upsert = row;
        return q;
      },
      maybeSingle: async () => {
        log.push("read");
        return { data: company && company.id === filters.id ? { ...company } : null, error: null };
      },
      then: (resolve: (v: unknown) => unknown) => {
        if (table === "suppression_entries" && upsert) {
          const fresh = !entries.some((e) => e.value === upsert!.value);
          if (fresh) entries.push({ value: upsert.value });
          return Promise.resolve({ data: fresh ? [{ id: "e" }] : [], error: null }).then(resolve);
        }
        if (table === "companies" && patch && company) {
          updates += 1;
          log.push("update");
          beforeUpdate(updates);
          const matches = company.id === filters.id && company.status === filters.status;
          if (matches) Object.assign(company, { status: patch.status });
          return Promise.resolve({ data: matches ? [{ id: company.id }] : [], error: null }).then(resolve);
        }
        return Promise.resolve({ data: [], error: null }).then(resolve);
      },
    };
    return q;
  };
  const methods = createReplyMethods({
    db: () => ({ from }) as never,
    fail: (where, error) => {
      throw new Error(`${where}:${error?.code ?? "unknown"}`);
    },
    fetchAll: async () => [],
  });
  return { methods, entries, log, updates: () => updates };
}

const ORG = "org-1";
const A = { at: "2026-12-16T10:00:00.000Z", reason: "The person asked to be left alone." };
const row = (status: string): Company => ({ id: "c-1", org_id: ORG, domain_normalized: "Marigold.example", status });

describe("suppressCompanyAsSystem (the database half)", () => {
  it("moves a researched company to SUPPRESSED with one list entry (the control case)", async () => {
    const c = row("RESEARCHED");
    const s = stand(c);
    expect(await s.methods.suppressCompanyAsSystem(ORG, "c-1", A)).toEqual({ moved: true, entry_added: true });
    expect(c.status).toBe("SUPPRESSED");
    expect(s.entries).toEqual([{ value: "marigold.example" }]);
  });

  it("the status changed between the read and the write (a hold was placed): it reads again and sets once more, so the company ends SUPPRESSED", async () => {
    const c = row("RESEARCHED");
    const s = stand(c, (n) => {
      if (n === 1) c.status = "ON_HOLD"; // another request got in between
    });
    expect(await s.methods.suppressCompanyAsSystem(ORG, "c-1", A)).toEqual({ moved: true, entry_added: true });
    expect(c.status).toBe("SUPPRESSED");
    expect(s.log).toEqual(["read", "update", "read", "update"]);
    expect(s.entries).toHaveLength(1); // the list entry was written once, not again on the retry
  });

  it("the status became FINAL in between (a person suppressed it, or it is an existing client): it is not moved and the call says so", async () => {
    const c = row("RESEARCHED");
    const s = stand(c, (n) => {
      if (n === 1) c.status = "BLOCKED_EXISTING_CLIENT";
    });
    expect(await s.methods.suppressCompanyAsSystem(ORG, "c-1", A)).toEqual({ moved: false, entry_added: true });
    expect(c.status).toBe("BLOCKED_EXISTING_CLIENT");
    expect(s.updates()).toBe(1);
  });

  it("it changed twice in a row: the call fails (the caller's pass is retried), it never returns a silent miss", async () => {
    const c = row("RESEARCHED");
    const flip = ["ON_HOLD", "RESEARCHED"];
    const s = stand(c, (n) => {
      c.status = flip[n - 1] ?? "ON_HOLD";
    });
    await expect(s.methods.suppressCompanyAsSystem(ORG, "c-1", A)).rejects.toThrow("suppressCompanyAsSystem.status:STATUS_CHANGED");
    expect(c.status).not.toBe("SUPPRESSED");
  });

  it("is idempotent: a company already SUPPRESSED is not moved and a second call adds no second entry", async () => {
    const c = row("RESEARCHED");
    const s = stand(c);
    await s.methods.suppressCompanyAsSystem(ORG, "c-1", A);
    expect(await s.methods.suppressCompanyAsSystem(ORG, "c-1", A)).toEqual({ moved: false, entry_added: false });
    expect(s.entries).toHaveLength(1);
  });

  it("a company that does not exist moves nothing", async () => {
    const s = stand(null);
    expect(await s.methods.suppressCompanyAsSystem(ORG, "c-1", A)).toEqual({ moved: false, entry_added: false });
    expect(s.entries).toHaveLength(0);
  });
});

describe("suppressCompanyAsSystem (the Fake store)", () => {
  afterEach(() => resetWorld());
  it("moves the company once, writes one list entry, and a second call changes nothing", async () => {
    const { store } = newWorld();
    const id = await seedCompany(store, WORLD_ORG, "Marigold Dental");
    expect(await store.suppressCompanyAsSystem(WORLD_ORG, id, A)).toEqual({ moved: true, entry_added: true });
    expect(await store.suppressCompanyAsSystem(WORLD_ORG, id, A)).toEqual({ moved: false, entry_added: false });
    expect(store.companies.find((c) => c.id === id)!.status).toBe("SUPPRESSED");
    expect(store.lists.filter((l) => l.kind === "suppression" && l.type === "domain")).toHaveLength(1);
  });
});
