/**
 * Offline SQL review tests (WS-SEC M4b, CR-006): discovery_runs and discovery_candidates are read by users and written by the server only;
 * the guard triggers keep provenance (source_url, quote), the rank cap, the domain, and "no research before the confirmation".
 * No database needed. Source of truth: project-docs/m4b-kickoff.md decisions 7, 11, 12, 13 and lib/contracts/discovery.ts.
 * Live proof: tests/security/rls-m4b.test.ts (skips without credentials).
 *
 * ASSUMPTIONS (WS-BE lands in parallel; coordinator please check against the BE migration): tables `discovery_runs` and `discovery_candidates` with
 * the kickoff column names; the BE migration (block 20261201010000) sorts before this one and adds the SELECT policies; this file adds none.
 */
import { describe, expect, it } from "vitest";
import { SHORTLIST_SIZE } from "@/lib/contracts/discovery";
import { createdTables, parsePolicies, readMigrations, stripSqlComments } from "@/lib/security/sql";

const migrations = readMigrations();
const secM4b = migrations.filter((m) => /_sec_m4b_/.test(m.name));
const grants = stripSqlComments(secM4b.find((m) => m.name.includes("discovery_grants"))!.sql);
const guardRaw = secM4b.find((m) => m.name.endsWith("discovery_guard.sql"))!.sql;
const guard = stripSqlComments(guardRaw);
const candFn = /create or replace function private\.m4b_check_discovery_candidates[\s\S]*?\$\$;/i.exec(guard)?.[0] ?? "";
const runFn = /create or replace function private\.m4b_check_discovery_runs[\s\S]*?\$\$;/i.exec(guard)?.[0] ?? "";

describe("sec M4b migrations: files", () => {
  it("use the WS-SEC block 20261201030000-20261201039999, grants before guard", () => {
    expect(secM4b.length).toBe(3);
    for (const m of secM4b) {
      const ts = Number(m.name.slice(0, 14));
      expect(ts).toBeGreaterThanOrEqual(20261201030000);
      expect(ts).toBeLessThanOrEqual(20261201039999);
    }
    expect(secM4b.map((m) => m.name)).toEqual([...secM4b.map((m) => m.name)].sort());
  });
  it("create no tables, add no policy, never disable RLS, never grant to anon or public", () => {
    expect(createdTables(secM4b.map((m) => m.sql).join("\n;\n"))).toEqual([]);
    expect(secM4b.flatMap((m) => parsePolicies(m.sql))).toEqual([]);
    for (const m of secM4b) {
      const sql = stripSqlComments(m.sql);
      expect(sql).not.toMatch(/disable\s+row\s+level\s+security/i);
      expect(sql.replace(/revoke[^;]*;/gi, "")).not.toMatch(/\bto\s+(anon|public)\b/i);
    }
  });
  it("sort after the WS-BE and WS-AI M4b migrations they depend on (when those exist in the tree)", () => {
    // The signals column (2026-11-30) was added by a later, additive BE migration that is applied after the SEC ones; it adds no table and no grant.
    for (const m of migrations.filter((x) => /_(be|ai)_m4b_/.test(x.name) && !/_be_m4b_discovery_signals\.sql$/.test(x.name))) expect(m.name < secM4b[0].name, m.name).toBe(true);
  });
  it("are safe when the WS-BE tables are missing: every table statement sits behind to_regclass", () => {
    expect(grants).toMatch(/to_regclass\('public\.discovery_runs'\) is not null/);
    expect(grants).toMatch(/to_regclass\('public\.discovery_candidates'\) is not null/);
    expect(guard).toMatch(/to_regclass\('public\.discovery_runs'\) is not null/);
    expect(guard).toMatch(/to_regclass\('public\.discovery_candidates'\) is not null/);
    const outside = (s: string) => s.replace(/do\s+\$\$[\s\S]*?\$\$\s*;/gi, "");
    expect(outside(grants)).not.toMatch(/public\.discovery_/);
    expect(outside(guard)).not.toMatch(/create\s+trigger|\bgrant\b|\balter\b/i);
  });
});

describe("discovery tables grants: users read, the server writes (ERR-CO-025)", () => {
  it("authenticated gets SELECT and nothing else on both tables; every other privilege is revoked first, anon too", () => {
    for (const t of ["discovery_runs", "discovery_candidates"]) {
      expect(grants).toMatch(new RegExp(`revoke all on public\\.${t} from authenticated`, "i"));
      expect(grants).toMatch(new RegExp(`revoke all on public\\.${t} from anon`, "i"));
      const toAuth = [...grants.matchAll(new RegExp(`grant\\s+([^;]*?)\\s+on\\s+public\\.${t}\\s+to\\s+authenticated`, "gi"))].map((m) => m[1].trim().toLowerCase());
      expect(toAuth, t).toEqual(["select"]);
    }
  });
  it("grants no column-level write to authenticated (gate_result, company_id, research_started and rank cannot be written through the Data API)", () => {
    expect(grants).not.toMatch(/grant\s+(insert|update)\s*\(/i);
    expect(grants).not.toMatch(/grant\s+[^;]*\b(insert|update|delete|truncate|references|trigger|all)\b[^;]*\bto\s+authenticated/i);
  });
  it("the service role can select, insert and update; nobody deletes (history)", () => {
    expect(grants).toMatch(/grant select, insert, update on public\.discovery_runs to service_role/i);
    expect(grants).toMatch(/grant select, insert, update on public\.discovery_candidates to service_role/i);
    expect(grants).not.toMatch(/\bdelete\b[^;]*on public\.discovery_/i);
  });
  it("is idempotent (REVOKE and GRANT, no create)", () => {
    expect(grants).not.toMatch(/\bcreate\s+(table|policy|trigger|function)\b/i);
  });
});

describe("candidate guard trigger: provenance, rank cap, domain, no research before the confirmation", () => {
  it("is a SECURITY DEFINER trigger with a fixed search_path, executable by nobody but the owner, idempotent, before insert or update", () => {
    expect(candFn).not.toBe("");
    expect(candFn).toMatch(/security definer/i);
    expect(candFn).toMatch(/set search_path = ''/i);
    expect(guard).toMatch(/revoke all on function private\.m4b_check_discovery_candidates\(\) from public, anon, authenticated/i);
    expect(guard).toMatch(/drop trigger if exists discovery_candidates_m4b_guard on public\.discovery_candidates/i);
    expect(guard).toMatch(/before insert or update on public\.discovery_candidates/i);
  });
  it("reads through to_jsonb(new), so it runs whatever the BE column set is", () => {
    expect(candFn).toMatch(/to_jsonb\(new\)/i);
    expect(candFn).not.toMatch(/\bnew\.\w+/i);
  });
  it("refuses an empty or missing source_url, quote and domain", () => {
    for (const f of ["source_url", "quote", "domain"]) {
      expect(candFn).toMatch(new RegExp(`v_row ->> '${f}' is null or length\\(btrim\\(v_row ->> '${f}'\\)\\) = 0`));
    }
  });
  it("refuses a rank outside 1 to SHORTLIST_SIZE (the literal equals the contract constant)", () => {
    const m = /v_rank < 1 or v_rank > (\d+)/.exec(candFn);
    expect(m, "rank bound").not.toBeNull();
    expect(Number(m![1])).toBe(SHORTLIST_SIZE);
    expect(candFn).toMatch(/v_rank is null/);
  });
  it("research_started needs a CONFIRMED run, a candidate that is not removed and a created company", () => {
    expect(candFn).toMatch(/v_run ->> 'status' is distinct from 'CONFIRMED'/);
    expect(candFn).toMatch(/research can start only after the shortlist is confirmed/);
    expect(candFn).toMatch(/a removed candidate is never researched/);
    expect(candFn).toMatch(/v_row ->> 'company_id' is null/);
  });
  it("the candidate must belong to an existing run of the same organization", () => {
    expect(candFn).toMatch(/from public\.discovery_runs r where r\.id::text = v_row ->> 'run_id'/);
    expect(candFn).toMatch(/v_run ->> 'org_id' is distinct from v_row ->> 'org_id'/);
  });
  it("on update, identity and provenance never change and research_started cannot be reset", () => {
    for (const f of ["run_id", "org_id", "rank", "domain", "name", "source_url", "quote"]) expect(candFn).toContain(`'${f}'`);
    expect(candFn).toMatch(/research_started cannot be reset/);
    expect(candFn).toMatch(/a researched candidate cannot be removed/);
  });
  it("does not try to judge the quote or the fit in SQL (the migration says so)", () => {
    expect(guardRaw).toMatch(/NOT checked here \(code only/);
  });
});

describe("run guard trigger", () => {
  it("is a SECURITY DEFINER trigger with a fixed search_path, executable by nobody but the owner, idempotent, before insert or update", () => {
    expect(runFn).not.toBe("");
    expect(runFn).toMatch(/security definer/i);
    expect(runFn).toMatch(/set search_path = ''/i);
    expect(guard).toMatch(/revoke all on function private\.m4b_check_discovery_runs\(\) from public, anon, authenticated/i);
    expect(guard).toMatch(/drop trigger if exists discovery_runs_m4b_guard on public\.discovery_runs/i);
    expect(guard).toMatch(/before insert or update on public\.discovery_runs/i);
  });
  it("accepts only the four statuses of the contract, at most 4 queries, and confirmed needs confirmed_at", () => {
    expect(runFn).toMatch(/not in \('SEARCHING', 'SHORTLISTED', 'CONFIRMED', 'FAILED'\)/);
    expect(runFn).toMatch(/jsonb_array_length\(v_row -> 'queries'\) > 4/);
    expect(runFn).toMatch(/v_row ->> 'status' = 'CONFIRMED' and v_row ->> 'confirmed_at' is null/);
  });
  it("organization, ICP version and offer never change; a confirmed run stays confirmed", () => {
    for (const f of ["org_id", "icp_version", "offer_id"]) expect(runFn).toContain(`'${f}'`);
    expect(runFn).toMatch(/a confirmed run stays confirmed/);
  });
});

describe("guard 2 migration (20261201030200): the state machine, offline review", () => {
  const g2raw = secM4b.find((m) => m.name.endsWith("discovery_guard2.sql"))!.sql;
  const g2 = stripSqlComments(g2raw);
  const cand2 = /create or replace function private\.m4b_check_discovery_candidates[\s\S]*?\$\$;/i.exec(g2)?.[0] ?? "";
  const run2 = /create or replace function private\.m4b_check_discovery_runs[\s\S]*?\$\$;/i.exec(g2)?.[0] ?? "";
  it("is a new file after the applied guard, replaces both functions, creates no table, trigger, grant or policy", () => {
    expect(secM4b.map((m) => m.name)).toContain("20261201030200_sec_m4b_discovery_guard2.sql");
    expect(cand2).not.toBe("");
    expect(run2).not.toBe("");
    expect(g2).not.toMatch(/\bcreate\s+(table|trigger|policy)\b|\bgrant\b|\bdrop\s+trigger\b|\balter\b/i);
    for (const f of [cand2, run2]) {
      expect(f).toMatch(/security definer/i);
      expect(f).toMatch(/set search_path = ''/i);
    }
    expect(g2).toMatch(/revoke all on function private\.m4b_check_discovery_runs\(\) from public, anon, authenticated/i);
    expect(g2).toMatch(/revoke all on function private\.m4b_check_discovery_candidates\(\) from public, anon, authenticated/i);
  });
  it("runs: only SEARCHING -> SHORTLISTED or FAILED and SHORTLISTED -> CONFIRMED; confirmed_at only on a confirmed run and never changed", () => {
    expect(run2).toMatch(/v_from = 'SEARCHING' and v_to in \('SHORTLISTED', 'FAILED'\)/);
    expect(run2).toMatch(/v_from = 'SHORTLISTED' and v_to = 'CONFIRMED'/);
    expect(run2).toMatch(/v_from is distinct from v_to and not/);
    expect(run2).toMatch(/v_to = 'CONFIRMED' and v_row ->> 'confirmed_at' is null/);
    expect(run2).toMatch(/v_to <> 'CONFIRMED' and v_row ->> 'confirmed_at' is not null/);
    expect(run2).toMatch(/confirmed_at cannot be changed/);
  });
  it("candidates: insert only while the run is SEARCHING, with no outcome; the run row is read FOR SHARE (race with the confirm)", () => {
    expect(cand2).toMatch(/where r\.id::text = v_row ->> 'run_id' for share/);
    expect(cand2).toMatch(/v_status is distinct from 'SEARCHING'/);
    expect(cand2).toMatch(/a new candidate carries no outcome/);
  });
  it("candidates: removed changes only while SHORTLISTED; gate_result and company_id are written once and only on a CONFIRMED run", () => {
    expect(cand2).toMatch(/v_row -> 'removed' is distinct from v_old -> 'removed' and v_status is distinct from 'SHORTLISTED'/);
    expect(cand2).toMatch(/array\['gate_result', 'company_id'\]/);
    expect(cand2).toMatch(/v_old ->> v_field is not null/);
    expect(cand2).toMatch(/v_status is distinct from 'CONFIRMED'/);
  });
  it("candidates: the company belongs to the same organization; research_started needs ACCEPTED, a company, a confirmed run and not removed", () => {
    expect(cand2).toMatch(/from public\.companies c where c\.id::text = v_row ->> 'company_id'/);
    expect(cand2).toMatch(/v_company_org is distinct from v_row ->> 'org_id'/);
    expect(cand2).toMatch(/v_row ->> 'gate_result' is distinct from 'ACCEPTED'/);
    expect(cand2).toMatch(/v_row ->> 'company_id' is null/);
    expect(cand2).toMatch(/a removed candidate is never researched/);
  });
  it("keeps every older rule: provenance, rank cap equal to SHORTLIST_SIZE, immutable identity, no reset", () => {
    for (const f of ["source_url", "quote", "domain"]) expect(cand2).toMatch(new RegExp(`v_row ->> '${f}' is null or length\\(btrim\\(v_row ->> '${f}'\\)\\) = 0`));
    expect(Number(/v_rank > (\d+)/.exec(cand2)?.[1])).toBe(SHORTLIST_SIZE);
    for (const f of ["run_id", "org_id", "rank", "domain", "name", "source_url", "quote"]) expect(cand2).toContain(`'${f}'`);
    expect(cand2).toMatch(/research_started cannot be reset/);
    expect(run2).toMatch(/jsonb_array_length\(v_row -> 'queries'\) > 4/);
  });
  it("does not touch the DELETE privilege (the BE grant stays; see SEC-F33)", () => {
    expect(g2).not.toMatch(/delete/i);
    expect(g2raw).toMatch(/SEC-F33/);
  });
});
