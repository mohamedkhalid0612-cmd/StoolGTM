/**
 * Offline SQL review tests (WS-SEC M4d, CR-007 stage 2): offers and offer_selections are read by users and written by the server only;
 * the guard trigger on offers keeps the guarantee label, the approval flag and the conditions. No database needed.
 * Source of truth: project-docs/m4d-kickoff.md decisions 2, 4, 10, 11 and lib/contracts/offers.ts.
 * Live proof: tests/security/rls-m4d.test.ts (skips without credentials).
 *
 * ASSUMPTIONS (WS-BE lands in parallel; coordinator please check against the BE migration): tables `offers` (kind text, content jsonb) and
 * `offer_selections`; the BE migration (block 20261129010000) sorts before this one and adds the SELECT policies; this file adds none.
 */
import { describe, expect, it } from "vitest";
import { GUARANTEE_LABEL } from "@/lib/contracts/offers";
import { createdTables, parsePolicies, readMigrations, stripSqlComments } from "@/lib/security/sql";

const migrations = readMigrations();
const secM4d = migrations.filter((m) => /_sec_m4d_/.test(m.name));
const grantsRaw = secM4d.find((m) => m.name.includes("offers_grants"))!.sql;
const guardRaw = secM4d.find((m) => m.name.includes("offers_guard"))!.sql;
const grants = stripSqlComments(grantsRaw);
const guard = stripSqlComments(guardRaw);

describe("sec M4d migrations: files", () => {
  it("use the WS-SEC block 20261129030000-20261129039999, grants before guard", () => {
    expect(secM4d.length).toBe(2);
    for (const m of secM4d) {
      const ts = Number(m.name.slice(0, 14));
      expect(ts).toBeGreaterThanOrEqual(20261129030000);
      expect(ts).toBeLessThanOrEqual(20261129039999);
    }
    expect(secM4d.map((m) => m.name)).toEqual([...secM4d.map((m) => m.name)].sort());
  });
  it("create no tables, add no policy, never disable RLS, never grant to anon or public", () => {
    expect(createdTables(secM4d.map((m) => m.sql).join("\n;\n"))).toEqual([]);
    expect(secM4d.flatMap((m) => parsePolicies(m.sql))).toEqual([]);
    for (const m of secM4d) {
      const sql = stripSqlComments(m.sql);
      expect(sql).not.toMatch(/disable\s+row\s+level\s+security/i);
      expect(sql.replace(/revoke[^;]*;/gi, "")).not.toMatch(/\bto\s+(anon|public)\b/i);
    }
  });
  it("sort after the WS-BE and WS-AI M4d migrations they depend on (when those exist in the tree)", () => {
    for (const m of migrations.filter((x) => /_(be|ai)_m4d_/.test(x.name))) expect(m.name < secM4d[0].name, m.name).toBe(true);
  });
  it("are safe when the WS-BE tables are missing: every table statement sits behind to_regclass, the function creates anyway", () => {
    expect(grants).toMatch(/to_regclass\('public\.offers'\) is not null/);
    expect(grants).toMatch(/to_regclass\('public\.offer_selections'\) is not null/);
    expect(guard).toMatch(/to_regclass\('public\.offers'\) is not null/);
    // no bare statement outside a DO block touches the tables
    const outside = (s: string) => s.replace(/do\s+\$\$[\s\S]*?\$\$\s*;/gi, "");
    expect(outside(grants)).not.toMatch(/public\.offers|public\.offer_selections/);
    expect(outside(guard)).not.toMatch(/create\s+trigger|\bgrant\b|\balter\b/i);
    // the only mention outside a DO block is the selection function's lookup, read at run time
    expect(outside(guard).replace(/create or replace function[\s\S]*?\$\$;/gi, "")).not.toMatch(/public\.offers|public\.offer_selections/);
  });
});

describe("offers and offer_selections grants: users read, the server writes (ERR-CO-025)", () => {
  it("authenticated gets SELECT and nothing else, on both tables; every other privilege is revoked first", () => {
    for (const t of ["offers", "offer_selections"]) {
      expect(grants).toMatch(new RegExp(`revoke all on public\\.${t} from authenticated`, "i"));
      expect(grants).toMatch(new RegExp(`revoke all on public\\.${t} from anon`, "i"));
      const toAuth = [...grants.matchAll(new RegExp(`grant\\s+([^;]*?)\\s+on\\s+public\\.${t}\\s+to\\s+authenticated`, "gi"))].map((m) => m[1].trim().toLowerCase());
      expect(toAuth, t).toEqual(["select"]);
    }
  });
  it("grants no column-level write to authenticated, so the label and the approval flag inside content cannot be written through the Data API", () => {
    expect(grants).not.toMatch(/grant\s+(insert|update)\s*\(/i);
    expect(grants).not.toMatch(/grant\s+[^;]*\b(insert|update|delete|truncate|references|trigger|all)\b[^;]*\bto\s+authenticated/i);
  });
  it("the service role can read, insert, update and delete offers (edit; BE's replace_offers replaces a kind); the selection history is insert-only", () => {
    expect(grants).toMatch(/grant select, insert, update, delete on public\.offers to service_role/i);
    expect(grants).toMatch(/grant select, insert on public\.offer_selections to service_role/i);
    expect(grants).not.toMatch(/\bdelete\b[^;]*on public\.offer_selections/i);
    expect(grants).not.toMatch(/grant[^;]*\bupdate\b[^;]*on public\.offer_selections/i);
  });
  it("is idempotent (REVOKE and GRANT, no create)", () => {
    expect(grants).not.toMatch(/\bcreate\s+(table|policy|trigger|function)\b/i);
  });
});

describe("offer_selections guard: a selection names an offer of the same organization and ICP version", () => {
  const fn = /create or replace function private\.m4d_check_offer_selections[\s\S]*?\$\$;/i.exec(guard)?.[0] ?? "";
  it("is a SECURITY DEFINER trigger with a fixed search_path, before insert, executable by nobody but the owner, idempotent", () => {
    expect(fn).not.toBe("");
    expect(fn).toMatch(/security definer/i);
    expect(fn).toMatch(/set search_path = ''/i);
    expect(guard).toMatch(/revoke all on function private\.m4d_check_offer_selections\(\) from public, anon, authenticated/i);
    expect(guard).toMatch(/drop trigger if exists offer_selections_m4d_guard on public\.offer_selections/i);
    expect(guard).toMatch(/before insert on public\.offer_selections/i);
  });
  it("compares offer id, organization id and ICP version", () => {
    for (const c of ["offer_id", "org_id", "icp_version"]) expect(fn).toContain(c);
  });
});

describe("offers guard trigger: the database refuses an unsafe or malformed offer, whoever writes", () => {
  it("is a SECURITY DEFINER trigger with a fixed search_path, executable by nobody but the owner, idempotent, before insert or update", () => {
    expect(guard).toMatch(/create or replace function private\.m4d_check_offers\(\)/i);
    expect(guard).toMatch(/security definer/i);
    expect(guard).toMatch(/set search_path = ''/i);
    expect(guard).toMatch(/revoke all on function private\.m4d_check_offers\(\) from public, anon, authenticated/i);
    expect(guard).toMatch(/drop trigger if exists offers_m4d_guard on public\.offers/i);
    expect(guard).toMatch(/before insert or update on public\.offers/i);
  });
  it("reads through to_jsonb(new), so it runs whatever the BE column set is", () => {
    expect(guard).toMatch(/to_jsonb\(new\)/i);
    expect(guard).not.toMatch(/\bnew\.(kind|content|status)\b/i);
  });
  it("accepts only the three kinds, and content naming its own kind must agree", () => {
    expect(guard).toMatch(/not in \('NO_BRAINER_A', 'NO_BRAINER_B', 'REGULAR'\)/);
    expect(guard).toMatch(/v_content ->> 'kind' is distinct from v_kind/);
  });
  it("caps content: an object of at most 20000 characters", () => {
    expect(guard).toMatch(/jsonb_typeof\(v_content\) <> 'object' or length\(v_content::text\) > 20000/);
  });
  it("for both no-brainer kinds requires a risk reversal with requires_approval true, the fixed label and 1 to 6 non-empty conditions", () => {
    expect(guard).toMatch(/v_kind in \('NO_BRAINER_A', 'NO_BRAINER_B'\)/);
    expect(guard).toMatch(/v_rr -> 'requires_approval' is distinct from 'true'::jsonb/);
    expect(guard).toMatch(/v_rr ->> 'label' is distinct from v_label/);
    expect(guard).toMatch(/jsonb_array_length\(v_cond\) not between 1 and 6/);
    expect(guard).toMatch(/length\(btrim\(c #>> '\{\}'\)\) = 0/);
  });
  it("applies the same rule to a regular offer that carries a risk reversal anyway", () => {
    expect(guard).toMatch(/v_rr is not null and jsonb_typeof\(v_rr\) <> 'null'/);
  });
  it("its label constant equals GUARANTEE_LABEL in lib/contracts/offers.ts (one wording, set by the server)", () => {
    const m = /v_label constant text := '([^']*)'/.exec(guard);
    expect(m, "label constant").not.toBeNull();
    expect(m![1]).toBe(GUARANTEE_LABEL);
  });
  it("does not try to judge wording in SQL (revenue and ranking promises are checked by lib/ai/offer-guard.ts, the migration says so)", () => {
    expect(guardRaw).toMatch(/NOT checked here \(code only/);
    expect(guard).not.toMatch(/revenue|ranking|unlimited/i);
  });
});
