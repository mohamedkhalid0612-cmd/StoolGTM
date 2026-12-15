#!/usr/bin/env node
/**
 * Safety scan: enforces PRD v2.2 hard rules on every PR (testing-strategy.md §2).
 * Created by the coordinator in M0; owned by WS-SEC from M1 (coordination.md §2).
 * Exit code 1 if any rule is broken. No dependencies; runs on Windows and Linux.
 */
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, relative, sep } from "node:path";

const root = process.cwd();
const SKIP_DIRS = new Set(["node_modules", ".next", ".git", "out", "build", "coverage", ".claude", "dist", ".dev-ai"]);
const TEXT_EXT = /\.(ts|tsx|js|mjs|cjs|json|sql|toml|md|yml|yaml|env|example|txt)$/i;
const violations = [];
const add = (rule, file, detail) => violations.push({ rule, file: relative(root, file).split(sep).join("/"), detail });

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const p = join(dir, name);
    const s = statSync(p);
    if (s.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const files = walk(root);
const rel = (f) => relative(root, f).split(sep).join("/");
const isLocalSecretFile = (f) => /(^|\/)\.env($|\.(?!example$).+)/.test(rel(f)) || /^supabase\/\.env/.test(rel(f));

// Rule S1: no real secrets in files that can be committed (.env files are git-ignored and skipped).
const SECRET_PATTERNS = [
  [/sb_secret_[A-Za-z0-9_-]{10,}/, "Supabase secret key"],
  [/sk-ant-[A-Za-z0-9_-]{10,}/, "Anthropic API key"],
  [/\bfc-[A-Za-z0-9]{20,}/, "Firecrawl API key"],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/, "GitHub fine-grained token"],
  [/\bghp_[A-Za-z0-9]{20,}/, "GitHub classic token"],
  [/\bsbp_[A-Za-z0-9]{20,}/, "Supabase personal access token"],
  [/eyJhbGciOi[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}/, "JWT (possible legacy Supabase key)"],
  [/postgres(ql)?:\/\/[^:\s]+:(?!postgres@)[^@\s]{6,}@/, "Postgres connection string with a password"],
];
for (const f of files) {
  if (isLocalSecretFile(f) || !TEXT_EXT.test(f) && !rel(f).startsWith(".env")) continue;
  if (rel(f) === "scripts/safety-scan/scan.mjs") continue;
  const text = readFileSync(f, "utf8");
  for (const [re, label] of SECRET_PATTERNS) if (re.test(text)) add("S1 no secrets in repo", f, label);
}

// Rule S2: Firecrawl only via /scrape with the basic proxy (FR-RES-3, prohibited action P4).
const codeFiles = files.filter((f) => /\.(ts|tsx|js|mjs)$/.test(f) && !rel(f).startsWith("scripts/safety-scan/") && !/\.test\.tsx?$/.test(f));
// M3 hardening: comments are ignored (a comment may say what is forbidden); quoted keys (JSON style) and SDK method
// calls are covered; the check also runs on supabase/functions (Edge Functions), which are code files like any other.
const stripCodeComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[\s;,{(])\/\/[^\n]*/gm, "$1");
for (const f of codeFiles) {
  const text = stripCodeComments(readFileSync(f, "utf8"));
  if (/["'`]?proxy["'`]?\s*[:=]\s*["'`](stealth|enhanced|auto)["'`]/i.test(text)) add("S2 Firecrawl basic proxy only", f, "stealth/enhanced/auto proxy option found");
  if (/firecrawl/i.test(text)) {
    const endpoint = /\/v\d+\/(crawl|map|search|extract|batch\/scrape)\b/.test(text)
      || /firecrawl\.dev\/(?:v\d+\/)?(crawl|map|search|extract|batch)\b/i.test(text)
      || /["'`]\/(?:v\d+\/)?(crawl|map|search|extract)["'`]/.test(text)
      || /\$\{[^}]*\}\/(?:v\d+\/)?(crawl|map|search|extract)\b/.test(text);
    const sdk = /\.(crawlUrl|asyncCrawlUrl|mapUrl|asyncBatchScrapeUrls|batchScrapeUrls|checkCrawlStatus)\s*\(/.test(text);
    // M4b (D-15, P-34): the discovery search provider is the one reviewed place that may name the search endpoint; it must still never use a non-basic proxy or a scrape option (checked above and by tests/security/discovery-m4b.test.ts).
    const isDiscoverySearch = /(^|[\\/])lib[\\/]research[\\/]discovery[\\/]firecrawl-search\.ts$/.test(f);
    if ((endpoint && !isDiscoverySearch) || sdk) add("S2 Firecrawl /scrape only", f, "Firecrawl crawl/map/search/extract endpoint or SDK call referenced");
  }
}

// Rule S3: no send route unless guarded by the founder switch F1 (P1, prohibited action P1).
for (const f of files) {
  const r = rel(f);
  if (/^app\/api\/.*\/send\//.test(r) || /^app\/api\/.*send.*\/route\.ts$/.test(r)) {
    const text = readFileSync(f, "utf8");
    if (!text.includes("SEND_AFTER_APPROVAL_ENABLED")) add("S3 no send route without F1 guard", f, "send route not guarded by SEND_AFTER_APPROVAL_ENABLED");
  }
}

// Rule S4: Claude is never given tools (PRD §7.7). Applies to the AI library and Edge Functions.
for (const f of codeFiles) {
  const r = rel(f);
  if (!(r.startsWith("lib/ai/") || r.startsWith("supabase/functions/"))) continue;
  const text = stripCodeComments(readFileSync(f, "utf8"));
  if (/["'`]?\btools["'`]?\s*:/.test(text) || /tool_choice/.test(text)) add("S4 Claude gets no tools", f, "tools/tool_choice passed to the model");
  // M4: the other ways to hand tools over: `params.tools = [...]`, `params["tools"] = ...`, a shorthand property `{ system, tools }`,
  // and MCP servers (which are tools too). A bare word "tools" inside a string or a comment is not matched.
  if (/[.\[]\s*["'`]?tools["'`]?\s*\]?\s*=(?!=)/.test(text) || /(?:^|[{,]\s*)tools\s*(?:,|\})/m.test(text) || /\bmcp_servers\b/.test(text)) {
    add("S4 Claude gets no tools", f, "tools assigned or shorthand-passed to the model request");
  }
  // M3: Anthropic server-side tool types (web search, computer use, bash, text editor) are tools too.
  if (/\b(web_search|web_fetch|computer|bash|text_editor|code_execution)_\d{8}\b/.test(text)) add("S4 Claude gets no tools", f, "Anthropic tool type referenced");
}

// Rule S13 (M4, code half): a snippet is never cut to more than 300 characters, and the constant stays 300 (FR-RES-6).
// Heuristic: it reads `snippet ... .slice(0, N)` / `.substring(0, N)` / `.slice(-N)` and every definition of SNIPPET_MAX_CHARS.
// The Zod schema (max 300) and the database CHECK (migration scan, below) are the backstops.
for (const f of codeFiles) {
  const text = stripCodeComments(readFileSync(f, "utf8"));
  for (const m of text.matchAll(/snippet[^;\n]{0,80}?\.(?:slice|substring|substr)\(\s*0\s*,\s*(\d+)\s*\)/gi)) {
    if (Number(m[1]) > 300) add("S13 finding snippet cap", f, `a snippet is cut to ${m[1]} characters (limit 300)`);
  }
  for (const m of text.matchAll(/\bSNIPPET_MAX_CHARS\s*=\s*(\d+)/g)) {
    if (Number(m[1]) !== 300) add("S13 finding snippet cap", f, `SNIPPET_MAX_CHARS is ${m[1]} (must be 300)`);
  }
  // M4b: lib/contracts/discovery.ts holds the RAW search-engine snippet (up to 1000 characters, used by code only, never stored as evidence);
  // the stored candidate quote is capped at 500 there. That one file is exempt from the schema check; every other file keeps the 300 limit.
  const isDiscoveryContract = /(^|[\\/])lib[\\/]contracts[\\/]discovery\.ts$/.test(f);
  if (!isDiscoveryContract && /\bsnippet\b[^;\n]{0,40}\.max\(\s*(\d+)\s*\)/i.test(text)) {
    for (const m of text.matchAll(/\bsnippet\b[^;\n]{0,40}\.max\(\s*(\d+)\s*\)/gi)) {
      if (Number(m[1]) > 300) add("S13 finding snippet cap", f, `a snippet schema allows ${m[1]} characters (limit 300)`);
    }
  }
}

// Rule S14 (CR-008 Phase 1): no page of a social platform is ever fetched, and social hosts are named only in the reviewed places.
// Research may SEARCH for public mentions (the search provider returns the engine's own snippet) but never READ a social page.
//   a) No `fetch(` anywhere (code or tests) whose arguments name a social host.
//   b) Code that decides what to keep (lib/research/mentions/** and lib/contracts/mentions.ts) names social hosts as DATA (classifier and constants)
//      and makes no network call at all: no fetch, XMLHttpRequest, axios, http(s).request, WebSocket, EventSource, sendBeacon.
//   c) Non-test code outside the reviewed list below does not name a social host at all (a hard-coded fetch target is the thing to prevent).
// Reviewed list (each entry is a place that holds hosts as data, never as a fetch target; add one only with a coordinator review):
//   lib/research/discovery/**   the search provider module and the company-only filter lists (M4b, D-15)
//   lib/research/mentions/**    the classifier and constants of the mentions step (CR-008)
//   lib/contracts/mentions.ts   PLATFORM_HOSTS (CR-008)
//   lib/contracts/outreach.ts   linkedinCompanySearchUrl, the link of "Open on LinkedIn" built in the person's own browser (CR-015, reviewed 2026-12-15)
//   lib/contracts/linkedin.ts   normalizeLinkedInProfileUrl: the pattern that accepts a pasted personal profile link and refuses every other host (CR-016, reviewed 2026-12-15); server code imports the function and never names the host
// Comments are ignored (a comment may say what is forbidden). Test files may name hosts as fixtures but still fail (a).
const SOCIAL_HOST = /(?<![A-Za-z0-9-])(?:linkedin\.com|instagram\.com|twitter\.com|facebook\.com|youtube\.com|youtube-nocookie\.com|youtu\.be|lnkd\.in|fb\.com)(?![A-Za-z0-9-])|(?<=["'`/\s@(])(?:www\.)?x\.com(?![A-Za-z0-9-])/i;
// Reviewed 2026-12-01 (coordinator): lib/domain/mentions.ts holds the defence-in-depth personal-profile path patterns, lib/ui/mocks/mentions.ts and lib/research/__fixtures__/sites.ts are sample data for the mock backend and the fake sites (the fixture site lists social links on purpose). Neither fetches anything.
const SOCIAL_NAMING_ALLOWED = /^(lib\/research\/discovery\/|lib\/research\/mentions\/|lib\/contracts\/mentions\.ts$|lib\/contracts\/outreach\.ts$|lib\/contracts\/linkedin\.ts$|lib\/domain\/mentions\.ts$|lib\/ui\/mocks\/mentions\.ts$|lib\/research\/__fixtures__\/sites\.ts$)/;
const MENTIONS_CODE = /^(lib\/research\/mentions\/|lib\/contracts\/mentions\.ts$)/;
const NETWORK_CALL = /\b(?:fetch|axios|XMLHttpRequest|WebSocket|EventSource)\b\s*[(.]?|\bnavigator\s*\.\s*sendBeacon\b|\bhttps?\s*\.\s*(?:request|get)\s*\(|from\s+["']node:https?["']|require\(\s*["']node:https?["']\s*\)/;
const allCodeFiles = files.filter((f) => /\.(ts|tsx|js|mjs)$/.test(f) && !rel(f).startsWith("scripts/safety-scan/"));
for (const f of allCodeFiles) {
  const r = rel(f);
  const text = stripCodeComments(readFileSync(f, "utf8"));
  const isTest = /\.test\.tsx?$/.test(r) || r.startsWith("tests/");
  if (/\bfetch\b/.test(text)) {
    for (const m of text.matchAll(/\bfetch\s*\(/g)) {
      if (SOCIAL_HOST.test(callArgs(text, m.index + m[0].length - 1))) {
        add("S14 no fetch of a social host", f, "a fetch( call names a social platform host");
        break;
      }
    }
  }
  if (MENTIONS_CODE.test(r) && !isTest && NETWORK_CALL.test(text)) {
    add("S14 mentions code makes no network call", f, "the mentions step reads search results through the port only; it never calls fetch, axios, a socket or an http client");
  }
  if (!isTest && !SOCIAL_NAMING_ALLOWED.test(r) && SOCIAL_HOST.test(text)) {
    add("S14 social hosts only in reviewed modules", f, "a social platform host is named outside lib/research/discovery, lib/research/mentions, lib/contracts/mentions.ts, lib/contracts/outreach.ts and lib/contracts/linkedin.ts");
  }
}

// Rule S12 (M3): run-log writers never put page text in a log entry (FR-LOG-5, hard rule "run logs never hold page text").
// Honest scope: a heuristic. It reads every call of appendLog(...) and every insert/upsert into run_log_entries in
// non-test code and fails when the argument names a page-content field (markdown, html, content, body, text,
// snippet, pageText) as an object key or reads it from another object. A determined author can get around a text
// scan; the database backstop (size cap trigger in sec M3 migration 3/3) and the QA fixture test cover the rest.
const PAGE_TEXT_KEY = /\b(markdown|rawHtml|html|content|body|pageText|text|snippet)\s*(?::|,|\})/;
const PAGE_TEXT_READ = /\.(markdown|rawHtml|html|content|body|pageText)\b/;
function callArgs(text, openIdx) {
  // returns the text between the "(" at openIdx and its matching ")", skipping quoted strings
  let depth = 0;
  let quote = null;
  for (let i = openIdx; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return text.slice(openIdx + 1, i);
  }
  return text.slice(openIdx + 1);
}
const withoutStrings = (s) => s.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g, '""');
for (const f of codeFiles) {
  const text = stripCodeComments(readFileSync(f, "utf8"));
  if (!/append(?:Run)?Log|run_log_entries/.test(text)) continue;
  const spots = [
    ...[...text.matchAll(/\bappend(?:Run)?Log\s*\(/g)].map((m) => m.index + m[0].length - 1),
    ...[...text.matchAll(/run_log_entries["'`]?\s*\)?\s*\.(?:insert|upsert)\s*\(/g)].map((m) => m.index + m[0].length - 1),
  ];
  for (const open of spots) {
    const args = withoutStrings(callArgs(text, open));
    if (PAGE_TEXT_KEY.test(args) || PAGE_TEXT_READ.test(args)) {
      add("S12 run log holds no page text", f, "a run-log write names a page-content field (markdown, html, content, body, text or snippet)");
      break;
    }
  }
}

// Rule S5: banned direct dependencies (automation/evasion/email-finding/sending libraries).
const BANNED = [
  "puppeteer-extra-plugin-stealth", "puppeteer-extra", "playwright-extra", "linkedin-api", "linkedin-private-api",
  "2captcha", "anti-captcha", "capsolver", "hunter.io", "email-verifier", "nodemailer",
];
const pkgPath = join(root, "package.json");
if (existsSync(pkgPath)) {
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
  for (const name of Object.keys(deps)) if (BANNED.includes(name)) add("S5 banned dependency", pkgPath, name);
}

// Rule S6: the send-after-approval switch must default to false in .env.example.
const envExample = join(root, ".env.example");
if (existsSync(envExample) && !/^SEND_AFTER_APPROVAL_ENABLED=false\s*$/m.test(readFileSync(envExample, "utf8"))) {
  add("S6 F1 switch off by default", envExample, "SEND_AFTER_APPROVAL_ENABLED must be false");
}

// ---------- Database rules S7–S11 (owned by WS-SEC; NFR-SEC-1, RK03) ----------
// Parsing is deliberately simple: comments are stripped before matching, statements are split on ";".
// Dollar-quoted function bodies are handled for S9 only. Fixture tests: tests/security/safety-scan.test.ts.
const migrationFiles = files.filter((f) => /^supabase\/migrations\/[^/]+\.sql$/.test(rel(f)));
const stripSqlComments = (sql) => sql.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\n]*/g, " ");
const unquote = (id) => id.replace(/"/g, "").toLowerCase();
const bareName = (id) => unquote(id).replace(/^public\./, "");

for (const f of migrationFiles) {
  const raw = readFileSync(f, "utf8");
  const sql = stripSqlComments(raw);

  // S7: every table created in a migration is also put under Row-Level Security in the same migration.
  const createTable = /create\s+table\s+(?:if\s+not\s+exists\s+)?((?:"?[\w]+"?\.)?"?[\w]+"?)/gi;
  for (const m of sql.matchAll(createTable)) {
    const name = bareName(m[1]);
    if (name.includes(".")) continue; // only the public schema (the default) is application data
    const enable = new RegExp(`alter\\s+table\\s+(?:if\\s+exists\\s+)?(?:only\\s+)?(?:"?public"?\\.)?"?${name}"?\\s+enable\\s+row\\s+level\\s+security`, "i");
    if (!enable.test(sql)) add("S7 table without RLS", f, `table "${name}" is created but never gets "enable row level security" in the same migration`);
  }

  // S8: policies are never public. Each needs "to <role>" without anon/public, and no "using (true)".
  for (const chunk of raw.split(";")) {
    if (!/create\s+policy/i.test(stripSqlComments(chunk))) continue;
    if (/^[ \t]*--\s*allow-public\b/im.test(chunk)) continue; // must start a comment line; a mention inside prose does not count // explicit, coordinator-reviewed exception
    const stmt = stripSqlComments(chunk).replace(/\s+/g, " ").trim();
    const name = /create\s+policy\s+("[^"]+"|\S+)/i.exec(stmt)?.[1] ?? "?";
    const to = /\bto\s+([\w",\s]+?)(?=\s+(?:using|with\s+check)\b|$)/i.exec(stmt);
    if (!to) add("S8 policy must name roles", f, `policy ${name} has no "to" clause (defaults to public, which includes anon)`);
    else if (/\b(anon|public)\b/i.test(to[1])) add("S8 no public policy", f, `policy ${name} is granted to anon/public without "-- allow-public"`);
    if (/\b(using|with\s+check)\s*\(\s*(true|1\s*=\s*1)\s*\)/i.test(stmt)) add("S8 no always-true policy", f, `policy ${name} uses an always-true condition without "-- allow-public"`);
  }

  // S10 (M2): no GRANT to anon or public on any table or sequence (anon has no privilege on application data).
  for (const chunk of sql.split(";")) {
    const stmt = chunk.replace(/\s+/g, " ").trim();
    if (!/^grant\b/i.test(stmt) || /\bon\s+(?:function|schema|type|language)\b/i.test(stmt)) continue;
    if (/\bto\b[^;]*\b(anon|public)\b/i.test(stmt.replace(/^.*?\bto\b/i, "to"))) add("S10 no grant to anon/public", f, `"${stmt.slice(0, 80)}" grants table privileges to anon or public`);
  }

  // S11 (M2): row level security is never turned off or bypassed for API roles.
  if (/disable\s+row\s+level\s+security/i.test(sql)) add("S11 RLS never disabled", f, `"disable row level security" found`);
  if (/\bbypassrls\b/i.test(sql) && !/\bnobypassrls\b/i.test(sql)) add("S11 RLS never bypassed", f, `"bypassrls" attribute granted`);

  // S13 (M4, SQL half): the finding snippet cap (FR-RES-6, at most 300 characters) and the provenance rule (FR-PRV-2) are never loosened.
  for (const m of sql.matchAll(/length\s*\(\s*snippet\s*\)\s*<=?\s*(\d+)/gi)) {
    if (Number(m[1]) > 300) add("S13 finding snippet cap", f, `a database check allows a snippet of ${m[1]} characters (limit 300)`);
  }
  if (/drop\s+constraint\s+(?:if\s+exists\s+)?"?verified_has_provenance"?/i.test(sql) && !/add\s+constraint\s+"?verified_has_provenance"?/i.test(sql)) {
    add("S13 verified findings need provenance", f, `constraint verified_has_provenance is dropped and not re-added`);
  }
  if (/alter\s+table\s+(?:only\s+)?(?:public\.)?findings\b[^;]*\balter\s+column\s+snippet\b[^;]*\btype\b/i.test(sql)) {
    add("S13 finding snippet cap", f, `findings.snippet column type is changed`);
  }

  // S9: SECURITY DEFINER functions must pin search_path (header or trailing options; the body is skipped).
  const fnStart = /create\s+(?:or\s+replace\s+)?function\b/gi;
  for (const m of sql.matchAll(fnStart)) {
    const rest = sql.slice(m.index);
    const dollar = /\$([A-Za-z_]\w*)?\$/.exec(rest);
    let header;
    let tail = "";
    if (dollar) {
      header = rest.slice(0, dollar.index);
      const bodyEnd = rest.indexOf(dollar[0], dollar.index + dollar[0].length);
      const after = bodyEnd === -1 ? "" : rest.slice(bodyEnd + dollar[0].length);
      tail = after.slice(0, after.indexOf(";") === -1 ? undefined : after.indexOf(";"));
    } else {
      header = rest.slice(0, rest.indexOf(";") === -1 ? undefined : rest.indexOf(";"));
    }
    const opts = `${header} ${tail}`;
    if (/security\s+definer/i.test(opts) && !/\bset\s+search_path\b/i.test(opts)) {
      const fname = /function\s+("?[\w.]+"?)/i.exec(header)?.[1] ?? "?";
      add("S9 security definer needs search_path", f, `function ${fname} is SECURITY DEFINER without "set search_path"`);
    }
  }
}

// ---------- Drafting and approval rules S18–S20 (M5, owned by WS-SEC; P1, P7, NFR-SEC-1, FR-APR-4) ----------
// S15–S17 are the PRD's fixture scenarios (a quote with hidden instructions, Germany, a hypothesis stated as a fact), so these rules start at S18.
// Fixture tests: tests/security/safety-scan-m5.test.ts. Behaviour tests: tests/security/drafts-m5.test.ts and rls-m5.test.ts.
const APPROVE_ROUTE = "app/api/drafts/[id]/approve/route.ts";
for (const f of files) {
  const r = rel(f);
  if (!r.startsWith("app/api/") || /\.test\.tsx?$/.test(r)) continue;
  // S18a: nothing sends in M5. Stricter than S3 (which lets a send route exist behind the founder switch F1): F1 stays off in M5 and there is no send route at all.
  if (/send/i.test(r)) add("S18 no send route in M5", f, `a path under app/api names "send": nothing is sent by the product in M5 (F1 stays off, P1)`);
  // S18b: no bulk, batch, mass or automatic approval route (FR-APR-4, AC67). A reviewer approves one draft at a time, by its id in the path.
  if (/bulk|batch|\bmass|approve[-_]?(all|many|multiple|every)|auto[-_]?approv|approv\w*[-_]?auto/i.test(r)) add("S18 no bulk or automatic approval route", f, "a path under app/api names a bulk, batch, mass or automatic approval");
  // S18c: the only route that mentions approving is the per-draft one.
  if (/approv/i.test(r) && r !== APPROVE_ROUTE) add("S18 approve only per draft", f, `a path under app/api mentions approving outside ${APPROVE_ROUTE}`);
}
{
  const approveRoute = files.find((f) => rel(f) === APPROVE_ROUTE);
  if (approveRoute && /\bdraft_ids\b|\bids\s*[:=\[]/.test(stripCodeComments(readFileSync(approveRoute, "utf8")))) {
    add("S18 approve only per draft", approveRoute, "the approve route reads a list of drafts (draft_ids or ids); it acts on the draft in the path only");
  }
  for (const f of codeFiles) {
    const text = stripCodeComments(readFileSync(f, "utf8"));
    if (/\b(?:approveAll\w*|approveMany\w*|approveDrafts|approveSelected\w*|bulkApprove\w*|batchApprove\w*|autoApprove\w*)\b/.test(text)) {
      add("S18 no bulk or automatic approval code", f, "an identifier approves many drafts or approves by itself (approveAll, approveMany, approveDrafts, approveSelected, bulkApprove, batchApprove, autoApprove)");
    }
  }
}

// Rule S19: no code that can change a draft's state names the state SENT (P1: the product sends nothing; the contract has no edge into SENT and the database guard refuses it).
// Scope: the code that runs on the server or without a person. Screens may label the state (components/ui/StatusBadge.tsx); lib/contracts names it. A file that really needs the word is reviewed by WS-SEC and listed here.
const S19_SCOPE = /^(app\/api\/|lib\/server\/|lib\/domain\/|lib\/ai\/|lib\/research\/|supabase\/functions\/|scripts\/)/;
for (const f of codeFiles) {
  if (!S19_SCOPE.test(rel(f))) continue;
  if (/["'`]SENT["'`]/.test(stripCodeComments(readFileSync(f, "utf8")))) add("S19 nothing moves a draft to SENT", f, `the state "SENT" is named as a value in code that can change a draft (nothing in M5 sends; lib/contracts and the screens' labels are the only places that name it)`);
}

// Rule S20: the AI library is a pure seam (NFR-SEC-1, P7). Nothing in lib/ai imports the server, the app, a database client or the draft modules, so the model's answer can only ever be data that a caller validates.
for (const f of codeFiles) {
  if (!rel(f).startsWith("lib/ai/")) continue;
  if (/(?:\bfrom|\bimport|\brequire)\s*\(?\s*["'](?:@\/lib\/server\b|@\/app\/|@\/lib\/domain\/draft|(?:\.\.?\/)+(?:server|app)\/|@supabase\/)/.test(stripCodeComments(readFileSync(f, "utf8")))) {
    add("S20 lib/ai imports no server code", f, "lib/ai imports lib/server, app/, a draft domain module or a database client: the AI library must stay a pure seam that returns data");
  }
}

// Rule S21 (CR-015, WS-SEC): no LinkedIn automation. The outreach workspace records what a PERSON did; the product never drives a browser, never handles a LinkedIn session
// and never reaches LinkedIn from the server (CR-016 is the record of why; prohibited actions P1 and P4). Two checks here, on product code (tests and the scan itself are skipped);
// the third, no network call that names LinkedIn, is rule S14a above (a `fetch(` naming a social host fails anywhere, and S14c keeps the host out of every other file):
//   (a) no browser-automation package is imported or listed in package.json (puppeteer, playwright, selenium, webdriver, chromium);
//   (b) no code writes `document.cookie` (reading a cookie or the framework's own cookie helpers for the app's sign-in are not affected);
// The "Open on LinkedIn" link is a plain anchor built in the browser from the company name (lib/contracts/outreach.ts) and is not touched by any of these checks.
const AUTOMATION_PACKAGES = /^(?:puppeteer(?:-[\w-]+)?|playwright(?:-[\w-]+)?|@playwright\/[\w-]+|selenium-webdriver|webdriverio|@wdio\/[\w-]+|chromium|chrome-aws-lambda|@sparticuz\/chromium|nightmare|zombie|jsdom-browser)$/;
{
  const pkgFile = files.find((f) => rel(f) === "package.json");
  if (pkgFile) {
    try {
      const pkg = JSON.parse(readFileSync(pkgFile, "utf8"));
      for (const section of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
        for (const name of Object.keys(pkg[section] ?? {})) {
          if (AUTOMATION_PACKAGES.test(name)) add("S21 no browser automation", pkgFile, `package.json lists the browser-automation package "${name}" (${section}): the product never drives a browser (CR-016 is not built)`);
        }
      }
    } catch {
      /* an unreadable package.json is reported by other checks; nothing to add here */
    }
  }
  for (const f of codeFiles) {
    if (rel(f).startsWith("scripts/")) continue;
    const text = stripCodeComments(readFileSync(f, "utf8"));
    const imp = /(?:\bfrom|\bimport|\brequire)\s*\(?\s*["']([^"']+)["']/g;
    let m;
    while ((m = imp.exec(text))) {
      const name = m[1].startsWith("@") ? m[1].split("/").slice(0, 2).join("/") : m[1].split("/")[0];
      if (AUTOMATION_PACKAGES.test(name)) add("S21 no browser automation", f, `imports the browser-automation package "${name}": the product never drives a browser (CR-016 is not built)`);
    }
    if (/\bdocument\s*\.\s*cookie\s*=(?!=)/.test(text)) add("S21 no cookie writing", f, "writes document.cookie: the product never stores or replays a session cookie of another site");
  }
}

if (violations.length) {
  console.error(`Safety scan FAILED: ${violations.length} violation(s)`);
  for (const v of violations) console.error(`  [${v.rule}] ${v.file}: ${v.detail}`);
  process.exit(1);
}
console.log(`Safety scan passed: ${files.length} files checked against rules S1–S14, S18–S20 and S21.`);
