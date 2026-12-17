/**
 * Offline SQL review tests (CR-018 phase F2, WS-BE-1): the five migration files of the people search and the shared task plumbing:
 *   20261217010000_be_cr018_contacts_source.sql        (outreach_contacts: source, do_not_contact, thread_closed_at, reply_checked_at, a new guard)
 *   20261217020000_be_cr018_tasks_find_reply.sql       (linkedin_tasks: two more kinds, contact_id may be null, one open search per company, the replaced guard)
 *   20261217021000_be_cr018_settings_search_limits.sql (linkedin_settings: search_daily, search_hourly, reply_check_daily)
 *   20261217022000_be_cr018_claim_find_reply.sql       (linkedin_claim_task, third version)
 *   20261217023000_be_cr018_autopilot_find_read.sql    (autopilot_settings: three switches and the booking link; autopilot_counters: 13 metrics)
 * No database needed. Source of truth: lib/contracts/linkedin.ts, lib/contracts/autopilot.ts, lib/contracts/meetings.ts and project-docs/cr018-kickoff.md.
 *
 * HONEST SCOPE: nothing here runs the SQL, and nothing here parses it (there is no SQL parser in this repository). The tests read the migration text and compare its constants with the contract in both
 * directions (the defaults, the ceilings, the kinds, the metrics), prove the security properties that the text can show (row security untouched, no policy, no grant to a signed-in or public role, a fixed
 * search_path, a check violation for every refusal, service-role-only execute), and prove "the same function plus marked blocks" for the two functions that are replaced (the tasks guard and the claim
 * function) by cutting the marked blocks out and comparing the rest with the latest APPLIED text word for word, so the older kinds' rules are provably untouched. The live proof (the refusals with the service
 * role, the claim under real concurrency, a first run of the files with no syntax error) is a later test that needs the migrations applied, which needs the owner's separate yes.
 */
import { describe, expect, it } from "vitest";
import { AutopilotDayNumbers, BOOKING_LINK_MAX_CHARS, ContactView, LINKEDIN_LIMIT_CEILINGS, LINKEDIN_LIMIT_DEFAULTS, TASK_KINDS } from "@/lib/contracts";
import { readMigrations, stripSqlComments } from "@/lib/security/sql";

const CONTACTS_FILE = "20261217010000_be_cr018_contacts_source.sql";
const TASKS_FILE = "20261217020000_be_cr018_tasks_find_reply.sql";
const LIMITS_FILE = "20261217021000_be_cr018_settings_search_limits.sql";
const CLAIM_FILE = "20261217022000_be_cr018_claim_find_reply.sql";
const AUTOPILOT_FILE = "20261217023000_be_cr018_autopilot_find_read.sql";
const FILES = [CONTACTS_FILE, TASKS_FILE, LIMITS_FILE, CLAIM_FILE, AUTOPILOT_FILE] as const;
/** The sources of a contact, read from the contract's view (an inline enum there). */
const CONTACT_SOURCES = ContactView.shape.source.unwrap().options;
const LAST_APPLIED_FILE = "20261216040000_sec_cr018_draft_autopilot_guard.sql";

const migrations = readMigrations();
const raw = (name: string): string => migrations.find((m) => m.name === name)?.sql ?? "";
const code = (name: string): string => stripSqlComments(raw(name));
const squash = (text: string) => text.replace(/\s+/g, " ").trim();
const fnDefinition = (sql: string, qualified: string): string => {
  const name = qualified.replace(/\./g, "\\.");
  return new RegExp(`create or replace function ${name}\\([^)]*\\)[\\s\\S]*?\\r?\\n\\$\\$;`, "i").exec(sql)?.[0] ?? "";
};
const quoted = (text: string): string[] => [...text.matchAll(/'([A-Za-z_]+)'/g)].map((m) => m[1]);
const sorted = (xs: readonly string[]) => [...xs].sort();
/** Cuts every block between the CR-018 phase F2 markers (the markers included). */
const cutBlocks = (text: string): { rest: string; blocks: string[] } => {
  const blocks: string[] = [];
  const rest = text.replace(/[ \t]*-- >>> CR-018 phase F2[^\n]*\n[\s\S]*?-- <<< CR-018 phase F2[^\n]*\n/g, (b) => {
    blocks.push(b);
    return "";
  });
  return { rest, blocks };
};
const earlier = (before: string) => migrations.filter((m) => m.name < before);
const latestApplied = (qualified: string, before: string): string => {
  for (const m of [...earlier(before)].reverse()) {
    const def = fnDefinition(m.sql, qualified);
    if (def) return def;
  }
  return "";
};

describe("CR-018 phase F2 migrations: the files", () => {
  it("are five new files in the BE range of the day, in the order they depend on each other, after every applied file", () => {
    for (const f of FILES) expect(raw(f), f).not.toBe("");
    expect(sorted(FILES)).toEqual([...FILES]); // the order of the constant is the order of the names
    for (const f of FILES) {
      expect(f > LAST_APPLIED_FILE, f).toBe(true);
      expect(/^20261217(01|02)\d{4}_be_cr018_[a-z_]+\.sql$/.test(f), f).toBe(true); // the range 010000 to 029999 of WS-BE-1
    }
    // the guard reads the contact columns, the claim function reads the settings columns and the kinds
    expect(CONTACTS_FILE < TASKS_FILE && TASKS_FILE < LIMITS_FILE && LIMITS_FILE < CLAIM_FILE && CLAIM_FILE < AUTOPILOT_FILE).toBe(true);
  });

  it("each says it is NOT APPLIED, what is NOT checked here, and its assumptions for the coordinator", () => {
    for (const f of FILES) {
      const text = raw(f);
      expect(text, f).toMatch(/-- NOT APPLIED/);
      expect(text, f).toMatch(/NOT checked here \(code only/);
      expect(text, f).toMatch(/ASSUMPTIONS \(coordinator/);
      expect(text.startsWith("-- CR-018 phase F2 (WS-BE-1)"), f).toBe(true);
    }
  });

  it("never edit an earlier file: the only files this range adds are these five, and none of them drops a table, a column, a policy or a function", () => {
    expect(sorted(migrations.filter((m) => /^20261217(01|02)\d{4}_/.test(m.name)).map((m) => m.name))).toEqual([...FILES]);
    for (const f of FILES) {
      const sql = code(f);
      expect(sql, f).not.toMatch(/\bdrop\s+(table|column|policy|function|schema|view)\b/i);
      expect(sql, f).not.toMatch(/\btruncate\b|\bdelete\s+from\b/i);
      if (f !== CLAIM_FILE) expect(sql, f).not.toMatch(/\bupdate\s+public\./i); // only the claim function writes a task row (the claim itself), as it always did
      expect(sql, f).not.toMatch(/\b(enable|disable|force|no force)\s+row\s+level\s+security\b/i); // the tables keep their row security as the earlier files set it
      expect(sql, f).not.toMatch(/\bcreate\s+policy\b/i);
    }
  });

  it("grant nothing to a signed-in or public role; the only grant is execute of the claim function, to the service role", () => {
    for (const f of FILES) {
      const sql = code(f);
      for (const g of sql.matchAll(/\bgrant\b[^;]*;/gi)) expect(g[0], f).toMatch(/grant execute on function public\.linkedin_claim_task\(.*\) to service_role;/i);
      expect(sql, f).not.toMatch(/\bto\s+(anon|authenticated|public)\b/i);
    }
    expect(code(CLAIM_FILE)).toMatch(/revoke all on function public\.linkedin_claim_task\(uuid, uuid, uuid, boolean, timestamptz, integer\) from public, anon, authenticated;/);
    expect(code(CLAIM_FILE)).toMatch(/grant execute on function public\.linkedin_claim_task\(uuid, uuid, uuid, boolean, timestamptz, integer\) to service_role;/);
  });

  it("every function it creates has a fixed empty search_path; the two guards are SECURITY DEFINER and revoked from the signed-in roles", () => {
    for (const f of FILES) {
      for (const m of code(f).matchAll(/create or replace function [\s\S]*?\n\$\$;/gi)) {
        expect(m[0], f).toMatch(/set search_path = ''/);
      }
    }
    for (const [file, fn] of [
      [CONTACTS_FILE, "private.cr018_check_outreach_contacts"],
      [TASKS_FILE, "private.cr016_check_linkedin_tasks"],
    ] as const) {
      const def = fnDefinition(code(file), fn);
      expect(def, fn).toMatch(/security definer/i);
      expect(code(file), fn).toContain(`revoke all on function ${fn}() from public, anon, authenticated;`);
    }
    // the claim function keeps the attribute it was applied with: invoker, so the service role's own rights apply
    expect(fnDefinition(code(CLAIM_FILE), "public.linkedin_claim_task")).toMatch(/security invoker/i);
  });

  it("every refusal is a check violation (23514) and names no row value (no name, link or text can enter an error)", () => {
    // the contacts guard is all new; in the tasks guard only the three marked blocks are new (the rest is the applied text, proved word for word below)
    const mine = cutBlocks(fnDefinition(raw(TASKS_FILE), "private.cr016_check_linkedin_tasks")).blocks.map((b) => stripSqlComments(b));
    const sources: [string, string][] = [
      [CONTACTS_FILE, code(CONTACTS_FILE)],
      [TASKS_FILE + " (marked blocks)", mine.join("\n")],
    ];
    for (const [f, sql] of sources) {
      const raises = [...sql.matchAll(/raise exception ([\s\S]*?);/gi)].map((m) => m[1]);
      expect(raises.length, f).toBeGreaterThan(0);
      for (const r of raises) {
        expect(r, `${f}: ${r}`).toMatch(/using errcode = '23514'/);
        expect(r, `${f}: ${r}`).not.toMatch(/%/); // a fixed sentence: no placeholder, so no row value can enter an error
      }
    }
  });
});

describe("the contacts file: where a contact came from and whether it may be written to", () => {
  const sql = code(CONTACTS_FILE);

  it("adds the four columns with defaults that keep every existing row valid", () => {
    expect(sql).toContain("add column if not exists source text not null default 'person'");
    expect(sql).toContain("add column if not exists do_not_contact boolean not null default false");
    expect(sql).toContain("add column if not exists thread_closed_at timestamptz null");
    expect(sql).toContain("add column if not exists reply_checked_at timestamptz null");
  });

  it("the sources are the contract's, and a contact the search found has no member who added it", () => {
    expect(sorted(quoted(/outreach_contacts_source_chk check \(([^;]*)\);/.exec(sql)?.[1] ?? ""))).toEqual(sorted(CONTACT_SOURCES));
    expect(squash(sql)).toContain("outreach_contacts_source_added_by_chk check (source <> 'companion_search' or added_by is null)");
  });

  it("the new guard is a second function on its own trigger: the CR-016 contact guard is not redefined or dropped here", () => {
    expect(sql).toContain("create or replace function private.cr018_check_outreach_contacts()");
    expect(sql).toMatch(/create trigger outreach_contacts_cr018_guard\s+before insert or update on public\.outreach_contacts\s+for each row execute function private\.cr018_check_outreach_contacts\(\)/);
    expect(sql).not.toMatch(/cr016_check_outreach_contacts/);
    expect(sql).not.toMatch(/outreach_contacts_guard\b/);
  });

  it("the guard keeps four rules: a contact starts clean, the source never changes, a stop never goes back, the two dates only move forward", () => {
    const fn = squash(fnDefinition(sql, "private.cr018_check_outreach_contacts"));
    expect(fn).toContain("v_row ->> 'source' is null or not ((v_row ->> 'source') = any (array['person', 'companion_search']))");
    expect(fn).toMatch(/\(v_row ->> 'do_not_contact'\)::boolean is true or v_row ->> 'thread_closed_at' is not null or v_row ->> 'reply_checked_at' is not null/);
    expect(fn).toContain("v_row -> 'source' is distinct from v_old -> 'source'");
    expect(fn).toMatch(/\(v_old ->> 'do_not_contact'\)::boolean is true and \(v_row ->> 'do_not_contact'\)::boolean is not true/);
    expect(fn).toMatch(/v_old ->> 'thread_closed_at' is not null and v_row ->> 'thread_closed_at' is null/);
    expect(fn).toMatch(/\(v_row ->> 'reply_checked_at'\)::timestamptz < \(v_old ->> 'reply_checked_at'\)::timestamptz/);
    expect(fn).toContain("to_jsonb(new)"); // the new columns are read from the row as data: the function also runs when a column is missing
  });

  it("the source list and the stop flag are the only things it asks of a row: it never reads a name, a link or a text", () => {
    const fn = fnDefinition(sql, "private.cr018_check_outreach_contacts");
    expect(fn).not.toMatch(/'name'|'headline'|'text'|'message'/);
    // the profile link is read only to tell "the same person" from "another person" (an equality, never copied into a message)
    expect([...fn.matchAll(/'profile_url'/g)].length).toBe(2);
  });
});

describe("the tasks file: two more kinds and the replaced guard", () => {
  const sql = code(TASKS_FILE);

  it("the kind constraint lists exactly the five kinds of the contract", () => {
    const list = /linkedin_tasks_kind_chk check \(kind in \(([^)]*)\)\)/.exec(sql)?.[1] ?? "";
    expect(sorted(quoted(list))).toEqual(sorted(TASK_KINDS));
    expect(TASK_KINDS).toHaveLength(5);
  });

  it("a search has no contact and every other task has one; there is one open search per company and one open read per contact", () => {
    const s = squash(sql);
    expect(s).toContain("alter table public.linkedin_tasks alter column contact_id drop not null");
    expect(s).toContain("linkedin_tasks_contact_kind_chk check ((kind = 'FIND_CONTACTS') = (contact_id is null))");
    expect(s).toContain("create unique index if not exists linkedin_tasks_open_find_key on public.linkedin_tasks (company_id) where kind = 'FIND_CONTACTS' and state in ('QUEUED', 'CLAIMED')");
    expect(s).toContain("create unique index if not exists linkedin_tasks_open_reply_key on public.linkedin_tasks (contact_id) where kind = 'CHECK_REPLY' and state in ('QUEUED', 'CLAIMED')");
  });

  it("the replaced guard is the latest applied text word for word once the three marked blocks are cut out", () => {
    const applied = latestApplied("private.cr016_check_linkedin_tasks", TASKS_FILE);
    expect(applied, "the applied guard is found").not.toBe("");
    const mine = fnDefinition(raw(TASKS_FILE), "private.cr016_check_linkedin_tasks");
    expect(mine).not.toBe("");
    const { rest, blocks } = cutBlocks(mine);
    expect(blocks).toHaveLength(3);
    expect(squash(stripSqlComments(rest))).toBe(squash(stripSqlComments(applied)));
  });

  it("the three blocks hold the new rules: a search is queued and has no contact, nothing for a person who asked to be left alone, a read is queued", () => {
    const { blocks } = cutBlocks(fnDefinition(raw(TASKS_FILE), "private.cr016_check_linkedin_tasks"));
    const [find, stop, read] = blocks.map((b) => squash(stripSqlComments(b)));
    expect(find).toContain("'FIND_CONTACTS'");
    expect(find).toMatch(/contact_id/);
    expect(find).toMatch(/'QUEUED'/);
    expect(find).toMatch(/return new;/); // a search has no contact to look up: the rest of the insert rules do not apply to it
    expect(stop).toMatch(/do_not_contact/);
    expect(stop).toMatch(/thread_closed_at/);
    expect(stop).toMatch(/'CHECK_REPLY'/);
    expect(read).toMatch(/'CHECK_REPLY'/);
    for (const b of blocks) expect(b).toMatch(/errcode = '23514'|elsif|if /);
  });
});

describe("the limits file: three more limits, the contract's defaults and ceilings", () => {
  const sql = squash(code(LIMITS_FILE));

  it("each column has the contract's default and ceiling, and 0 is allowed (switched off)", () => {
    for (const key of ["search_daily", "search_hourly", "reply_check_daily"] as const) {
      expect(sql, key).toContain(`add column if not exists ${key} integer not null default ${LINKEDIN_LIMIT_DEFAULTS[key]} check (${key} between 0 and ${LINKEDIN_LIMIT_CEILINGS[key]})`);
    }
    expect(LINKEDIN_LIMIT_DEFAULTS).toMatchObject({ search_daily: 15, search_hourly: 3, reply_check_daily: 40 });
    expect(LINKEDIN_LIMIT_CEILINGS).toMatchObject({ search_daily: 30, search_hourly: 6, reply_check_daily: 100 });
  });

  it("only adds three columns: nothing else in the file", () => {
    expect(sql.split(";").map((s) => s.trim()).filter(Boolean)).toHaveLength(3);
  });
});

describe("the claim function: the applied text plus three named changes", () => {
  const mine = fnDefinition(raw(CLAIM_FILE), "public.linkedin_claim_task");
  const applied = latestApplied("public.linkedin_claim_task", CLAIM_FILE);

  it("has the same signature, attributes and grants as the applied function", () => {
    expect(mine).not.toBe("");
    expect(applied).not.toBe("");
    const head = (t: string) => squash(t.slice(0, t.indexOf("begin")));
    expect(head(mine)).toBe(head(applied));
  });

  it("equals the applied function once the marked block is cut and the two changed lines and the changed attempt rule are put back", () => {
    const { rest, blocks } = cutBlocks(mine);
    expect(blocks).toHaveLength(1);
    let text = stripSqlComments(rest);
    const swap = (from: string, to: string) => {
      expect(squash(text), from).toContain(squash(from));
      text = squash(text).replace(squash(from), squash(to));
    };
    swap(`(t.kind in ('MESSAGE', 'FIND_CONTACTS', 'CHECK_REPLY') and t.attempts >= 1)`, `(t.kind = 'MESSAGE' and t.attempts >= 1)`);
    swap(
      `v_day_limit := case t.kind when 'CONNECT' then s.connect_daily when 'MESSAGE' then s.message_daily when 'FIND_CONTACTS' then s.search_daily when 'CHECK_REPLY' then s.reply_check_daily else s.check_daily end;`,
      `v_day_limit := case t.kind when 'CONNECT' then s.connect_daily when 'MESSAGE' then s.message_daily else s.check_daily end;`,
    );
    swap(
      `v_hour_limit := case t.kind when 'CONNECT' then s.connect_hourly when 'MESSAGE' then s.message_hourly when 'FIND_CONTACTS' then s.search_hourly else null end;`,
      `v_hour_limit := case t.kind when 'CONNECT' then s.connect_hourly when 'MESSAGE' then s.message_hourly else null end;`,
    );
    expect(squash(text)).toBe(squash(stripSqlComments(applied)));
  });

  it("the new limits come from the settings row: a search counts to search_daily and search_hourly, a read to reply_check_daily with no hourly limit", () => {
    const s = squash(stripSqlComments(mine));
    expect(s).toContain("when 'FIND_CONTACTS' then s.search_daily when 'CHECK_REPLY' then s.reply_check_daily");
    expect(s).toContain("when 'FIND_CONTACTS' then s.search_hourly else null end");
    expect(s).toContain("x.kind = t.kind"); // counted per kind: a search never uses a message place
  });

  it("the marked block refuses (TASK_TAKEN) a task for a person who asked to be left alone and a read of a closed conversation, and never a search", () => {
    const { blocks } = cutBlocks(mine);
    const b = squash(stripSqlComments(blocks[0]!));
    expect(b).toContain("t.kind <> 'FIND_CONTACTS'");
    expect(b).toContain("c.do_not_contact");
    expect(b).toContain("t.kind = 'CHECK_REPLY' and c.thread_closed_at is not null");
    expect(b).toContain("'reason', 'TASK_TAKEN'");
  });

  it("hands out no name, link or text: the function returns the task row and a reason, nothing joined from the contact or company", () => {
    const s = stripSqlComments(mine);
    expect(s).not.toMatch(/\bname\b|profile_url|headline|\bjoin\b/i);
  });
});

describe("the Autopilot file: switches, booking link and thirteen counter metrics", () => {
  const sql = squash(code(AUTOPILOT_FILE));

  it("the three switches are off by default and the link is empty", () => {
    for (const col of ["find_contacts", "read_replies", "answer_replies"]) expect(sql, col).toContain(`add column if not exists ${col} boolean not null default false`);
    expect(sql).toContain("add column if not exists booking_link text null");
  });

  it("answering needs reading: a row that answers what is never read is refused", () => {
    expect(sql).toContain("autopilot_settings_answer_needs_read_chk check (not answer_replies or read_replies)");
  });

  it("the booking link is https only with a host name, no address, no fragment, no space, within the contract's length", () => {
    const check = /autopilot_settings_booking_link_chk check \(([\s\S]*?)\); -- |autopilot_settings_booking_link_chk check \(([\s\S]*?)\) -- |autopilot_settings_booking_link_chk check \(([\s\S]*)$/.exec(sql);
    const text = check?.[0] ?? "";
    expect(text).toContain(`char_length(booking_link) <= ${BOOKING_LINK_MAX_CHARS}`);
    expect(BOOKING_LINK_MAX_CHARS).toBe(300);
    expect(text).toContain("booking_link is null or");
    expect(text).toContain("'^https://[a-z0-9-]+(\\.[a-z0-9-]+)+(/[^[:space:][:cntrl:]#]*)?$'"); // https, a host name with a dot, no user name, no port, no fragment, no space
    expect(text).toContain("booking_link !~ '^https://[0-9]{1,3}(\\.[0-9]{1,3}){3}(/|$)'"); // no bare address
  });

  it("the counter metrics are exactly the keys of AutopilotDayNumbers, so the take function accepts every number the contract shows", () => {
    const list = /autopilot_counters_metric_chk check \(\s*metric in \(([^)]*)\)\s*\)/.exec(code(AUTOPILOT_FILE))?.[1] ?? "";
    expect(sorted(quoted(list))).toEqual(sorted(Object.keys(AutopilotDayNumbers.shape)));
    expect(quoted(list)).toHaveLength(13);
  });

  it("only drops the two constraints it re-adds itself (nothing else is dropped)", () => {
    const drops = [...code(AUTOPILOT_FILE).matchAll(/drop constraint if exists (\w+)/gi)].map((m) => m[1]);
    expect(sorted(drops)).toEqual(["autopilot_counters_metric_chk", "autopilot_settings_answer_needs_read_chk", "autopilot_settings_booking_link_chk"]);
    for (const d of drops) expect(code(AUTOPILOT_FILE)).toMatch(new RegExp(`add constraint ${d} check`));
  });
});
