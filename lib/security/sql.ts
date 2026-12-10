/**
 * Offline helpers to inspect migration SQL (owner: WS-SEC). Used by tests/security to prove, by review of the
 * SQL text alone, that policies and grants match docs rls-matrix.md. This is NOT a SQL parser: it relies on the
 * simple, consistent style of our migrations (one statement per ";", comments stripped).
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const MIGRATIONS_DIR = join(process.cwd(), "supabase", "migrations");

/** All 18 application tables of the M0 schema (PRD v2.2 §7.8). */
export const ALL_TABLES = [
  "organizations", "memberships", "icp_versions", "import_jobs", "companies", "import_rows", "contacts",
  "freemail_domains", "suppression_entries", "client_entries", "holds", "research_runs", "run_log_entries",
  "findings", "scores", "drafts", "audit_events", "usage_counters",
] as const;

/** Tables the M1 API touches with the user's session. */
export const M1_TABLES = ["organizations", "memberships", "icp_versions", "audit_events", "usage_counters"] as const;

/** Tables the M2 API touches (import, companies, lists, holds). */
export const M2_TABLES = [
  "import_jobs", "import_rows", "companies", "contacts", "freemail_domains", "suppression_entries", "client_entries", "holds",
] as const;

/** Tables the M3 research pipeline touches. Users read them; every write is server side (lib/contracts/run.ts header). */
export const M3_TABLES = ["research_runs", "run_log_entries", "findings", "usage_counters"] as const;

/**
 * Tables the M4 evidence and scoring work touches. Users read them; every write is server side (lib/contracts/evidence.ts header).
 * `findings` was opened in M3 (read policy); `scores` opens in M4.
 */
export const M4_TABLES = ["findings", "scores"] as const;

/** Tables the M5 drafting and approval work touches. Members read their own organization's rows; every write is server side (lib/contracts/draft.ts, migration `*_sec_m5_drafts_guard.sql`). */
export const M5_TABLES = ["drafts"] as const;

/** Functions of the M3 research queue (WS-AI migration `*_ai_m3_*.sql`): service role only, never reachable by users. */
export const M3_QUEUE_FUNCTIONS = [
  "enqueue_research_run", "research_queue_read", "research_queue_delete", "research_queue_archive", "research_wake_worker",
] as const;

export const stripSqlComments = (sql: string): string => sql.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\n]*/g, " ");

export function readMigrations(dir = MIGRATIONS_DIR): { name: string; sql: string }[] {
  return readdirSync(dir)
    .filter((n) => n.endsWith(".sql"))
    .sort()
    .map((name) => ({ name, sql: readFileSync(join(dir, name), "utf8") }));
}

export interface Policy {
  name: string;
  table: string;
  command: "select" | "insert" | "update" | "delete" | "all";
  roles: string[];
  using: string | null;
  withCheck: string | null;
  statement: string;
}

/** Extracts every "create policy" statement from migration text (comments ignored). */
export function parsePolicies(sql: string): Policy[] {
  const out: Policy[] = [];
  for (const chunk of stripSqlComments(sql).split(";")) {
    const stmt = chunk.replace(/\s+/g, " ").trim();
    const m = /^create policy (\S+) on (?:public\.)?(\w+)(.*)$/i.exec(stmt);
    if (!m) continue;
    const rest = m[3];
    const command = (/\bfor (select|insert|update|delete|all)\b/i.exec(rest)?.[1] ?? "all").toLowerCase() as Policy["command"];
    const roles = (/\bto ([\w", ]+?)(?= using\b| with check\b|$)/i.exec(rest)?.[1] ?? "public").split(",").map((r) => r.trim().toLowerCase());
    out.push({
      name: m[1],
      table: m[2].toLowerCase(),
      command,
      roles,
      using: /\busing \((.*?)\)(?= with check\b|$)/i.exec(rest)?.[1] ?? null,
      withCheck: /\bwith check \((.*)\)$/i.exec(rest)?.[1] ?? null,
      statement: stmt,
    });
  }
  return out;
}

/** Tables created by `create table` statements across the given migrations. */
export function createdTables(sql: string): string[] {
  return [...stripSqlComments(sql).matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?(\w+)/gi)].map((m) => m[1].toLowerCase());
}

/** True when some GRANT statement in the SQL mentions the table (explicit grants, ERR-CO-009 rule). */
export function hasExplicitGrant(sql: string, table: string): boolean {
  const re = new RegExp(`\\bgrant\\b[^;]*\\bpublic\\.${table}\\b`, "i");
  return re.test(stripSqlComments(sql));
}
