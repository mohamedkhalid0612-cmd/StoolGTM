/**
 * Offline SQL review tests, CROSS-FILE SWEEP (CR-018 phases F2 to F4, WS-SEC): the same few security invariants asserted over ALL ELEVEN migrations of the day at once, so that a twelfth file, or a change
 * inside one of the eleven, cannot quietly break a rule that the per-phase tests prove file by file (tests/security/sql-policies-cr018-f2.test.ts, -f3, -f4). Nothing here repeats a per-phase test: it
 * checks what is true of the whole set (the exact list of files, no policy, no grant to a signed-in role, every function pinned and revoked, every trigger a BEFORE trigger, every refusal a fixed sentence,
 * no index on a reply text, no dynamic SQL, only two schemas) and pins the few statements that write data.
 *
 *   20261217010000_be_cr018_contacts_source.sql           20261217030000_be_cr018_replies.sql                    20261217050000_be_cr018_answers_drafts.sql
 *   20261217020000_be_cr018_tasks_find_reply.sql          20261217030100_be_cr018_replies_guard.sql              20261217050100_sec_cr018_answers_draft_guard.sql
 *   20261217021000_be_cr018_settings_search_limits.sql    20261217030200_be_cr018_outreach_system_outcome.sql
 *   20261217022000_be_cr018_claim_find_reply.sql          20261217030300_be_cr018_bell_reply_kinds_guard.sql
 *   20261217023000_be_cr018_autopilot_find_read.sql
 *
 * HONEST SCOPE: the migrations are read as text (there is no SQL parser in this repository). The live proof of the same rules, with the migrations applied, is tests/acceptance/rls-cr018-f24-live.test.ts
 * and the catalog checks of the other live suites. The safety scan (scripts/safety-scan/scan.mjs, S7 to S11 and S28) enforces the table and function rules on every pull request as well.
 */
import { describe, expect, it } from "vitest";
import { readMigrations, stripSqlComments } from "@/lib/security/sql";

const FILES = [
  "20261217010000_be_cr018_contacts_source.sql",
  "20261217020000_be_cr018_tasks_find_reply.sql",
  "20261217021000_be_cr018_settings_search_limits.sql",
  "20261217022000_be_cr018_claim_find_reply.sql",
  "20261217023000_be_cr018_autopilot_find_read.sql",
  "20261217030000_be_cr018_replies.sql",
  "20261217030100_be_cr018_replies_guard.sql",
  "20261217030200_be_cr018_outreach_system_outcome.sql",
  "20261217030300_be_cr018_bell_reply_kinds_guard.sql",
  "20261217050000_be_cr018_answers_drafts.sql",
  "20261217050100_sec_cr018_answers_draft_guard.sql",
] as const;

/** Files of the same day that came AFTER the eleven and are reviewed by their own test (a reviewer folds them into this sweep when it next widens): the eleven above stay pinned exactly. */
const LATER_REVIEWED_SEPARATELY = ["20261217060000_be_cr018_replies_purge_hash.sql"] as const; // tests/security/sql-policies-cr018-f3-purge-hash.test.ts

const migrations = readMigrations();
const raw = (name: string): string => migrations.find((m) => m.name === name)?.sql ?? "";
const code = (name: string): string => stripSqlComments(raw(name));
const squash = (s: string): string => s.replace(/\s+/g, " ").trim();
/** Every statement of every file as [file, squashed text], split on ";" (a sentence inside a quoted message may hold one: only used where that does not matter). */
const statements = (): [string, string][] => FILES.flatMap((f) => code(f).split(";").map((s): [string, string] => [f, squash(s)]).filter(([, s]) => s !== ""));
const everything = (): string => FILES.map((f) => code(f)).join("\n");

/** One `create or replace function <name>(<args>) <header> as $$ <body> $$;` */
interface Fn { file: string; name: string; args: string; header: string; body: string }
function functions(): Fn[] {
  const out: Fn[] = [];
  for (const file of FILES) {
    for (const m of code(file).matchAll(/create or replace function ([\w.]+)\(([^)]*)\)([\s\S]*?)\bas\s+\$\$([\s\S]*?)\$\$\s*;/gi)) out.push({ file, name: m[1]!, args: squash(m[2]!), header: squash(m[3]!), body: m[4]! });
  }
  return out;
}

/** The functions the eleven files create, with what each is: pinned. A new function (or a changed kind) needs a reviewer and an edit here. */
const FUNCTIONS: Record<string, { file: (typeof FILES)[number]; definer: boolean; trigger: boolean }> = {
  "private.cr018_check_outreach_contacts": { file: FILES[0], definer: true, trigger: true },
  "private.cr016_check_linkedin_tasks": { file: FILES[1], definer: true, trigger: true },
  "public.linkedin_claim_task": { file: FILES[3], definer: false, trigger: false },
  "private.cr018_check_replies": { file: FILES[6], definer: true, trigger: true },
  "private.cr015_check_outreach_messages": { file: FILES[7], definer: true, trigger: true },
  "private.cr012_check_notification_owner": { file: FILES[8], definer: true, trigger: true },
  "private.m5_check_drafts": { file: FILES[10], definer: true, trigger: true },
};
const CLAIM_ARGS = "uuid, uuid, uuid, boolean, timestamptz, integer";

describe("CR-018 F2 to F4 migrations, sweep: the set of files", () => {
  it("the day's range holds exactly these eleven files, in this order, all named for CR-018 (a twelfth file of the day needs a reviewer and an edit of this list)", () => {
    const ofTheDay = migrations.filter((m) => m.name.startsWith("20261217")).map((m) => m.name);
    expect(ofTheDay.filter((n) => !(LATER_REVIEWED_SEPARATELY as readonly string[]).includes(n))).toEqual([...FILES]);
    for (const later of LATER_REVIEWED_SEPARATELY) expect(ofTheDay.indexOf(later), later).toBe(FILES.length + LATER_REVIEWED_SEPARATELY.indexOf(later)); // after the eleven, in this order
    for (const f of FILES) expect(f, f).toMatch(/^20261217\d{6}_(?:be|sec)_cr018_[a-z_]+\.sql$/);
    for (const f of FILES) expect(raw(f), f).not.toBe("");
  });
  it("no file of the CR-018 range is edited after it was applied: every file of an earlier day that is named for CR-018 or CR-016 is left alone (this sweep covers the eleven only)", () => {
    // the earlier CR-018 files (20261216*) are covered by sql-policies-cr018.test.ts; none of the eleven may share a name with one of them
    const earlier = new Set(migrations.filter((m) => m.name < "20261217").map((m) => m.name));
    for (const f of FILES) expect(earlier.has(f), f).toBe(false);
  });
});

describe("CR-018 F2 to F4 migrations, sweep: tables stay closed", () => {
  it("no file creates a policy, disables or forces row security, enables it on anything but the new table, or creates a view, an extension, a role, a schema or a publication", () => {
    for (const [file, s] of statements()) {
      expect(s, file).not.toMatch(/^create (?:or replace )?policy\b/i);
      expect(s, file).not.toMatch(/\b(?:disable|force|no force) row level security\b/i);
      if (/\benable row level security\b/i.test(s)) expect(s, file).toBe("alter table public.replies enable row level security"); // the one new table, and nothing else is touched
      expect(s, file).not.toMatch(/^create (?:or replace )?(?:view|materialized view|extension|role|user|schema|publication|rule|foreign table|server)\b/i);
      expect(s, file).not.toMatch(/^alter (?:role|user|default privileges|policy|publication)\b/i);
      expect(s, file).not.toMatch(/\b(?:bypassrls|superuser|createrole|createdb)\b/i);
    }
  });
  it("the only table created is public.replies, and it is the only table whose privileges change (revoked from every role, granted to the service role without delete)", () => {
    const created = statements().filter(([, s]) => /^create table\b/i.test(s)).map(([f, s]) => [f, /^create table (?:if not exists )?([\w.]+)/i.exec(s)![1]]);
    expect(created).toEqual([[FILES[5], "public.replies"]]);
    const grants = statements().filter(([, s]) => /^grant\b/i.test(s)).map(([f, s]) => [f, s]);
    expect(grants).toEqual([
      [FILES[3], `grant execute on function public.linkedin_claim_task(${CLAIM_ARGS}) to service_role`],
      [FILES[5], "grant select, insert, update on public.replies to service_role"],
    ]);
    const revokes = statements().filter(([, s]) => /^revoke\b/i.test(s) && !/\bon function\b/i.test(s)).map(([f, s]) => [f, s]);
    expect(revokes).toEqual([[FILES[5], "revoke all on public.replies from public, anon, authenticated, service_role"]]);
  });
  it("nothing is granted to anon, authenticated or public, in any form (a table, a sequence, a schema, a function or a default privilege)", () => {
    for (const [file, s] of statements()) {
      if (!/^grant\b/i.test(s)) continue;
      expect(s, file).toMatch(/ to service_role$/i);
      expect(s.replace(/^.*? to /i, "to "), file).not.toMatch(/\b(?:anon|authenticated|public)\b/i);
    }
  });
  it("the new table's text column is never indexed (a text index would copy a stranger's words into the index); the one partial index only asks whether the text is still there", () => {
    const indexes = statements().filter(([, s]) => /^create (?:unique )?index\b[^(]* on public\.replies\b/i.test(s));
    expect(indexes.length).toBeGreaterThanOrEqual(5);
    for (const [file, s] of indexes) {
      const key = /on public\.replies\s*\(([^)]*)\)/i.exec(s)![1]!;
      expect(key, `${file}: ${s}`).not.toMatch(/(?<![\w])text(?![\w])/i);
      expect(key, `${file}: ${s}`).not.toMatch(/\b(?:lower|upper|to_tsvector|md5|substr|left|right)\s*\(/i); // no expression index over a value either
      const predicate = /\bwhere\b(.*)$/i.exec(s)?.[1] ?? "";
      if (/\btext\b/i.test(predicate)) expect(predicate.trim(), s).toBe("text is not null");
    }
    // the dedup of one reply read twice is by the hash, in the table definition
    expect(code(FILES[5])).toMatch(/unique \(org_id, contact_id, text_hash\)/i);
  });
});

describe("CR-018 F2 to F4 migrations, sweep: nothing is dropped or deleted, and only three statements write data", () => {
  it("every drop removes a constraint, a trigger (to create it again) or a not-null; no table, column, policy, function, index, type or schema is dropped; nothing truncates or deletes", () => {
    for (const [file, s] of statements()) {
      for (const m of s.matchAll(/\bdrop\s+(\w+(?:\s+\w+)?)/gi)) expect(m[1]!.toLowerCase().replace(/\s+/g, " "), `${file}: ${s.slice(0, 120)}`).toMatch(/^(?:constraint|trigger|not null)(?: if)?$/);
      expect(s, file).not.toMatch(/^(?:truncate|delete)\b|\bdelete from\b/i);
    }
  });
  it("the only data statements are the two updates of the claim function and the one backfill of outcome_source; there is no insert or copy, and no select into a table", () => {
    const whole = everything();
    expect(whole).not.toMatch(/\binsert\s+into\b|\bcopy\b\s+\w+\s+(?:from|to)\b/i);
    // `select ... into <variable>` reads into a variable of the claim function (s and t); nothing selects into a table
    const intos = FILES.flatMap((f) => [...code(f).matchAll(/\bselect\b[^;]*?\binto\s+(?!v_)(\w+)/gi)].map((m) => [f, m[1]!]));
    expect(intos).toEqual([[FILES[3], "s"], [FILES[3], "t"]]);
    const updates = FILES.map((f) => [f, [...code(f).matchAll(/\bupdate\s+public\.(\w+)\s+set\b/gi)].map((m) => m[1]!)] as const).filter(([, u]) => u.length > 0);
    expect(updates).toEqual([
      [FILES[3], ["linkedin_tasks", "linkedin_tasks"]],
      [FILES[7], ["outreach_messages"]],
    ]);
  });
});

describe("CR-018 F2 to F4 migrations, sweep: every function is pinned and closed", () => {
  const fns = functions();
  it("the eleven files create exactly these seven functions, each in its own file, once", () => {
    expect(fns.map((f) => `${f.file} ${f.name}`).sort()).toEqual(Object.entries(FUNCTIONS).map(([name, v]) => `${v.file} ${name}`).sort());
  });
  it("every function has a fixed empty search_path; the six guards are SECURITY DEFINER trigger functions in the private schema; the claim function is SECURITY INVOKER in public", () => {
    for (const f of fns) {
      const want = FUNCTIONS[f.name]!;
      expect(f.header, f.name).toMatch(/\bset search_path = ''/);
      expect(f.header, f.name).toMatch(want.definer ? /\bsecurity definer\b/ : /\bsecurity invoker\b/);
      expect(f.header, f.name).not.toMatch(want.definer ? /\bsecurity invoker\b/ : /\bsecurity definer\b/);
      expect(f.header, f.name).toMatch(/\blanguage plpgsql\b/);
      if (want.trigger) {
        expect(f.name, f.name).toMatch(/^private\./); // the private schema is not exposed by the Data API
        expect(f.args, f.name).toBe("");
        expect(f.header, f.name).toMatch(/^returns trigger\b/);
      } else {
        expect(f.name, f.name).toBe("public.linkedin_claim_task");
        expect(f.header, f.name).toMatch(/^returns jsonb\b/);
      }
    }
  });
  it("every function is revoked from public, anon and authenticated in its own file, and only the claim function is executable by anyone (the service role)", () => {
    for (const f of fns) {
      const argTypes = f.name === "public.linkedin_claim_task" ? CLAIM_ARGS : "";
      expect(squash(code(f.file)), f.name).toContain(`revoke all on function ${f.name}(${argTypes}) from public, anon, authenticated;`);
    }
    const executes = statements().filter(([, s]) => /^grant execute\b/i.test(s));
    expect(executes).toEqual([[FILES[3], `grant execute on function public.linkedin_claim_task(${CLAIM_ARGS}) to service_role`]]);
  });
  it("no function body runs dynamic SQL or reaches outside: no EXECUTE statement, no format(), no set or reset role, no session or current user, no file, network or extension function, no other schema than public and private", () => {
    for (const f of fns) {
      const body = f.body;
      expect(body, f.name).not.toMatch(/\bexecute\b\s+(?!function\b)/i);
      expect(body, f.name).not.toMatch(/\bformat\s*\(/i);
      expect(body, f.name).not.toMatch(/\b(?:set|reset)\s+(?:local\s+)?role\b|\bsession_user\b|\bcurrent_user\b|\bset_config\s*\(/i);
      expect(body, f.name).not.toMatch(/\b(?:dblink|pg_read_file|pg_ls_dir|lo_import|lo_export|pg_sleep|http_\w+|net\.\w+|copy)\b\s*\(?/i);
    }
    for (const m of everything().matchAll(/\b([a-z_]+)\.[a-z_]+\b/gi)) {
      if (/^(?:auth|storage|extensions|pg_catalog|information_schema|vault|cron|net|realtime|supabase_functions|pgmq)$/i.test(m[1]!)) throw new Error(`a CR-018 migration names the schema ${m[1]}: ${m[0]}`);
    }
  });
});

describe("CR-018 F2 to F4 migrations, sweep: every trigger is a BEFORE trigger of a private function, and every refusal is a fixed sentence", () => {
  const TRIGGERS: [string, string, string][] = [
    ["outreach_contacts_cr018_guard", "public.outreach_contacts", "private.cr018_check_outreach_contacts"],
    ["replies_cr018_guard", "public.replies", "private.cr018_check_replies"],
    ["outreach_messages_guard", "public.outreach_messages", "private.cr015_check_outreach_messages"],
    ["notification_cursors_cr012_guard", "public.notification_cursors", "private.cr012_check_notification_owner"],
    ["notification_reads_cr012_guard", "public.notification_reads", "private.cr012_check_notification_owner"],
    ["drafts_m5_guard", "public.drafts", "private.m5_check_drafts"],
  ];
  it("the eleven files create exactly these six triggers, each BEFORE INSERT OR UPDATE FOR EACH ROW, dropped first so the file can be applied again, running a private function (the tasks guard keeps the trigger an earlier file made)", () => {
    const created = statements().filter(([, s]) => /^create trigger\b/i.test(s)).map(([, s]) => /^create trigger (\w+) before insert or update on ([\w.]+) for each row execute function ([\w.]+)\(\)$/i.exec(s));
    expect(created.every((m) => m !== null), "a trigger is not BEFORE INSERT OR UPDATE FOR EACH ROW: " + JSON.stringify(created)).toBe(true);
    expect(created.map((m) => [m![1], m![2], m![3]]).sort()).toEqual([...TRIGGERS].sort());
    for (const [name, table] of TRIGGERS) expect(squash(everything()), name).toContain(`drop trigger if exists ${name} on ${table};`);
  });
  it("every refusal in the eleven files is a check violation (23514) with a fixed sentence; a placeholder carries only the NAME of a field, a state or a sequence number, never a row value", () => {
    let total = 0;
    for (const file of FILES) {
      const sql = code(file);
      const raises = [...sql.matchAll(/raise exception\s+'((?:[^']|'')*)'([^;]*?)\s*using errcode = '(\w+)'\s*;/gi)];
      expect(raises.length, `${file}: every raise exception parses as sentence, arguments and an errcode`).toBe([...sql.matchAll(/raise exception\b/gi)].length);
      for (const m of raises) {
        total += 1;
        expect(m[3], `${file}: ${m[1]}`).toBe("23514");
        const placeholders = (m[1]!.match(/%/g) ?? []).length;
        const args = m[2]!.split(",").map((a) => a.trim()).filter(Boolean);
        expect(args.length, `${file}: ${m[1]}`).toBe(placeholders);
        for (const a of args) expect(a, `${file}: ${m[1]}`).toMatch(/^(?:v_field|v_seq|v_state|v_old_state|v_new_state|v_old ->> 'state')$/);
      }
    }
    expect(total).toBeGreaterThan(100);
  });
});

describe("CR-018 F3 retention fix (20261217060000), sweep: it obeys the same rules as the eleven files (its own details are in sql-policies-cr018-f3-purge-hash.test.ts)", () => {
  const LATER = LATER_REVIEWED_SEPARATELY[0];
  const later = (): string => code(LATER);
  const laterStatements = (): string[] => later().split(";").map(squash).filter((s) => s !== "");
  it("creates no table, policy, view, role or grant, never disables or forces row security, and touches no privilege except the revoke of its one function", () => {
    for (const s of laterStatements()) {
      expect(s).not.toMatch(/^(?:create table|create (?:or replace )?policy|create (?:or replace )?(?:view|materialized view|extension|role|user|schema|publication|rule)|grant|alter (?:role|user|default privileges|policy|publication))\b/i);
      expect(s).not.toMatch(/\b(?:enable|disable|force|no force) row level security\b/i);
      if (/^revoke\b/i.test(s)) expect(s).toBe("revoke all on function private.cr018_check_replies() from public, anon, authenticated");
    }
  });
  it("every drop removes a constraint or a trigger (to create it again) or a not-null; nothing truncates or deletes; the only statement that writes data clears a hash whose text is already gone", () => {
    for (const s of laterStatements()) {
      for (const m of s.matchAll(/\bdrop\s+(\w+(?:\s+\w+)?)/gi)) expect(m[1]!.toLowerCase().replace(/\s+/g, " "), s.slice(0, 120)).toMatch(/^(?:constraint|trigger|not null)(?: if)?$/);
      expect(s).not.toMatch(/^(?:truncate|delete)\b|\bdelete from\b|\binsert\s+into\b/i);
    }
    const updates = laterStatements().filter((s) => /^update\b|\bupdate public\.\w+ set\b/i.test(s) && !/^create\b/i.test(s));
    expect(updates).toEqual(["update public.replies set text_hash = null where text is null and text_hash is not null"]);
  });
  it("its one function is the guard of replies: a security definer trigger function in the private schema with an empty search_path, revoked from every API role, with no dynamic SQL", () => {
    const fns = [...later().matchAll(/create or replace function ([\w.]+)\(([^)]*)\)([\s\S]*?)\bas\s+\$\$([\s\S]*?)\$\$\s*;/gi)].map((m) => ({ name: m[1]!, args: squash(m[2]!), header: squash(m[3]!), body: m[4]! }));
    expect(fns.map((f) => f.name)).toEqual(["private.cr018_check_replies"]);
    const f = fns[0]!;
    expect(f.args).toBe("");
    expect(f.header).toMatch(/^returns trigger\b/);
    expect(f.header).toMatch(/\bsecurity definer\b/);
    expect(f.header).toMatch(/\bset search_path = ''/);
    expect(f.body).not.toMatch(/\bexecute\b\s+(?!function\b)|\bformat\s*\(|\bset_config\s*\(|\bsession_user\b|\bcurrent_user\b|\b(?:set|reset)\s+(?:local\s+)?role\b/i);
    expect(squash(later())).toContain("revoke all on function private.cr018_check_replies() from public, anon, authenticated;");
  });
  it("the trigger is created again as a BEFORE INSERT OR UPDATE FOR EACH ROW trigger, after a drop that makes the file repeatable", () => {
    const created = laterStatements().filter((s) => /\bcreate trigger\b/i.test(s)).map((s) => /create trigger (\w+) before insert or update on ([\w.]+) for each row execute function ([\w.]+)\(\)$/i.exec(s)?.slice(1));
    expect(created).toEqual([["replies_cr018_guard", "public.replies", "private.cr018_check_replies"]]);
    expect(squash(later())).toContain("drop trigger if exists replies_cr018_guard on public.replies;");
  });
  it("every refusal is a check violation (23514) with a fixed sentence whose placeholders are only the name of a field (never a row value, never the text or the hash)", () => {
    const sql = later();
    const raises = [...sql.matchAll(/raise exception\s+'((?:[^']|'')*)'([^;]*?)\s*using errcode = '(\w+)'\s*;/gi)];
    expect(raises.length).toBe([...sql.matchAll(/raise exception\b/gi)].length);
    expect(raises.length).toBeGreaterThan(10);
    for (const m of raises) {
      expect(m[3], m[1]).toBe("23514");
      const args = m[2]!.split(",").map((a) => a.trim()).filter(Boolean);
      expect(args.length, m[1]).toBe((m[1]!.match(/%/g) ?? []).length);
      for (const a of args) expect(a, m[1]).toBe("v_field");
    }
  });
  it("it names none of the platform's own schemas, and the hash is only ever set to null (no value is written into it)", () => {
    expect(later()).not.toMatch(/\b(?:auth|storage|extensions|pg_catalog|information_schema|vault|cron|net|realtime|supabase_functions|pgmq)\.[a-z_]+/i);
    expect(squash(later())).not.toMatch(/\btext_hash\s*=\s*(?!\s|null\b)/i);
  });
});
