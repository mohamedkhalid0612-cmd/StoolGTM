/**
 * Unit tests for safety-scan rules S7 to S9 (WS-SEC). Each case writes a temporary project folder containing one
 * migration, runs scripts/safety-scan/scan.mjs with that folder as the working directory, and checks the outcome.
 * Negative cases must FAIL the scan (exit code 1 naming the rule); positive cases must pass.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const SCAN = resolve(process.cwd(), "scripts", "safety-scan", "scan.mjs");
const dirs: string[] = [];

function scan(migration: string) {
  const dir = mkdtempSync(join(tmpdir(), "scan-fixture-"));
  dirs.push(dir);
  mkdirSync(join(dir, "supabase", "migrations"), { recursive: true });
  writeFileSync(join(dir, "supabase", "migrations", "20260101000000_fixture.sql"), migration);
  const r = spawnSync(process.execPath, [SCAN], { cwd: dir, encoding: "utf8" });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe("S7: a created table must enable row level security", () => {
  it("fails when RLS is never enabled", () => {
    const r = scan("create table public.widgets (id uuid primary key);");
    expect(r.code).toBe(1);
    expect(r.out).toContain("S7");
    expect(r.out).toContain("widgets");
  });
  it("fails when RLS is enabled for a different table only", () => {
    const r = scan("create table public.a (id int);\ncreate table public.b (id int);\nalter table public.a enable row level security;");
    expect(r.code).toBe(1);
    expect(r.out).toContain('table "b"');
    expect(r.out).not.toContain('table "a"');
  });
  it("ignores RLS mentioned only in a comment", () => {
    const r = scan("create table public.c (id int);\n-- alter table public.c enable row level security;");
    expect(r.code).toBe(1);
  });
  it("passes when RLS is enabled (including 'if not exists' and unqualified names)", () => {
    expect(scan("create table if not exists widgets (id int);\nalter table public.widgets enable row level security;").code).toBe(0);
  });
});

describe("S8: no public policies", () => {
  const base = "create table public.t (id int, org_id uuid);\nalter table public.t enable row level security;\n";
  it("fails on 'to anon'", () => {
    const r = scan(`${base}create policy p on public.t for select to anon using (org_id is not null);`);
    expect(r.code).toBe(1);
    expect(r.out).toContain("S8");
  });
  it("fails on 'to public' and on a missing 'to' clause", () => {
    expect(scan(`${base}create policy p on public.t for select to public using (org_id is not null);`).code).toBe(1);
    const r = scan(`${base}create policy p on public.t for select using (org_id is not null);`);
    expect(r.code).toBe(1);
    expect(r.out).toContain("no \"to\" clause");
  });
  it("fails on using (true) and with check (true) even for authenticated", () => {
    expect(scan(`${base}create policy p on public.t for select to authenticated using (true);`).code).toBe(1);
    expect(scan(`${base}create policy p on public.t for insert to authenticated with check ( true );`).code).toBe(1);
  });
  it("passes with an explicit '-- allow-public' comment", () => {
    const sql = `${base}-- allow-public: reference list reviewed by the coordinator\ncreate policy p on public.t for select to authenticated using (true);`;
    expect(scan(sql).code).toBe(0);
  });
  it("a prose mention of allow-public inside another comment does not excuse the policy (ERR-SEC-002)", () => {
    const sql = `${base}-- Deliberately NOT "-- allow-public" here\ncreate policy p on public.t for select to authenticated using (true);`;
    expect(scan(sql).code).toBe(1);
  });
  it("passes for an org-scoped authenticated policy", () => {
    expect(scan(`${base}create policy p on public.t for select to authenticated using (org_id = (select auth.uid()));`).code).toBe(0);
  });
  it("one allow-public comment does not excuse the next policy", () => {
    const sql = `${base}-- allow-public\ncreate policy p1 on public.t for select to authenticated using (true);\ncreate policy p2 on public.t for insert to authenticated with check (true);`;
    const r = scan(sql);
    expect(r.code).toBe(1);
    expect(r.out).toContain("p2");
    expect(r.out).not.toContain("policy p1");
  });
});

describe("S9: security definer functions must set search_path", () => {
  it("fails without search_path", () => {
    const r = scan("create function public.f() returns int language sql security definer as $$ select 1 $$;");
    expect(r.code).toBe(1);
    expect(r.out).toContain("S9");
  });
  it("fails when options come after the body and search_path is missing", () => {
    const r = scan("create or replace function private.g() returns int as $body$ select 1 $body$ language sql security definer;");
    expect(r.code).toBe(1);
  });
  it("is not fooled by 'set search_path' inside the function body", () => {
    const r = scan("create function public.h() returns void language plpgsql security definer as $$ begin set search_path = ''; end; $$;");
    expect(r.code).toBe(1);
  });
  it("passes with search_path in the header", () => {
    expect(scan("create function public.f() returns int language sql security definer set search_path = '' as $$ select 1 $$;").code).toBe(0);
  });
  it("passes with search_path after the body", () => {
    expect(scan("create function public.f() returns int as $$ select 1 $$ language sql security definer set search_path = public;").code).toBe(0);
  });
  it("passes for security invoker functions", () => {
    expect(scan("create function public.f() returns int language sql as $$ select 1 $$;").code).toBe(0);
  });
});

describe("S10: no table grants to anon or public", () => {
  const base = "create table public.t (id int);\nalter table public.t enable row level security;\n";
  it("fails on grant to anon, public, or a list containing them", () => {
    for (const to of ["anon", "public", "authenticated, anon"]) {
      const r = scan(`${base}grant select on public.t to ${to};`);
      expect(r.code, to).toBe(1);
      expect(r.out).toContain("S10");
    }
  });
  it("passes for authenticated and service_role, for revoke from anon, and for schema usage", () => {
    expect(scan(`${base}grant select, insert on public.t to authenticated;\ngrant all on public.t to service_role;\nrevoke all on public.t from anon;`).code).toBe(0);
    expect(scan(`${base}grant usage on schema private to authenticated, service_role;`).code).toBe(0);
  });
});

describe("S11: row level security is never disabled", () => {
  it("fails on 'disable row level security'", () => {
    const r = scan("create table public.t (id int);\nalter table public.t enable row level security;\nalter table public.t disable row level security;");
    expect(r.code).toBe(1);
    expect(r.out).toContain("S11");
  });
  it("ignores it in a comment", () => {
    expect(scan("create table public.t (id int);\nalter table public.t enable row level security;\n-- never: alter table public.t disable row level security;").code).toBe(0);
  });
});

describe("the real repository", () => {
  it("passes the full safety scan", () => {
    const r = spawnSync(process.execPath, [SCAN], { cwd: process.cwd(), encoding: "utf8" });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.stdout).toContain("S1–S11");
  });
});
