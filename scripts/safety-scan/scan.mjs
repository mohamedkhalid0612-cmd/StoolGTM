#!/usr/bin/env node
/**
 * Safety scan: enforces PRD v2.2 hard rules on every PR (testing-strategy.md §2).
 * Created by the coordinator in M0; owned by WS-SEC from M1 (coordination.md §2).
 * Exit code 1 if any rule is broken. No dependencies; runs on Windows and Linux.
 */
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { basename, dirname, extname, join, posix, relative, resolve, sep } from "node:path";

const root = process.cwd();
const SKIP_DIRS = new Set(["node_modules", ".next", ".git", "out", "build", "coverage", ".claude", "dist", ".dev-ai"]);
const TEXT_EXT = /\.(ts|tsx|js|mjs|cjs|json|sql|toml|md|yml|yaml|env|example|txt)$/i;
const violations = [];
const add = (rule, file, detail) => violations.push({ rule, file: relative(root, file).split(sep).join("/"), detail });

// CR-016: inside companion/ only node_modules and .git are skipped: a hand-written file in companion/dist, build, out or coverage is still the companion's code.
const COMPANION_KEEP_DIRS = new Set(["out", "build", "coverage", "dist"]);
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name) && !(COMPANION_KEEP_DIRS.has(name) && relative(root, dir).split(sep)[0] === "companion")) continue;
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
//   companion/src/selectors.mjs, companion/src/linkedin-urls.mjs and everything under companion/test/mock-linkedin/   the LinkedIn companion's page selectors, its profile-link check and its local mock page (CR-016 D8/D10, WS-SEC 2026-12-16). EXACT paths, nothing else in companion/ may name a social host. They hold hosts as data: a fetch( that names one still fails (a), and rule S22 refuses a literal host as a network target.
// Comments are ignored (a comment may say what is forbidden). Test files may name hosts as fixtures but still fail (a).
const SOCIAL_HOST = /(?<![A-Za-z0-9-])(?:linkedin\.com|instagram\.com|twitter\.com|facebook\.com|youtube\.com|youtube-nocookie\.com|youtu\.be|lnkd\.in|fb\.com)(?![A-Za-z0-9-])|(?<=["'`/\s@(])(?:www\.)?x\.com(?![A-Za-z0-9-])/i;
// Reviewed 2026-12-01 (coordinator): lib/domain/mentions.ts holds the defence-in-depth personal-profile path patterns, lib/ui/mocks/mentions.ts and lib/research/__fixtures__/sites.ts are sample data for the mock backend and the fake sites (the fixture site lists social links on purpose). Neither fetches anything.
const SOCIAL_NAMING_ALLOWED = /^(lib\/research\/discovery\/|lib\/research\/mentions\/|lib\/contracts\/mentions\.ts$|lib\/contracts\/outreach\.ts$|lib\/contracts\/linkedin\.ts$|lib\/domain\/mentions\.ts$|lib\/ui\/mocks\/mentions\.ts$|lib\/research\/__fixtures__\/sites\.ts$)/;
// CR-016 (WS-SEC, 2026-12-16): the LinkedIn companion lives in companion/ (rule S22). Only these exact paths may name a LinkedIn host there (the selectors, the profile-link check, the local mock page).
const COMPANION_LINKEDIN_REVIEWED = /^companion\/(?:src\/selectors\.mjs$|src\/linkedin-urls\.mjs$|test\/mock-linkedin\/)/;
const inCompanion = (r) => r.startsWith("companion/");
const MENTIONS_CODE = /^(lib\/research\/mentions\/|lib\/contracts\/mentions\.ts$)/;
const NETWORK_CALL = /\b(?:fetch|axios|XMLHttpRequest|WebSocket|EventSource)\b\s*[(.]?|\bnavigator\s*\.\s*sendBeacon\b|\bhttps?\s*\.\s*(?:request|get)\s*\(|from\s+["']node:https?["']|require\(\s*["']node:https?["']\s*\)/;
// CR-016: .cjs, .mts, .cts and .jsx are code too (the companion is plain Node files); the other rules keep their own file lists.
const allCodeFiles = files.filter((f) => /\.(ts|tsx|js|mjs|cjs|mts|cts|jsx)$/.test(f) && !rel(f).startsWith("scripts/safety-scan/"));
for (const f of allCodeFiles) {
  const r = rel(f);
  const text = stripCodeComments(readFileSync(f, "utf8"));
  // CR-016: a test file inside companion/ is not exempt from S14c: LinkedIn hosts there live only in the reviewed files (put fixtures under companion/test/mock-linkedin/).
  const isTest = (/\.test\.tsx?$/.test(r) || r.startsWith("tests/")) && !inCompanion(r);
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
  if (!isTest && !SOCIAL_NAMING_ALLOWED.test(r) && !COMPANION_LINKEDIN_REVIEWED.test(r) && SOCIAL_HOST.test(text)) {
    add("S14 social hosts only in reviewed modules", f, "a social platform host is named outside lib/research/discovery, lib/research/mentions, lib/contracts/mentions.ts, lib/contracts/outreach.ts, lib/contracts/linkedin.ts and, in companion/, src/selectors.mjs, src/linkedin-urls.mjs and test/mock-linkedin/");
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

// Rule S21 (CR-015, WS-SEC): no LinkedIn automation in the PRODUCT. The outreach workspace records what a PERSON did; the product never drives a browser, never handles a LinkedIn session
// and never reaches LinkedIn from the server (CR-016 is the record of why; prohibited actions P1 and P4). Checks here (the third, no network call that names LinkedIn, is rule S14a above:
// a `fetch(` naming a social host fails anywhere, and S14c keeps the host out of every other file):
//   (a) no browser-automation package is imported or listed in a package.json (puppeteer, playwright, selenium, webdriver, chromium). Every code file counts (.ts .tsx .js .mjs .cjs .mts .cts .jsx), tests
//       included; only real import, export-from, require and import() specifiers count (the text of a string or template literal that holds example code does not);
//   (b) no code writes `document.cookie` (reading a cookie or the framework's own cookie helpers for the app's sign-in are not affected; test files are skipped here);
//   (c) CR-016 (WS-SEC, 2026-12-16): no file outside companion/ imports or requires anything from the companion program or a path that names playwright. The ONE exception: a *.test.ts or *.test.tsx file
//       may import companion/src/api.mjs and companion/src/linkedin-urls.mjs (the two pure modules, which load no browser library; rule S22 keeps them pure), by any relative or "@/" path. Never
//       companion/src/browser-playwright.mjs, never anything inside companion/node_modules, never a specifier with "playwright" in it. Non-test product code imports nothing from companion/.
// EXISTING POLICY for scripts/ (unchanged, kept on purpose): the S21 import checks (a) and (c) and the cookie check (b) skip scripts/ (tooling such as the demo-video scripts is not product code);
// a package.json in scripts/ is still checked. scripts/safety-scan/ is skipped by every rule except S1.
// CR-016 (decision D10): the ONE exemption of check (a) is the folder `companion/` (the program on the person's own computer, with its own package.json): rule S22 below holds it to its own, stricter list.
// Check (b) applies there too. Every other folder, the ROOT package.json and any other package.json keep S21 in full.
// The "Open on LinkedIn" link is a plain anchor built in the browser from the company name (lib/contracts/outreach.ts) and is not touched by any of these checks.
const AUTOMATION_PACKAGES = /^(?:puppeteer(?:-[\w-]+)?|playwright(?:-[\w-]+)?|@playwright\/[\w-]+|selenium-webdriver|webdriverio|@wdio\/[\w-]+|chromium|chrome-aws-lambda|@sparticuz\/chromium|nightmare|zombie|jsdom-browser)$/;
const COMPANION_TEST_MAY_IMPORT = new Set(["companion/src/api.mjs", "companion/src/linkedin-urls.mjs"]);
const IMPORT_CONTEXT = /(?:\bfrom|\bimport|\brequire)\s*\(?\s*$/;
const importSpecifiers = (analysis) => analysis.strings.filter((t) => IMPORT_CONTEXT.test(t.before));
// Where a specifier points, as a path relative to the project root (null for a package name).
// The path is resolved, not searched for the word: the product's own routes and modules (app/api/companion/..., lib/server/companion-*.ts) are not the companion program.
function specifierTarget(file, spec) {
  const clean = spec.replace(/\\/g, "/");
  if (clean.startsWith("@/")) return posix.normalize(clean.slice(2));
  if (clean.startsWith(".")) return relative(root, resolve(dirname(file), clean)).split(sep).join("/");
  if (/^(?:[A-Za-z]:)?\//.test(clean)) return relative(root, resolve(clean)).split(sep).join("/");
  if (/^companion(?:\/|$)/i.test(clean)) return clean;
  return null;
}
{
  for (const pkgFile of files.filter((f) => /(^|\/)package\.json$/i.test(rel(f)) && !inCompanion(rel(f)))) {
    try {
      const pkg = JSON.parse(readFileSync(pkgFile, "utf8"));
      for (const section of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
        for (const name of Object.keys(pkg[section] ?? {})) {
          if (AUTOMATION_PACKAGES.test(name)) add("S21 no browser automation", pkgFile, `package.json lists the browser-automation package "${name}" (${section}): the product never drives a browser (only companion/ may, under rule S22)`);
        }
      }
    } catch {
      /* an unreadable package.json is reported by other checks; nothing to add here */
    }
  }
  for (const f of allCodeFiles) {
    const r = rel(f);
    if (r.startsWith("scripts/") || inCompanion(r)) continue;
    const isTestFile = /\.test\.tsx?$/.test(r);
    for (const t of importSpecifiers(analyzeSource(readFileSync(f, "utf8")))) {
      const spec = t.value;
      const name = spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0];
      if (AUTOMATION_PACKAGES.test(name)) add("S21 no browser automation", f, `imports the browser-automation package "${name}": the product never drives a browser (only companion/ may, under rule S22)`);
      const segments = spec.split(/[\\/]/);
      if (/playwright/i.test(spec) || (segments.includes("node_modules") && segments.some((x) => AUTOMATION_PACKAGES.test(x)))) {
        add("S21 no import of the companion or playwright", f, `imports "${spec}": no file outside companion/ imports a path that names playwright or reaches into node_modules for a browser library`);
      }
      const target = specifierTarget(f, spec);
      const touchesCompanion = target !== null && /^companion(?:\/|$)/i.test(target);
      if (touchesCompanion && !(isTestFile && target !== null && COMPANION_TEST_MAY_IMPORT.has(target))) {
        add("S21 no import of the companion or playwright", f, `imports "${spec}" from the companion program: only a *.test.ts or *.test.tsx file may import companion/src/api.mjs or companion/src/linkedin-urls.mjs, nothing else under companion/`);
      }
    }
  }
  for (const f of allCodeFiles) {
    const r = rel(f);
    if (r.startsWith("scripts/") || /\.test\.tsx?$/.test(r)) continue;
    if (/\bdocument\s*\.\s*cookie\s*=(?!=)/.test(stripCodeComments(readFileSync(f, "utf8")))) add("S21 no cookie writing", f, "writes document.cookie: the product never stores or replays a session cookie of another site");
  }
}

// ---------- Rule S22 (CR-016 phase E3, WS-SEC, decisions D8 and D10): the LinkedIn companion program ----------
// The companion is a Node program in `companion/` that drives the person's OWN installed Chrome with a dedicated profile folder on their disk. S21 exempts that one folder (it may use playwright-core and nothing else
// that drives a browser); S22 holds it to these binding rules. Applies to every source file under companion/ (.mjs .cjs .js .jsx .ts .tsx .mts .cts, tests included), to every package.json under companion/ and to
// companion/package-lock.json. Comments are ignored (they may say what is forbidden); strings are NOT ignored (a flag or a name inside a string is the thing to catch).
//   a) never read, export, write or store cookies or browser storage: cookies( addCookies( getCookies( clearCookies(, storageState, document.cookie, cookieStore, localStorage, sessionStorage, indexedDB,
//      and Chrome's own files (Cookies, Login Data, Web Data, Local State, Local Storage, Session Storage, IndexedDB) named as a path. The login lives in the Chrome profile folder and nowhere else; a profile
//      file inside the repository is a finding too.
//   b) no CAPTCHA-solving, proxy, stealth, fingerprint-evasion, cookie-store, scraping-framework or raw-debugging package; the only browser-automation package is playwright-core (D8; another library needs the owner's yes
//      and a change to this rule); no flag or option that proxies, spoofs the user agent, hides automation or switches a protection off (--proxy-server, --disable-web-security, --no-sandbox, --load-extension,
//      --disable-blink-features, --remote-debugging-port, certificate-error flags, userAgent options, addInitScript, connectOverCDP and the like); no TLS-verification bypass; no `playwright install` (no browser download).
//   c) no eval, no `Function(` / `new Function(`, no node:vm. (import() of a variable name is NOT refused: a package that is not listed in companion/package.json cannot be resolved, and the lists in b) cover every name that is.)
//   d) process.env: only the exact names in COMPANION_ENV_ALLOWED (no secret is read from the environment); the whole object, destructuring and computed keys are refused.
//   e) the only host the program talks to is the API address from its settings, read at run time: no network call (fetch( globalThis.fetch( sendBeacon( http.request( https.request( http.get( https.get( net.connect(
//      tls.connect( WebSocket( EventSource( XMLHttpRequest) whose target is a string or template literal, and no literal http(s)/ws(s) host anywhere in companion source (except an RFC 2606 placeholder such as
//      https://dashboard.example.com, and a loopback address inside a sentence of a message). Build the target from the settings value
//      (`${apiUrl}/api/...` or new URL(path, apiUrl)). A literal localhost, 127.0.0.1 or [::1] call target is allowed ONLY under companion/test/ (which may also hold URLs as plain data, such as the inputs of the address check). A LinkedIn host may be NAMED only in the reviewed files of rule S14 (selectors.mjs,
//      linkedin-urls.mjs, test/mock-linkedin/; a companion test file is NOT exempt from S14c) and even there never as a network call target; there it is data (a selector, a check on a link the server handed out).
//   f) (review of 2026-12-16) no child_process anywhere in companion/ except `import { execFile } from "node:child_process"` in companion/src/settings.mjs (no exec, spawn, fork, *Sync, no shell option);
//      no install-time script in a companion package.json (preinstall, install, postinstall, prepare, prepublish) and no script that downloads (curl, wget, iwr, Invoke-WebRequest, a URL);
//      only known file types in companion/ outside node_modules (.mjs .js .cjs .ts .json .md .html .css .txt and .gitignore; no .ps1 .sh .bat .cmd .exe .dll .node .vbs; an extension in capitals is refused);
//      the page is never scripted or captured: no newCDPSession, .evaluate(, $eval, $$eval, waitForFunction, exposeFunction, .route(, .screenshot(, .content(, evaluateHandle;
//      fetch( only in companion/src/api.mjs and under companion/test/ (no other raw network module or call outside companion/test/); the browser is launched only in companion/src/browser-playwright.mjs,
//      and that file must say `chromiumSandbox: true` (the library otherwise adds --no-sandbox by itself); companion/src/api.mjs, linkedin-urls.mjs and protocol.mjs (the modules the product's tests may import,
//      rule S21c) import no package, no playwright and no browser file.
// Fixture tests: tests/security/safety-scan-cr016.test.ts.
const COMPANION_ENV_ALLOWED = new Set(["COMPANION_HOME", "COMPANION_API_URL", "COMPANION_CHROME_PATH", "HOME", "USERPROFILE"]);
const COMPANION_ONLY_AUTOMATION = "playwright-core";
const COMPANION_SOURCE = /\.(?:mjs|cjs|js|jsx|ts|tsx|mts|cts)$/;
const COMPANION_ALLOWED_EXT = new Set([".mjs", ".js", ".cjs", ".ts", ".json", ".md", ".html", ".css", ".txt"]);
const COMPANION_BANNED_EXT = /^\.(?:ps1|sh|bat|cmd|exe|dll|node|vbs)$/;
const COMPANION_CHILD_PROCESS_FILE = "companion/src/settings.mjs";
const COMPANION_FETCH_FILE = "companion/src/api.mjs";
const COMPANION_BROWSER_FILE = "companion/src/browser-playwright.mjs";
const COMPANION_PURE_MODULES = new Set(["companion/src/api.mjs", "companion/src/linkedin-urls.mjs", "companion/src/protocol.mjs"]);
const COMPANION_INSTALL_SCRIPTS = new Set(["preinstall", "install", "postinstall", "prepare", "prepublish"]);
const COMPANION_DOWNLOAD_SCRIPT = /\b(?:curl|wget|iwr|Invoke-WebRequest|Invoke-RestMethod)\b|https?:\/\//i;
const COMPANION_SANDBOX_TRUE = /(?:\bchromiumSandbox|["']chromiumSandbox["'])\s*:\s*true\b/;
const COMPANION_BAD_PACKAGES = new RegExp(
  "^(?:" + [
    "puppeteer-extra(?:-[\\w-]+)?", "playwright-extra(?:-[\\w-]+)?", "@extra\\/[\\w-]+", "[\\w@\\/.-]*stealth[\\w-]*", "undetected-[\\w-]+", "patchright(?:-[\\w-]+)?", "rebrowser-[\\w-]+", "camoufox(?:-[\\w-]+)?",
    "ghost-cursor(?:-[\\w-]+)?", "fingerprint-(?:generator|injector|suite)", "fingerprintjs-evasion", "header-generator", "browserforge",
    "2captcha(?:-[\\w-]+)?", "@2captcha\\/[\\w-]+", "(?:@[\\w-]+\\/)?anti-?captcha[\\w-]*", "capsolver(?:-[\\w-]+)?", "capmonster[\\w-]*", "nopecha(?:-[\\w-]+)?", "death-?by-?captcha", "[\\w-]*captcha-?solver[\\w-]*", "solve-?captcha[\\w-]*",
    "proxy-chain", "(?:https?-|socks-)?proxy-agent", "socks", "socks5-[\\w-]+", "hpagent", "global-agent",
    "got-scraping", "crawlee", "@crawlee\\/[\\w-]+", "apify", "@apify\\/[\\w-]+",
    "better-sqlite3", "sqlite3", "sql\\.js", "keytar", "chrome-cookies(?:-secure)?", "tough-cookie", "cookiejar", "set-cookie-parser", "cookie", "[\\w-]*dpapi[\\w-]*", "@primno\\/dpapi",
    "chrome-remote-interface", "chrome-launcher", "chromedriver", "geckodriver", "cypress", "@cypress\\/[\\w-]+", "testcafe", "taiko", "nightwatch", "protractor", "webdriver",
  ].join("|") + ")$",
  "i",
);
const COMPANION_PROFILE_FILE = /^(?:Cookies(?:-journal)?|Login Data(?:-journal| For Account(?:-journal)?)?|Web Data(?:-journal)?|Local State|Network Persistent State)$/;
const COMPANION_PROFILE_DIR = /^(?:Local Storage|Session Storage|IndexedDB)$/;
// [rule, pattern, what it forbids]: run on the comment-free text of every companion source file and on every companion package.json.
const COMPANION_PATTERNS = [
  ["S22 no cookie or storage access", /[\w$]*[cC]ookies\s*\(/, "a cookies( call (cookies(, addCookies(, getCookies(, clearCookies(): the companion never reads, exports, writes or clears a cookie"],
  ["S22 no cookie or storage access", /\bstorage[_-]?state\b/i, "storageState: the companion never reads or restores a stored session"],
  ["S22 no cookie or storage access", /\bdocument\s*(?:\.\s*cookie\b|\[\s*["'`]cookie["'`]\s*\])|\bcookieStore\b/, "document.cookie or cookieStore: the companion never touches a cookie"],
  ["S22 no cookie or storage access", /\b(?:localStorage|sessionStorage|indexedDB)\b/, "localStorage, sessionStorage or indexedDB: the companion never reads browser storage"],
  ["S22 no cookie or storage access", /\bLogin Data\b/, "Chrome's Login Data file: the companion never reads saved logins"],
  ["S22 no cookie or storage access", /["'`](?:[^"'`\n]*[\/\\])?(?:Cookies(?:-journal)?|Web Data|Local State|Network Persistent State|Local Storage|Session Storage|IndexedDB)["'`]/, "a path to one of Chrome's cookie, login or storage files (Cookies, Login Data, Web Data, Local State, Local Storage, Session Storage, IndexedDB)"],
  ["S22 no evasion, proxy or CAPTCHA tooling", /stealth/i, "the word stealth (a stealth plugin or option)"],
  ["S22 no evasion, proxy or CAPTCHA tooling", /\b(?:2captcha|anti-?captcha|capsolver|capmonster|nopecha|death-?by-?captcha)\b|\bsolve[-_ ]?captcha|captcha[-_ ]?solver|recaptcha[-_ ]?solver/i, "a CAPTCHA-solving service or package (the companion stops and reports a challenge; it never solves one)"],
  ["S22 no evasion, proxy or CAPTCHA tooling", /\b(?:puppeteer|playwright)-extra\b|@extra\//, "puppeteer-extra or playwright-extra"],
  ["S22 no evasion, proxy or CAPTCHA tooling", /fingerprint[-_ ]?(?:generator|injector|suite|spoof\w*|evasion|randomi[sz]\w*|override)|\bspoof/i, "fingerprint spoofing or evasion"],
  ["S22 no evasion, proxy or CAPTCHA tooling", /\bproxy-chain\b|\b(?:https?-|socks-)?proxy-agent\b|\bhpagent\b|\bglobal-agent\b/, "a proxy package"],
  ["S22 no evasion, proxy or CAPTCHA tooling", /--proxy-(?:server|pac-url|bypass-list)\b|\bproxy\s*:|\b(?:https?|all|no)_proxy\b/i, "a proxy setting (--proxy-server, a proxy option or an HTTP_PROXY variable)"],
  ["S22 no evasion, proxy or CAPTCHA tooling", /\baddInitScript\b|\bevaluateOnNewDocument\b|\bnavigator\s*\.\s*webdriver\b|\bAutomationControlled\b|--disable-blink-features\b|--enable-automation\b|\bignoreDefaultArgs\b/, "a way to hide the automation from the page (addInitScript, navigator.webdriver, --disable-blink-features, ignoreDefaultArgs)"],
  ["S22 no evasion, proxy or CAPTCHA tooling", /--user-agent\b|\bsetUserAgent\w*\s*\(|\bUserAgentOverride\b|\buserAgent\s*:|[{,]\s*userAgent\s*[,}]|\.\s*userAgent\s*=(?!=)/, "a user-agent override of the browser"],
  ["S22 no browser security bypass", /--disable-web-security\b|--disable-site-isolation-trials\b|--disable-features\s*=[^\s"'`]*(?:IsolateOrigins|site-per-process|OutOfBlinkCors|BlockInsecurePrivateNetworkRequests)/i, "--disable-web-security or another switch that turns off Chrome's site isolation"],
  ["S22 no browser security bypass", /--(?:no-sandbox|disable-(?:setuid-|gpu-|seccomp-filter-|namespace-)?sandbox)\b|\bchromiumSandbox\s*:\s*false\b/, "--no-sandbox or another switch that turns off the browser sandbox"],
  ["S22 no browser security bypass", /--load-extension\b|--disable-extensions-except\b/, "--load-extension (the companion loads no extension)"],
  ["S22 no browser security bypass", /--(?:ignore-certificate-errors(?:-spki-list)?|allow-insecure-localhost|allow-running-insecure-content|unsafely-treat-insecure-origin-as-secure|allow-file-access-from-files)\b|\b(?:bypassCSP|ignoreHTTPSErrors)\s*:\s*true\b/, "a flag or option that accepts bad certificates or switches off a content protection"],
  ["S22 no browser security bypass", /\bNODE_TLS_REJECT_UNAUTHORIZED\b|\brejectUnauthorized\s*:\s*false\b/, "turning off TLS certificate checks"],
  ["S22 no browser security bypass", /--remote-debugging-(?:port|address)\b|\bconnectOverCDP\b/, "a debugging port or a connection to the person's everyday Chrome (connectOverCDP): the companion launches its own dedicated profile"],
  ["S22 no browser security bypass", /\bplaywright(?:-core)?\s+install(?:-deps)?\b/, "playwright install (the companion drives the Chrome that is already installed; nothing is downloaded)"],
  ["S22 no eval", /(?<![\w$.])eval\s*\(|\b(?:window|globalThis|self)\s*\.\s*eval\s*\(|\(\s*0\s*,\s*eval\s*\)/, "eval("],
  ["S22 no eval", /(?<![\w$.])Function\s*\(/, "Function( or new Function("],
  ["S22 no eval", /\bnode:vm\b|\bfrom\s*["']vm["']|\brequire\s*\(\s*["']vm["']\s*\)/, "the vm module"],
  ["S22 no network call to a literal host", /\bXMLHttpRequest\b/, "XMLHttpRequest (Node has none; in a page it would reach the page's own host)"],
  ["S22 no page scripting or capture", /\bnewCDPSession\b|\bevaluateHandle\b|\bwaitForFunction\b|\bexposeFunction\b|\bexposeBinding\b/, "newCDPSession, evaluateHandle, waitForFunction, exposeFunction or exposeBinding: the companion never runs its own script in the page"],
  ["S22 no page scripting or capture", /\.\s*evaluate\s*\(|\$\$?eval\b/, ".evaluate(, $eval or $$eval: the companion reads the page through the browser port's locators only"],
  ["S22 no page scripting or capture", /\.\s*(?:route|screenshot|content)\s*\(|\[\s*["'`](?:evaluate|evaluateHandle|content|screenshot|route|\$eval|\$\$eval)["'`]\s*\]\s*\(/, ".route(, .screenshot( or .content(: the companion intercepts, photographs and copies no page"],
  ["S22 no shell", /\bshell\s*:\s*(?:true|["'`])/, "a shell option (shell: true or a shell name): a program is started directly, never through a shell"],
];
// Network calls. Family "fetch": allowed only in companion/src/api.mjs and under companion/test/. Family "raw": allowed only under companion/test/. Both are also checked for a literal target.
// kind "first": the first argument is the target; "http": the first argument or an options object (host, hostname, url, href); "connect": any argument.
const COMPANION_NET_OPENERS = [
  [/(?<![\w$])fetch\s*\(/g, "first", "fetch(", "fetch"],
  [/\bnavigator\s*\.\s*sendBeacon\s*\(/g, "first", "sendBeacon(", "raw"],
  [/\b(?:https?|http2)\s*\.\s*(?:request|get)\s*\(/g, "http", "http(s).request( or get(", "raw"],
  [/\b(?:net|tls)\s*\.\s*(?:connect|createConnection)\s*\(/g, "connect", "net.connect( or tls.connect(", "raw"],
  [/\b(?:WebSocket|EventSource)\s*\(/g, "first", "WebSocket( or EventSource(", "raw"],
]
const LITERAL_OPEN = /^["'`](?!\$\{|(?:https?|wss?):\/\/\$\{)/;
const HOST_KEY_LITERAL = /\b(?:host|hostname|href|url)\s*:\s*(?:["']|`(?!\$\{))/;
const LOOPBACK_LITERAL = /(?:^|:)\s*["'`](?:(?:https?|wss?):\/\/)?(?:localhost|127\.0\.0\.1|\[::1\])(?![\w.-])/i;
const LOOPBACK_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\])$/i;
// RFC 2606 names that never resolve to a real site: a placeholder in help text ("like https://dashboard.example.com") is not a host the program talks to. A network CALL with such a literal still fails.
const PLACEHOLDER_HOST = /^(?:[\w-]+\.)*(?:example\.(?:com|org|net)|example|test|invalid)$/i;
// A comment-free copy of the text with line breaks kept, plus every string literal found in CODE (not inside another string or template text) with the code that comes before it.
// Unlike stripCodeComments it knows strings and template literals, so a glob such as "src/**/*.mjs" or a URL does not start a comment and hide the code after it (an accident that would
// let a forbidden call through), and example code inside a string is never mistaken for an import. Returns { text, strings: [{ value, before, index }] }.
function analyzeSource(text) {
  const n = text.length;
  const out = [];
  const strings = [];
  const stack = [];
  let outLen = 0;
  let tail = "";
  let inTpl = false;
  let depth = 0;
  let i = 0;
  const emit = (str) => { out.push(str); outLen += str.length; };
  const code = (str) => { tail += str; if (tail.length > 800) tail = tail.slice(-400); };
  while (i < n) {
    const c = text[i];
    const d = text[i + 1];
    if (inTpl) {
      if (c === "\\") { emit(c + (d ?? "")); i += 2; continue; }
      if (c === "`") { inTpl = false; emit(c); code("``"); i++; continue; }
      if (c === "$" && d === "{") { stack.push(depth); depth = 0; inTpl = false; emit("${"); code("${"); i += 2; continue; }
      emit(c); i++; continue;
    }
    if (c === "\\") { emit(c + (d ?? "")); code(c + (d ?? "")); i += 2; continue; }
    if (c === "/" && d === "/") { while (i < n && text[i] !== "\n") i++; code(" "); continue; }
    if (c === "/" && d === "*") {
      const end = text.indexOf("*/", i + 2);
      const stop = end === -1 ? n : end + 2;
      emit(text.slice(i, stop).replace(/[^\n]/g, " "));
      code(" ");
      i = stop;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n && text[j] !== c && text[j] !== "\n") j += text[j] === "\\" ? 2 : 1;
      if (text[j] === c) strings.push({ value: text.slice(i + 1, j), before: tail, index: outLen });
      emit(text.slice(i, Math.min(j + 1, n)));
      code('""');
      i = j + 1;
      continue;
    }
    if (c === "`") { inTpl = true; emit(c); i++; continue; }
    if (c === "{") depth++;
    else if (c === "}") {
      if (depth === 0 && stack.length) { depth = stack.pop(); inTpl = true; emit(c); code("}"); i++; continue; }
      depth--;
    }
    emit(c);
    code(c);
    i++;
  }
  return { text: out.join(""), strings };
}
function topLevelArgs(argText) {
  const args = [];
  let depth = 0;
  let quote = null;
  let tpl = 0;
  let cur = "";
  for (let i = 0; i < argText.length; i++) {
    const c = argText[i];
    cur += c;
    if (quote) {
      if (c === "\\") { cur += argText[++i] ?? ""; continue; }
      if (quote === "`") {
        if (c === "$" && argText[i + 1] === "{") { cur += "{"; i++; tpl++; continue; }
        if (c === "}" && tpl > 0) { tpl--; continue; }
        if (c === "`" && tpl === 0) quote = null;
        continue;
      }
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth--;
    else if (c === "," && depth === 0) { args.push(cur.slice(0, -1).trim()); cur = ""; }
  }
  if (cur.trim()) args.push(cur.trim());
  return args;
}
const lineOf = (text, idx) => text.slice(0, idx).split("\n").length;
const packageOfSpecifier = (spec) => (spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0]);
{
  const companionFiles = files.filter((f) => inCompanion(rel(f)));
  const flag = (seen, rule, f, detail, text, idx) => {
    const key = `${rule}|${detail}`;
    if (seen.has(key)) return;
    seen.add(key);
    add(rule, f, text === undefined ? detail : `${detail} (line ${lineOf(text, idx)})`);
  };
  // file types, and a profile file or folder inside the repository
  for (const f of companionFiles) {
    const r = rel(f);
    const parts = r.split("/").slice(1);
    if (COMPANION_PROFILE_FILE.test(parts[parts.length - 1]) || parts.slice(0, -1).some((p) => COMPANION_PROFILE_DIR.test(p))) {
      add("S22 no cookie or storage access", f, "a Chrome profile file (cookies, logins or storage) is inside the repository: the dedicated profile folder lives on the person's disk outside the project (COMPANION_HOME)");
    }
    const base = basename(f);
    if (base === ".gitignore") continue;
    const ext = extname(base);
    const lower = ext.toLowerCase();
    if (COMPANION_BANNED_EXT.test(lower)) add("S22 no scripts or programs in companion/", f, `a ${lower} file: the companion folder holds JavaScript, JSON, Markdown, HTML, CSS and text, never a script or a program for the operating system`);
    else if (!COMPANION_ALLOWED_EXT.has(lower)) add("S22 file types in companion/", f, `${ext === "" ? "a file without an extension" : `a ${ext} file`} is not an allowed type (allowed: .mjs .js .cjs .ts .json .md .html .css .txt and .gitignore)`);
    else if (ext !== lower) add("S22 file types in companion/", f, `the extension ${ext} must be written in lower case (the rules read it as ${lower}, but it is refused so that no tool can treat it differently)`);
  }
  // packages named in a package.json under companion/ and in its lock file
  for (const f of companionFiles.filter((x) => /(^|\/)package\.json$/i.test(rel(x)))) {
    const raw = readFileSync(f, "utf8");
    const seen = new Set();
    let pkg = null;
    try {
      pkg = JSON.parse(raw);
    } catch {
      add("S22 companion package.json readable", f, "package.json is not valid JSON, so the companion's packages cannot be checked");
    }
    const names = [];
    for (const section of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) names.push(...Object.keys(pkg?.[section] ?? {}));
    for (const section of ["bundleDependencies", "bundledDependencies"]) if (Array.isArray(pkg?.[section])) names.push(...pkg[section]);
    for (const name of names) {
      if (COMPANION_BAD_PACKAGES.test(name)) flag(seen, "S22 no evasion, proxy, CAPTCHA or cookie package", f, `package.json lists "${name}": a CAPTCHA, proxy, stealth, fingerprint, cookie-store or scraping package is never allowed in the companion`);
      else if (AUTOMATION_PACKAGES.test(name) && name !== COMPANION_ONLY_AUTOMATION) flag(seen, "S22 only playwright-core drives the browser", f, `package.json lists "${name}": the companion may use ${COMPANION_ONLY_AUTOMATION} and no other browser-automation library (decision D8; another one needs the owner's yes and a change to rule S22)`);
    }
    const scripts = pkg && typeof pkg.scripts === "object" && pkg.scripts !== null ? pkg.scripts : {};
    for (const [name, cmd] of Object.entries(scripts)) {
      if (COMPANION_INSTALL_SCRIPTS.has(name.toLowerCase())) flag(seen, "S22 no install script", f, `package.json has a "${name}" script: nothing runs on the person's computer when the companion is installed (npm install runs preinstall, install, postinstall, prepare and prepublish)`);
      if (typeof cmd === "string" && COMPANION_DOWNLOAD_SCRIPT.test(cmd)) flag(seen, "S22 no download in a script", f, `the "${name}" script downloads or names a web address (curl, wget, iwr, Invoke-WebRequest or http(s)://): a script of the companion fetches nothing`);
    }
    for (const [rule, re, what] of COMPANION_PATTERNS) {
      const m = re.exec(raw);
      if (m && !/^S22 no (?:eval|network)/.test(rule)) flag(seen, rule, f, `package.json: ${what}`);
    }
  }
  for (const f of companionFiles.filter((x) => /(^|\/)package-lock\.json$/i.test(rel(x)))) {
    try {
      const lock = JSON.parse(readFileSync(f, "utf8"));
      const seen = new Set();
      for (const key of Object.keys(lock.packages ?? {})) {
        const name = key.split("node_modules/").pop();
        if (name && COMPANION_BAD_PACKAGES.test(name)) flag(seen, "S22 no evasion, proxy, CAPTCHA or cookie package", f, `the lock file installs "${name}" (directly or through another package): a CAPTCHA, proxy, stealth, fingerprint, cookie-store or scraping package is never allowed in the companion`);
      }
    } catch {
      /* an unreadable lock file is npm's problem; the package.json checks above are the rule */
    }
  }
  // source files (the extension is read in lower case: .MJS is code too, and is refused above)
  for (const f of companionFiles.filter((x) => COMPANION_SOURCE.test(x.toLowerCase()))) {
    const r = rel(f);
    const inTest = r.startsWith("companion/test/");
    const reviewedLinkedIn = COMPANION_LINKEDIN_REVIEWED.test(r);
    const analysis = analyzeSource(readFileSync(f, "utf8"));
    const text = analysis.text;
    const specs = importSpecifiers(analysis);
    const seen = new Set();
    for (const [rule, re, what] of COMPANION_PATTERNS) {
      const m = re.exec(text);
      if (m) flag(seen, rule, f, what, text, m.index);
    }
    // packages imported
    for (const t of specs) {
      if (/^(?:\.|\/|node:)/.test(t.value)) continue;
      const name = packageOfSpecifier(t.value);
      if (COMPANION_BAD_PACKAGES.test(name)) flag(seen, "S22 no evasion, proxy, CAPTCHA or cookie package", f, `imports "${name}": a CAPTCHA, proxy, stealth, fingerprint, cookie-store or scraping package is never allowed in the companion`, text, t.index);
      else if (AUTOMATION_PACKAGES.test(name) && name !== COMPANION_ONLY_AUTOMATION) flag(seen, "S22 only playwright-core drives the browser", f, `imports "${name}": the companion may use ${COMPANION_ONLY_AUTOMATION} and no other browser-automation library (decision D8)`, text, t.index);
    }
    // the modules the product's tests may import stay pure: no package, no playwright, no browser file
    if (COMPANION_PURE_MODULES.has(r)) {
      for (const t of specs) {
        if ((!/^(?:\.|node:)/.test(t.value)) || /playwright|browser/i.test(t.value)) flag(seen, "S22 pure companion modules", f, `imports "${t.value}": ${r.slice("companion/src/".length)} may import only node: modules and the companion's own plain files, never a package, playwright or a browser file (the product's tests import it, rule S21c)`, text, t.index);
      }
    }
    // child_process: only `import { execFile } from "node:child_process"`, and only in settings.mjs
    for (const t of analysis.strings) {
      if (!/^(?:node:)?child_process$/.test(t.value)) continue;
      if (r !== COMPANION_CHILD_PROCESS_FILE) {
        flag(seen, "S22 child_process only in settings.mjs", f, `the child_process module is named outside ${COMPANION_CHILD_PROCESS_FILE}: the companion starts no other program (only execFile, in settings.mjs)`, text, t.index);
        continue;
      }
      const named = /\bimport\s*(?:type\s+)?\{([^}]*)\}\s*from\s*$/.exec(t.before) ?? /\b(?:const|let|var)\s*\{([^}]*)\}\s*=\s*(?:await\s+)?require\s*\(\s*$/.exec(t.before);
      const names = named ? named[1].split(",").map((x) => x.trim().split(/\s+as\s+/)[0].trim()).filter(Boolean) : [];
      if (names.length === 0 || names.some((n) => n !== "execFile")) flag(seen, "S22 child_process only execFile", f, "child_process is imported as a whole or with more than execFile: use only `import { execFile } from \"node:child_process\"` (no exec, spawn, fork, execSync, spawnSync, execFileSync)", text, t.index);
    }
    // process.env: only the exact allow-list, by a plain name
    for (const m of text.matchAll(/\bprocess\s*(?:\.\s*env\b|\[\s*["'`]env["'`]\s*\])/g)) {
      const after = text.slice(m.index + m[0].length);
      const named = /^\s*(?:\?\s*)?(?:\.\s*([A-Za-z_$][\w$]*)|\[\s*(["'`])([^"'`$]*)\2\s*\])/.exec(after);
      const name = named ? (named[1] ?? named[3]) : null;
      if (name === null) flag(seen, "S22 process.env allow-list", f, `process.env is used as a whole object, destructured or read by a computed key: only the named variables ${[...COMPANION_ENV_ALLOWED].join(", ")} may be read, one by name`, text, m.index);
      else if (!COMPANION_ENV_ALLOWED.has(name)) flag(seen, "S22 process.env allow-list", f, `process.env.${name} is not on the allow-list (${[...COMPANION_ENV_ALLOWED].join(", ")}): the companion reads no secret from the environment`, text, m.index);
    }
    if (/\bimport\s*(?:type\s+)?\{[^}]*\benv\b[^}]*\}\s*from\s*["'](?:node:)?process["']|\brequire\s*\(\s*["'](?:node:)?process["']\s*\)\s*\.\s*env\b|\{[^}]*\benv\b[^}]*\}\s*=\s*(?:process|require\s*\(\s*["'](?:node:)?process["']\s*\))/.test(text)) {
      add("S22 process.env allow-list", f, "env is taken out of the process object by an import or a destructuring: read process.env.NAME directly, and only the allow-listed names");
    }
    // network: fetch only in api.mjs (and tests), no raw network module or call outside tests, and no call with a literal target anywhere
    const importsNet = specs.some((t) => /^(?:node:)?(?:https?|http2|net|tls|dgram)$/.test(t.value));
    if (importsNet && !inTest) {
      const t = specs.find((x) => /^(?:node:)?(?:https?|http2|net|tls|dgram)$/.test(x.value));
      flag(seen, "S22 no raw network access", f, `imports "${t.value}": outside companion/test/ the only network call is fetch( in ${COMPANION_FETCH_FILE}`, text, t.index);
    }
    const openers = importsNet ? [...COMPANION_NET_OPENERS, [/(?<![\w$])(?:connect|createConnection)\s*\(/g, "connect", "connect(", "raw"]] : COMPANION_NET_OPENERS;
    for (const [re, kind, label, family] of openers) {
      for (const m of text.matchAll(re)) {
        if (!inTest && family === "fetch" && r !== COMPANION_FETCH_FILE) flag(seen, "S22 fetch only in api.mjs", f, `${label} is used outside ${COMPANION_FETCH_FILE} and companion/test/: every call to the server goes through the one API client`, text, m.index);
        if (!inTest && family === "raw") flag(seen, "S22 no raw network access", f, `${label} is used outside companion/test/: the only network call is fetch( in ${COMPANION_FETCH_FILE}`, text, m.index);
        const args = topLevelArgs(callArgs(text, m.index + m[0].length - 1));
        const bad = [];
        if (kind === "connect") bad.push(...args.filter((a) => LITERAL_OPEN.test(a) || HOST_KEY_LITERAL.test(a)));
        else {
          if (LITERAL_OPEN.test(args[0] ?? "")) bad.push(args[0]);
          if (kind === "http") bad.push(...args.filter((a) => HOST_KEY_LITERAL.test(a)));
        }
        const offending = bad.filter((a) => !(inTest && LOOPBACK_LITERAL.test(a)));
        if (offending.length) flag(seen, "S22 no network call to a literal host", f, `a ${label} call has a literal target: the only host the companion talks to is the API address from its settings, read at run time (build the target from it: \${apiUrl}/... or new URL(path, apiUrl)); localhost literals are allowed only under companion/test/`, text, m.index);
      }
    }
    // the browser is launched in one file, and that file keeps Chrome's sandbox on
    if (!inTest && r !== COMPANION_BROWSER_FILE) {
      const m = /\blaunchPersistentContext\s*\(|\blaunchServer\s*\(|\.\s*launch\s*\(/.exec(text);
      if (m) flag(seen, "S22 browser launch only in browser-playwright.mjs", f, `the browser is started outside ${COMPANION_BROWSER_FILE}: that one file launches Chrome, with chromiumSandbox: true`, text, m.index);
    }
    if (r === COMPANION_BROWSER_FILE && !COMPANION_SANDBOX_TRUE.test(text)) {
      add("S22 chromiumSandbox true", f, "the launch options do not say `chromiumSandbox: true`: the library adds --no-sandbox by itself unless it is told to keep Chrome's sandbox on");
    }
    // a literal http(s)/ws(s) host anywhere in the program's own source. Not in companion/test/: a test holds URLs as DATA (inputs of the address and link checks); a network CALL with a literal target is still refused there, above.
    if (!inTest) for (const m of text.matchAll(/\b(?:https?|wss?|ftp):\/\/((?:\$\{[^}]*\}|[^\s"'`\\/?#<>(){},;$])*)/gi)) {
      const authority = m[1].replace(/^[^@]*@/, "").replace(/\$\{[^}]*\}/g, "\u0000");
      const host = authority.startsWith("[") ? authority.slice(0, authority.indexOf("]") + 1) : authority.split(":")[0];
      if (!/[A-Za-z0-9]/.test(host) || host === "\u0000") continue; // no host named (a scheme check such as startsWith("https://"), or "https://." in a sentence) or a host that comes from a variable
      if (PLACEHOLDER_HOST.test(host)) continue;
      if (LOOPBACK_HOST.test(host) && /\s/.test(text[m.index - 1] ?? "")) continue; // a sentence in a message, such as "an address like http://127.0.0.1:4010": not a target
      if (reviewedLinkedIn && SOCIAL_HOST.test(`"${host}"`)) continue;
      flag(seen, "S22 no literal host in companion code", f, `the host "${host}" is written as a literal: the companion names no host; the API address comes from its settings at run time (localhost literals are allowed only under companion/test/, LinkedIn hosts only in the reviewed S14 files)`, text, m.index);
    }
  }
}

// ---------- Rule S23 (CR-018 phase F1, WS-SEC): the Autopilot's SYSTEM approval stays ONE narrow path ----------
// Until CR-018 only a person approved a draft (rules S18 and tests/security/drafts-m5.test.ts keep that true for every route and screen). With Autopilot ON the system approves through exactly one path:
//   the tick (lib/server/autopilot-tick-service.ts) -> releaseDraftByAutopilot (lib/server/draft-autopilot.ts) -> approveLoaded (lib/server/draft-service.ts, the SAME step a person's click runs).
// S23 fails the scan when that path widens. It reads the code of every scanned tree (app, lib, components, scripts, supabase/functions, root files such as instrumentation.ts and any other folder), comments ignored, strings NOT ignored
// (a name inside a string is still the name). Not read: companion/ (its own rules, S22), tests/, *.test.* files, lib/ui/mocks/** (the mock backend of the screens) and scripts/safety-scan/ itself.
//   a) the identifier approveLoaded: only in the two draft files.
//   b) the identifier releaseDraftByAutopilot: only in its definition file and in the tick service (its single caller).
//   c) the identifiers autopilotContext and runAsAutopilot (the system actor): only in actor.ts (definition), draft-autopilot.ts and the tick service. The three ways to HAND the system actor or its audit mark to
//      a caller (CR-018 F2 to F4 review): actAsSystemFor (the tick service defines it; the companion result service runs a conversation read as the system through it), autopilotActingStore (actor.ts defines
//      it; the approver, the outreach service's system outcome and the reply service use it) and autopilotAuditStore (actor.ts defines it; the tick service and deps.ts use it): each only in its own list below
//      (a forged actor_kind in an audit row, or a system context in a new file, would make a person's action look like the system's or the other way round). The tick entry points runAutopilotTick and tickFromClaim: only in the
//      tick service, the runner, the companion claim service, instrumentation.ts and the tick route; those files name none of the identifiers of a), b) and c) (they are not in those lists).
//   d) a quoted "autopilot" given as the VALUE of a property named approved_via or approvedVia (`approved_via: "autopilot"`, `x.approved_via = 'autopilot'`, `"approved_via": cond ? "autopilot" : null`) or of the shared step's
//      field `via`: only in the files of S23_ALLOWED below. A comparison (`=== "autopilot"`), a type (`"person" | "autopilot"`), the contract's enum list and a comment are not a write and are not flagged.
//   e) lib/server/draft-autopilot.ts (the system approver) must exist whenever the project has any Autopilot code, and it prints nothing (no console, no process.stdout or stderr).
//   f) no draft route (app/api/drafts/** and app/api/companies/[id]/drafts/**) imports lib/server/autopilot-*, lib/server/draft-autopilot or lib/server/actor: the human routes never reach the system path. No route under
//      app/api/autopilot/** imports lib/server/draft-service or names approveLoaded or approveDraft.
//   g) app/api/autopilot/tick/route.ts compares the secret with a CALL of timingSafeEqual (in the route itself, or in checkTickSecret of lib/server/autopilot-runner.ts, which the route must call) and reads no body and no URL
//      (no .json( .formData( .text( .arrayBuffer( .blob( .body .url .nextUrl on the request, no searchParams, no new URL(): the secret comes from the Authorization header and no organization comes from the caller).
//   h) the places that may write the draft state APPROVED are NOT widened here: S18 above and tests/security/drafts-m5.test.ts (section C, MAY_APPROVE) stay exactly as they were.
// Honest scope: a text scan. A name built at run time ("approve" + "Loaded"), a value passed in a variable, or an alias made in an allowed file is not seen; the database guard (private.m5_check_drafts, migration
// 20261216040000) and the tests of the tick are the backstops. A message names the rule, the file and the reason in plain words, with a line number; it never prints a line of the file.
// Fixture tests and the pinned allow-list: tests/security/safety-scan-cr018.test.ts. The literal below is valid JSON on purpose: that test reads it and compares it word for word, so widening it needs an edit there.
// S23-ALLOW-LIST-BEGIN
const S23_ALLOWED = {
  "approveLoaded": ["lib/server/draft-service.ts", "lib/server/draft-autopilot.ts"],
  "releaseDraftByAutopilot": ["lib/server/draft-autopilot.ts", "lib/server/autopilot-tick-service.ts"],
  "autopilotContext": ["lib/server/actor.ts", "lib/server/draft-autopilot.ts", "lib/server/autopilot-tick-service.ts"],
  "runAsAutopilot": ["lib/server/actor.ts", "lib/server/draft-autopilot.ts", "lib/server/autopilot-tick-service.ts"],
  "actAsSystemFor": ["lib/server/autopilot-tick-service.ts", "lib/server/companion-result-service.ts"],
  "autopilotActingStore": ["lib/server/actor.ts", "lib/server/draft-autopilot.ts", "lib/server/outreach-service.ts", "lib/server/reply-service.ts"],
  "autopilotAuditStore": ["lib/server/actor.ts", "lib/server/autopilot-tick-service.ts", "lib/server/deps.ts"],
  "tickEntryPoints": ["lib/server/autopilot-tick-service.ts", "lib/server/autopilot-runner.ts", "lib/server/companion-claim-service.ts", "instrumentation.ts", "app/api/autopilot/tick/route.ts"],
  "approvedViaLiteral": ["lib/server/draft-autopilot.ts", "lib/server/draft-store.ts", "lib/server/store.ts", "lib/server/fake-store.ts", "lib/server/supabase-store.ts", "lib/server/draft-service.ts", "lib/domain/draft-facts.ts"],
  "approvedViaLiteralPrefixes": ["lib/contracts/"],
  "viaLiteral": ["lib/server/draft-autopilot.ts"],
  "viaLiteralPrefixes": ["lib/contracts/"]
};
// S23-ALLOW-LIST-END
const S23_APPROVER_FILE = "lib/server/draft-autopilot.ts";
const S23_TICK_ROUTE = "app/api/autopilot/tick/route.ts";
const S23_RUNNER_FILE = "lib/server/autopilot-runner.ts";
// [identifier, allowed files, rule, what it is]
const S23_IDENTIFIERS = [
  ["approveLoaded", S23_ALLOWED.approveLoaded, "S23 approval step only in the draft files", "the shared approval step: the system and a person approve through it and no other code may call it"],
  ["releaseDraftByAutopilot", S23_ALLOWED.releaseDraftByAutopilot, "S23 only the tick releases a draft", "the system approver: the tick is its single caller"],
  ["autopilotContext", S23_ALLOWED.autopilotContext, "S23 system actor only in the Autopilot files", "the system actor: only the approver and the tick may act as the system"],
  ["runAsAutopilot", S23_ALLOWED.runAsAutopilot, "S23 system actor only in the Autopilot files", "the system actor mark: only the approver and the tick may act as the system"],
  ["actAsSystemFor", S23_ALLOWED.actAsSystemFor, "S23 system actor only in the Autopilot files", "a function that hands the system actor and its audit-marked store to a caller: only the tick service (its definition) and the companion result service may use it"],
  ["autopilotActingStore", S23_ALLOWED.autopilotActingStore, "S23 system actor only in the Autopilot files", "the store that marks audit rows as the system's: only actor.ts (its definition), the approver, the outreach service's system outcome and the reply service may use it"],
  ["autopilotAuditStore", S23_ALLOWED.autopilotAuditStore, "S23 system actor only in the Autopilot files", "the store wrapper that adds actor_kind autopilot to audit rows: only actor.ts (its definition), the tick service and deps.ts may use it"],
  ["runAutopilotTick", S23_ALLOWED.tickEntryPoints, "S23 tick entry points only in the runner files", "a tick entry point: only the tick service, the runner, the companion claim service, instrumentation.ts and the tick route may start the tick"],
  ["tickFromClaim", S23_ALLOWED.tickEntryPoints, "S23 tick entry points only in the runner files", "a tick entry point: only the tick service, the runner, the companion claim service, instrumentation.ts and the tick route may start the tick"],
];
const S23_APPROVED_VIA_RULE = "S23 approved_via autopilot written only in the draft files";
const S23_SPECIFIER_FORBIDDEN_FOR_DRAFT_ROUTES = /^lib\/server\/(?:autopilot-[^/]+|draft-autopilot|actor)$/;
const s23Bare = (target) => target.replace(/\.(?:[cm]?[jt]sx?)$/, "").replace(/\/index$/, "");
const s23InScope = (r) => !inCompanion(r) && !r.startsWith("tests/") && !/\.test\.[cm]?[jt]sx?$/.test(r) && !r.startsWith("lib/ui/mocks/");
// The text of the value that follows a property name: the string literals written at its own level (not inside a call, array or object), each with the text before it and after it. A parenthesis that only groups
// (`x ? ("a") : b`) is looked through; a call such as z.enum([...]) is not. The value ends at a top-level comma or semicolon, a closing bracket, or a line end that no operator continues.
function s23ValueLiterals(text, start) {
  const out = [];
  const stack = [];
  let started = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (!started) {
      if (/\s/.test(c)) continue; // the value may start on the next line
      started = true;
    }
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < text.length && text[j] !== c) j += text[j] === "\\" ? 2 : 1;
      if (!stack.includes(true)) out.push({ value: text.slice(i + 1, j), before: text.slice(start, i).trimEnd(), after: text.slice(j + 1).trimStart(), index: i });
      i = j;
      continue;
    }
    if (c === "(") stack.push(/[\w$)\]]\s*$/.test(text.slice(start, i)));
    else if (c === "[" || c === "{") stack.push(true);
    else if (c === ")" || c === "]" || c === "}") {
      if (stack.length === 0) break;
      stack.pop();
    } else if ((c === "," || c === ";") && stack.length === 0) break;
    else if (c === "\n" && stack.length === 0) {
      const next = /^\s*(\S)/.exec(text.slice(i + 1));
      if (!next || !"?:|&+.".includes(next[1])) break;
    }
  }
  return out;
}
// Every place where a quoted "autopilot" is the value written to one of the named properties. Returns the index of the property name for each.
function s23AutopilotWrites(text, names, ranges) {
  const hits = [];
  const nameRe = new RegExp(`(?<![\\w$])(["'\`]?)(${names.join("|")})\\1(?![\\w$])\\s*(?:\\]\\s*)?(\\?\\s*)?(:|=(?![=>]))`, "g");
  for (const m of text.matchAll(nameRe)) {
    if (m[3]) continue; // `name?: Type`: an optional property in a type, not a value
    if (ranges.some(([a, b]) => m.index >= a && m.index < b && !(m[1] && m.index === a))) continue; // the name sits inside a string (a sentence), not in code; a quoted KEY starts its own string and still counts
    const before = text.slice(0, m.index).trimEnd();
    if (before.endsWith("?")) continue; // `cond ? name : other`: the name is a variable in a conditional
    if (m[4] === ":" && before.endsWith(".")) continue; // `x.name : other`: a property READ in a conditional, not a property being given a value
    for (const lit of s23ValueLiterals(text, m.index + m[0].length)) {
      if (lit.value !== "autopilot") continue;
      if (/^\|(?!\|)/.test(lit.after)) continue; // a union of literals: a type
      if (lit.before === "" || /(?:\?|\|\||&&|:)$/.test(lit.before)) {
        hits.push(m.index);
        break;
      }
    }
  }
  return hits;
}
{
  const seen = new Set();
  const flag = (rule, f, detail, text, idx) => {
    const key = `${rule}|${rel(f)}|${detail}`;
    if (seen.has(key)) return;
    seen.add(key);
    add(rule, f, text === undefined ? detail : `${detail} (line ${lineOf(text, idx)})`);
  };
  const s23 = allCodeFiles.filter((f) => s23InScope(rel(f))).map((f) => {
    const analysis = analyzeSource(readFileSync(f, "utf8"));
    return { f, r: rel(f), text: analysis.text, specs: importSpecifiers(analysis), ranges: analysis.strings.map((t) => [t.index, t.index + t.value.length + 2]) };
  });
  const identifierAt = (text, name) => new RegExp(`(?<![\\w$])${name}(?![\\w$])`).exec(text);

  // a), b), c): where each identifier may appear
  for (const { f, r, text } of s23) {
    for (const [name, allowed, rule, what] of S23_IDENTIFIERS) {
      const m = identifierAt(text, name);
      if (m && !allowed.includes(r)) flag(rule, f, `names ${name}, ${what}; it may appear only in ${allowed.join(", ")}`, text, m.index);
    }
  }

  // d) the literal "autopilot" written to approved_via (or to the shared step's via) outside the reviewed files
  for (const { f, r, text, ranges } of s23) {
    const viaOk = S23_ALLOWED.viaLiteral.includes(r) || S23_ALLOWED.viaLiteralPrefixes.some((p) => r.startsWith(p));
    const approvedViaOk = S23_ALLOWED.approvedViaLiteral.includes(r) || S23_ALLOWED.approvedViaLiteralPrefixes.some((p) => r.startsWith(p));
    if (!approvedViaOk) for (const idx of s23AutopilotWrites(text, ["approved_via", "approvedVia"], ranges)) flag(S23_APPROVED_VIA_RULE, f, `writes the value "autopilot" to approved_via: only the system approver and the files that map the column or the view may do that (${S23_ALLOWED.approvedViaLiteral.join(", ")}, ${S23_ALLOWED.approvedViaLiteralPrefixes.join(", ")})`, text, idx);
    if (!viaOk) for (const idx of s23AutopilotWrites(text, ["via"], ranges)) flag(S23_APPROVED_VIA_RULE, f, `gives the shared approval step the value "autopilot" as its via field: only ${S23_ALLOWED.viaLiteral.join(", ")} may`, text, idx);
  }

  // e) the system approver exists whenever there is Autopilot code, and prints nothing
  const approver = s23.find((x) => x.r === S23_APPROVER_FILE);
  const autopilotCodePresent = s23.some((x) => /^lib\/server\/(?:actor|autopilot-[^/]+)\.[cm]?[jt]sx?$/.test(x.r) || x.r.startsWith("app/api/autopilot/") || S23_IDENTIFIERS.some(([name]) => identifierAt(x.text, name)));
  if (!approver) {
    if (autopilotCodePresent) add("S23 system approver file", resolve(root, S23_APPROVER_FILE), `${S23_APPROVER_FILE} does not exist, but the project has Autopilot code: the system approves a draft in that one file and nowhere else`);
  } else {
    const m = /(?<![\w$.])console(?![\w$])|\bprocess\s*\.\s*std(?:out|err)\b/.exec(approver.text);
    if (m) flag("S23 system approver prints nothing", approver.f, "writes to the console or to stdout or stderr: the system approver prints nothing (it handles drafts; its only record is the audit row of ids and numbers)", approver.text, m.index);
  }

  // f) the human routes never reach the system path; the Autopilot routes never approve
  for (const { f, r, text, specs } of s23) {
    const isDraftRoute = r.startsWith("app/api/drafts/") || /^app\/api\/companies\/\[[^/]+\]\/drafts\//.test(r);
    const isAutopilotRoute = r.startsWith("app/api/autopilot/");
    if (isDraftRoute) {
      for (const t of specs) {
        const target = specifierTarget(f, t.value);
        if (target !== null && S23_SPECIFIER_FORBIDDEN_FOR_DRAFT_ROUTES.test(s23Bare(target))) flag("S23 draft routes never reach the system path", f, `a draft route imports ${s23Bare(target)}: the routes a person uses never reach the Autopilot's actor, tick or approver`, text, t.index);
      }
    }
    if (isAutopilotRoute) {
      for (const t of specs) {
        const target = specifierTarget(f, t.value);
        if (target !== null && s23Bare(target) === "lib/server/draft-service") flag("S23 Autopilot routes never approve", f, "an Autopilot route imports lib/server/draft-service: an Autopilot route never approves, edits or reads drafts through the draft service", text, t.index);
      }
      const m = /(?<![\w$])(?:approveDraft|approveLoaded)(?![\w$])/.exec(text);
      if (m) flag("S23 Autopilot routes never approve", f, `an Autopilot route names ${m[0]}: approving is a person's route, or the tick's gate, never an Autopilot route`, text, m.index);
    }
  }

  // g) the tick route: constant-time secret check, no body, no URL
  const tick = s23.find((x) => x.r === S23_TICK_ROUTE);
  if (tick) {
    // a CALL of timingSafeEqual, in code: the word in a comment or in a string is not a comparison
    let compares = /(?<![\w$])timingSafeEqual\s*\(/.test(withoutStrings(tick.text));
    if (!compares && /(?<![\w$])checkTickSecret\s*\(/.test(tick.text)) {
      const viaRunner = tick.specs.some((t) => {
        const target = specifierTarget(tick.f, t.value);
        return target !== null && s23Bare(target) === s23Bare(S23_RUNNER_FILE);
      });
      const runner = s23.find((x) => x.r === S23_RUNNER_FILE);
      compares = viaRunner && !!runner && /(?<![\w$])function\s+checkTickSecret\b/.test(runner.text) && /(?<![\w$])timingSafeEqual\s*\(/.test(withoutStrings(runner.text));
    }
    if (!compares) flag("S23 tick route checks the secret in constant time", tick.f, `the route does not compare the secret with timingSafeEqual, in the route or in checkTickSecret of ${S23_RUNNER_FILE} (which the route must call): a plain comparison leaks the secret by timing`);
    const receivers = new Set(["req", "request", "_req", "_request"]);
    for (const m of tick.text.matchAll(/([A-Za-z_$][\w$]*)\s*:\s*(?:Next)?Request\b/g)) receivers.add(m[1]);
    const readsRequest = new RegExp(`(?<![\\w$.])(?:${[...receivers].join("|")})\\s*(?:\\?\\.|\\.)\\s*(?:json|formData|text|arrayBuffer|blob|body|url|nextUrl|clone)(?![\\w$])`).exec(tick.text)
      ?? /(?<![\w$])(?:searchParams|nextUrl)(?![\w$])|(?<![\w$])new\s+URL\s*\(/.exec(tick.text);
    if (readsRequest) flag("S23 tick route reads no body or URL", tick.f, "the route reads the request body or URL (json, formData, text, searchParams, url): the secret comes from the Authorization header only, and no organization or option comes from the caller", tick.text, readsRequest.index);
  }
}

// ---------- Rules S24 to S28 (CR-018 phases F2 to F4, WS-SEC): the people search, the reply reading, the AI answers and the meetings ----------
// F2 lets the LinkedIn companion SEARCH for people, F3 lets it READ the conversation of a contact the product already wrote to and lets the server classify what it read, F4 lets the Autopilot WRITE an answer
// (a draft of sequence 3) and release it through the same gate as every other draft. Every one of these handles personal data (a name, a headline, a profile link, the text of a stranger's reply). These rules
// pin the invariants that make that safe, so that a later change cannot widen them without failing the scan. All are text scans; the database guards and the offline and live tests are the backstops.
//   S24  personal data never reaches an audit row, a log line or an error message. In server code (lib/server, lib/ai, lib/domain, app): the arguments of audit(, auditAutopilot(, auditLinkedin(,
//        recordFindAudit(, of console.log/info/warn/error/debug and of new Error( / new ApiError( / conflict( name no reply text, card field or collection of either (text, reply_text, headline,
//        profile_url, contact_name, candidates, cards, messages, incoming, ...). A COUNT is fine (`messages.length`, `cards: decision.cards`). In companion/src: the same for console, the log, the
//        `say` line, new Error( and the note of a step result (done, failed, needsPerson, rehearsed, stoppedBy: the payload argument of done( is the one place a result may hold the cards or messages).
//   S25  the two reading tasks of the companion cannot act. find-contacts.mjs runs on restrictPort(ctx.port, []) (no click, no typing), opens only the address it built with buildPeopleSearchUrl, reads
//        text only through readCards, imports only a fixed list of helpers. check-reply.mjs runs on restrictPort(ctx.port, CLICKABLE) with CLICKABLE exactly the Message button and the close button, calls
//        clickNamed on those two and nothing else, never types, never names a Send or a Connect button, and reads text only from the contact's own messages (theirMessage). In common.mjs restrictPort keeps its
//        limits: a click throws unless the element is on the list, typing always throws. tasks/index.mjs maps FIND_CONTACTS and CHECK_REPLY to their own runners.
//   S26  the system-only entry points of F2 to F4 are named only in the reviewed files (the pinned allow-list below, in the style of S23): the contact stop, the thread close, the system outcome, the reply
//        store writes, the reading and answering services and steps, the AI seams, and the column reply_to_id (an answer's link to its reply). No route or screen under app/ or components/ imports the reply machinery.
//   S27  the reply prompts and the answer writer: the system prompts are constants (no interpolation but ALL-CAPS constants, no link), the text of a reply enters a prompt only through escapeDataBlock( inside a
//        data block, the answer job and the two AI answer contracts are strict, and the answer is checked by validateAnswer( and holdsBookingLink( before insertDraft( saves it.
//   S28  the CR-018 migrations (file names with _cr018_) keep their tables closed (no policy, grants only to service_role) and their functions pinned (an empty search_path, revoked from public, anon and
//        authenticated, executable by service_role only). S7 to S11 above still apply to them as to every migration.
// Honest scope: text scans of code as written. A name built at run time, an alias made in an allowed file, or a value passed in a variable is not seen. A message names the rule, the file and the reason in plain
// words (with a line number where one applies); it never prints a line of the file. Fixture tests and the pinned allow-list: tests/security/safety-scan-cr018-f24.test.ts.

// S26-ALLOW-LIST-BEGIN
const S26_ALLOWED = {
  "recordOutcomeAsSystem": ["lib/server/outreach-service.ts", "lib/server/reply-service.ts", "lib/server/reply-answer-service.ts"],
  "suppressCompanyAsSystem": ["lib/server/reply-store.ts", "lib/server/fake-store.ts", "lib/server/reply-service.ts"],
  "markContactDoNotContact": ["lib/server/reply-store.ts", "lib/server/linkedin-store.ts", "lib/server/fake-store.ts", "lib/server/reply-service.ts"],
  "closeThread": ["lib/server/reply-store.ts", "lib/server/linkedin-store.ts", "lib/server/fake-store.ts", "lib/server/reply-answer-service.ts"],
  "insertReplies": ["lib/server/reply-store.ts", "lib/server/fake-store.ts", "lib/server/reply-service.ts"],
  "purgeExpiredReplies": ["lib/server/reply-store.ts", "lib/server/fake-store.ts", "lib/server/autopilot-reply-read-step.ts"],
  "processReplyRead": ["lib/server/reply-service.ts", "lib/server/companion-result-service.ts"],
  "classifyStoredReply": ["lib/server/reply-service.ts", "lib/server/autopilot-reply-read-step.ts"],
  "handleClassifiedReply": ["lib/server/reply-answer-service.ts", "lib/server/autopilot-answer-step.ts"],
  "askReplyClassifier": ["lib/server/reply-classify-seam.ts", "lib/server/reply-service.ts"],
  "askReplyAnswer": ["lib/server/reply-answer-seam.ts", "lib/server/reply-answer-service.ts"],
  "runPeopleStep": ["lib/server/autopilot-people-step.ts", "lib/server/autopilot-tick-service.ts"],
  "runReplyReadStep": ["lib/server/autopilot-reply-read-step.ts", "lib/server/autopilot-tick-service.ts"],
  "runAnswerStep": ["lib/server/autopilot-answer-step.ts", "lib/server/autopilot-tick-service.ts"],
  "reply_to_id": ["lib/contracts/", "lib/domain/draft-facts.ts", "lib/server/autopilot-core.ts", "lib/server/autopilot-gate.ts", "lib/server/draft-store.ts", "lib/server/linkedin-queue-service.ts", "lib/server/reply-answer-service.ts"]
};
// S26-ALLOW-LIST-END
{
  const seen = new Set();
  const flag = (rule, f, detail, text, idx) => {
    const key = `${rule}|${rel(f)}|${detail}`;
    if (seen.has(key)) return;
    seen.add(key);
    add(rule, f, text === undefined ? detail : `${detail} (line ${lineOf(text, idx)})`);
  };
  const inScope = (r) => s23InScope(r);
  const bare = (target) => target.replace(/\.(?:[cm]?[jt]sx?)$/, "").replace(/\/index$/, "");
  // the text of an argument list as CODE only: the words inside a quoted string are dropped, the code inside a ${...} of a template literal is kept
  const codeOf = (src) => {
    let out = "";
    for (let i = 0; i < src.length; i++) {
      const c = src[i];
      if (c === '"' || c === "'") {
        let j = i + 1;
        while (j < src.length && src[j] !== c && src[j] !== "\n") j += src[j] === "\\" ? 2 : 1;
        out += '""';
        i = j;
      } else if (c === "`") {
        let j = i + 1;
        out += '""';
        while (j < src.length && src[j] !== "`") {
          if (src[j] === "\\") { j += 2; continue; }
          if (src[j] === "$" && src[j + 1] === "{") {
            let depth = 1;
            let k = j + 2;
            while (k < src.length && depth > 0) {
              if (src[k] === "{") depth++;
              else if (src[k] === "}") depth--;
              k++;
            }
            out += ` (${codeOf(src.slice(j + 2, k - 1))}) `;
            j = k;
            continue;
          }
          j++;
        }
        i = j;
      } else out += c;
    }
    return out;
  };
  // the code of the value that follows a colon, up to the comma or the closing bracket that ends it
  const valueAfter = (code) => {
    let depth = 0;
    let out = "";
    for (const c of code) {
      if ("([{".includes(c)) depth++;
      else if (")]}".includes(c)) {
        if (depth === 0) break;
        depth--;
      } else if (c === "," && depth === 0) break;
      out += c;
    }
    return out.trim();
  };
  const S24_COUNT = /^(?:\d+|[\w$.]*\??\.\s*length|decision\.cards)$/;
  // Every use of a personal-data name in the code of an argument list that is not a count. Returns the names found, once each.
  const personalNames = (code, names) => {
    const found = new Set();
    for (const m of code.matchAll(new RegExp(`(?<![\\w$])(${names.join("|")})(?![\\w$])`, "g"))) {
      const after = code.slice(m.index + m[0].length);
      const before = code.slice(0, m.index);
      if (/^\s*\??\.\s*length(?![\w$])/.test(after)) continue; // a count: messages.length
      if (/(?<![\w$.])decision\s*\.\s*$/.test(before)) continue; // FindDecision.cards is a number (lib/server/people-service.ts)
      if (/^\s*:(?!:)/.test(after) && S24_COUNT.test(valueAfter(after.replace(/^\s*:/, "")))) continue; // a key that holds a count: { messages: messages.length }
      found.add(m[0]);
    }
    return [...found];
  };
  const callsOf = (text, re) => [...text.matchAll(re)].map((m) => ({ name: m[0].replace(/\s*\($/, "").trim(), at: m.index, open: m.index + m[0].length - 1 }));

  // ---- S24: personal data never reaches an audit row, a log line or an error ----
  const S24_RULE = "S24 no personal data in an audit row, a log line or an error";
  const S24_SERVER_NAMES = ["headline", "profile_url", "profileUrl", "contact_name", "contactName", "reply_text", "replyText", "text", "texts", "candidates", "cards", "messages", "replies", "incoming", "theirMessage"];
  // in the task steps a card is read as card.name and card.href; elsewhere in companion/src a name is an element name or an error name, which is no personal data
  const S24_TASK_ONLY_NAMES = ["name", "href"];
  const S24_SERVER_SINKS = [
    /(?<![\w$])(?:[\w$]+\s*\.\s*)*(?:audit|record[\w$]*Audit|audit[A-Z][\w$]*)\s*\(/g,
    /(?<![\w$.])console\s*\.\s*(?:log|info|warn|error|debug|trace)\s*\(/g,
    /(?<![\w$])new\s+(?:Api|Type|Range)?Error\s*\(/g,
    /(?<![\w$.])(?:conflict|badRequest|validationFailed|forbidden)\s*\(/g,
  ];
  const S24_COMPANION_SINKS = [
    /(?<![\w$.])console\s*\.\s*(?:log|info|warn|error|debug|trace)\s*\(/g,
    /(?<![\w$])new\s+(?:Api|Type|Range)?Error\s*\(/g,
    /(?<![\w$])(?:[\w$]+\s*\.\s*)*(?:log|logger)\s*\.\s*(?:task|matches|info)\s*\(/g,
    /(?<![\w$.])say\s*\(/g,
    /(?<![\w$.])(?:done|failed|needsPerson|rehearsed|stoppedBy)\s*\(/g,
  ];
  const s24Scope = (r) => inScope(r) && /^(?:lib\/server|lib\/ai|lib\/domain|app)\//.test(r);
  const s24CompanionScope = (r) => inCompanion(r) && /^companion\/src\//.test(r) && !/\.test\.[cm]?[jt]sx?$/.test(r);
  for (const f of allCodeFiles) {
    const r = rel(f);
    const server = s24Scope(r);
    if (!server && !s24CompanionScope(r)) continue;
    const text = analyzeSource(readFileSync(f, "utf8")).text;
    for (const re of server ? S24_SERVER_SINKS : S24_COMPANION_SINKS) {
      for (const call of callsOf(text, re)) {
        if (/(?<![\w$])function\s*\*?\s*$/.test(text.slice(Math.max(0, call.at - 24), call.at))) continue; // the declaration of a function named like a sink is not a call
        let args = callArgs(text, call.open);
        // the payload of a finished task is the one place a result may carry the cards or the messages: the fourth argument of done( is not a note
        if (!server && /^done$/.test(call.name)) args = topLevelArgs(args).slice(0, 3).join(", ");
        const names = personalNames(codeOf(args), server || !r.startsWith("companion/src/tasks/") ? S24_SERVER_NAMES : [...S24_SERVER_NAMES, ...S24_TASK_ONLY_NAMES]);
        if (names.length) flag(S24_RULE, f, `the arguments of ${call.name}( name ${names.join(", ")}: a reply text, a card field (name, headline, profile link) or a collection of them is personal data and never goes into an audit row, a log line or an error message (ids, codes and counts only)`, text, call.at);
      }
    }
  }

  // ---- S25: the two reading tasks of the companion cannot act ----
  const S25_FIND = "companion/src/tasks/find-contacts.mjs";
  const S25_REPLY = "companion/src/tasks/check-reply.mjs";
  const S25_COMMON = "companion/src/tasks/common.mjs";
  const S25_INDEX = "companion/src/tasks/index.mjs";
  const S25_FIND_COMMON = ["done", "failed", "failureCodeOf", "needsPerson", "rehearsed", "restrictPort", "stoppedBy"];
  // 2026-12-16: `inConversationOf` joins the list. It only READS (the browser's location and the count of the conversation card of the contact) and replaces the profile-page check at the point where the
// conversation is open: on the real LinkedIn the Message button opens a messaging page, not a pop-up on the profile. It cannot click or type, and the typing helpers of common.mjs stay off this list.
const S25_REPLY_COMMON = ["AMBIGUOUS_NOTE", "clickNamed", "done", "failed", "failureCodeOf", "guardOutcome", "inConversationOf", "needsPerson", "onProfilePage", "openProfile", "readProfileState", "restrictPort", "stoppedBy"];
  const S25_FIND_MODULES = ["../detect.mjs", "../linkedin-urls.mjs", "../protocol.mjs", "../selectors.mjs", "./common.mjs"];
  const S25_REPLY_MODULES = ["../detect.mjs", "../protocol.mjs", "../selectors.mjs", "./common.mjs"];
  const S25_CLICKABLE = ["messageButton", "closeConversationButton"];
  const sourceOf = (path) => {
    const file = files.find((x) => rel(x) === path);
    return file ? { f: file, text: analyzeSource(readFileSync(file, "utf8")).text } : null;
  };
  // the modules a file imports and the names it takes from ./common.mjs
  const s25Imports = (text) => {
    const modules = [...text.matchAll(/\bfrom\s*["']([^"']+)["']/g)].map((m) => m[1]);
    const dynamic = /(?<![\w$.])(?:import|require)\s*\(/.exec(text);
    const taken = [];
    let wildcard = false;
    for (const m of text.matchAll(/\bimport\s+((?:(?!\bimport\b)[^;])*?)\s+from\s*["']\.\/common\.mjs["']/g)) {
      const braces = /\{([^}]*)\}/.exec(m[1]);
      if (braces) taken.push(...braces[1].split(",").map((s) => s.trim().split(/\s+as\s+/)[0].trim()).filter(Boolean));
      if (/\*|^\s*[\w$]+\s*(?:,|$)/.test(m[1].replace(/\{[^}]*\}/, ""))) wildcard = true;
    }
    return { modules, dynamic, taken, wildcard };
  };
  const readsOf = (text) => callsOf(text, /\.\s*read\s*\(/g).map((c) => ({ at: c.at, args: topLevelArgs(callArgs(text, c.open)) }));
  const s25Common = (src, rule, who, allowedNames, allowedModules) => {
    const { f, text } = src;
    const imp = s25Imports(text);
    for (const spec of new Set(imp.modules)) if (!allowedModules.includes(spec)) flag(rule, f, `imports ${spec}: ${who} may import only ${allowedModules.join(", ")} (no other task, no browser library, no file or network module)`);
    if (imp.dynamic) flag(rule, f, `loads a module with import( or require(: ${who} has a fixed list of imports and nothing is loaded at run time`, text, imp.dynamic.index);
    if (imp.wildcard) flag(rule, f, `imports ./common.mjs as a whole (a default or * import): ${who} names the helpers it uses one by one`);
    for (const name of new Set(imp.taken)) if (!allowedNames.includes(name)) flag(rule, f, `imports ${name} from ./common.mjs: ${who} may use only ${allowedNames.join(", ")}`);
    const act = /\.\s*(?:click|dblclick|type|fill|press|check|uncheck|selectOption|setInputFiles|dispatchEvent|evaluate)\s*\(|\.\s*(?:keyboard|mouse)\s*\./.exec(text);
    if (act) flag(rule, f, `calls a browser action directly (click, type, fill, press, evaluate, keyboard or mouse): ${who} acts only through the helpers it may import`, text, act.index);
    const send = /(?<![\w$])(?:sendMessageButton|sendWithoutNoteButton|connectButton|pendingButton|typeNamed|guardBefore)(?![\w$])/.exec(text);
    if (send) flag(rule, f, `names ${send[0]}: ${who} never types, never sends and never connects (no Send button, no Connect button, no typing helper)`, text, send.index);
    return imp;
  };
  const find = sourceOf(S25_FIND);
  if (find) {
    const rule = "S25 people search never acts";
    const who = "the people search (find-contacts.mjs)";
    s25Common(find, rule, who, S25_FIND_COMMON, S25_FIND_MODULES);
    const { f, text } = find;
    const extra = /(?<![\w$])(?:clickNamed|openProfile|readProfileState|onProfilePage|PageGuardError|guardOutcome|messageButton|closeConversationButton)(?![\w$])/.exec(text);
    if (extra) flag(rule, f, `names ${extra[0]}: the people search opens one search page and reads its result cards; it never opens a profile, clicks or writes`, text, extra.index);
    if (!/restrictPort\s*\(\s*ctx\.port\s*,\s*\[\s*\]\s*\)/.test(text)) flag(rule, f, "does not run on restrictPort(ctx.port, []): the people search must use a port that can neither click nor type");
    for (const call of callsOf(text, /\.\s*open\s*\(/g)) {
      if (callArgs(text, call.open).trim() !== "target") flag(rule, f, "opens an address other than `target`: the only page the people search opens is the one search address it built with buildPeopleSearchUrl", text, call.at);
    }
    if (!/\b(?:const|let)\s+target\s*=\s*buildPeopleSearchUrl\s*\(/.test(text)) flag(rule, f, "does not build its address with buildPeopleSearchUrl: `target` must come from that function");
    for (const read of readsOf(text)) {
      if (!/countOnly\s*:\s*true/.test(read.args[1] ?? "")) flag(rule, f, "reads text with port.read( : the people search counts with { countOnly: true } and reads the cards only through readCards", text, read.at);
    }
  }
  const reply = sourceOf(S25_REPLY);
  if (reply) {
    const rule = "S25 reply reading never types or sends";
    const who = "the reply reading (check-reply.mjs)";
    s25Common(reply, rule, who, S25_REPLY_COMMON, S25_REPLY_MODULES);
    const { f, text } = reply;
    if (!/\bconst\s+CLICKABLE\s*=\s*\[\s*"messageButton"\s*,\s*"closeConversationButton"\s*\]\s*;/.test(text)) flag(rule, f, `CLICKABLE is not exactly [${S25_CLICKABLE.map((n) => `"${n}"`).join(", ")}]: the reply reading may click the Message button and the close button and nothing else`);
    if (!/restrictPort\s*\(\s*ctx\.port\s*,\s*CLICKABLE\s*\)/.test(text)) flag(rule, f, "does not run on restrictPort(ctx.port, CLICKABLE): the reply reading must use a port that can click only the two named buttons and can never type");
    for (const call of callsOf(text, /(?<![\w$])clickNamed\s*\(/g)) {
      const target = /^\s*"([^"]*)"\s*$/.exec(topLevelArgs(callArgs(text, call.open))[1] ?? "");
      if (!target || !S25_CLICKABLE.includes(target[1])) flag(rule, f, `calls clickNamed on something other than ${S25_CLICKABLE.join(" or ")}: the reply reading clicks those two buttons only`, text, call.at);
    }
    const open = /\.\s*open\s*\(/.exec(text);
    if (open) flag(rule, f, "opens an address itself: the reply reading reaches the contact's profile through openProfile only", text, open.index);
    const cards = /(?<![\w$])readCards(?![\w$])/.exec(text);
    if (cards) flag(rule, f, "reads result cards: only the people search reads cards; the reply reading reads the contact's own messages", text, cards.index);
    for (const read of readsOf(text)) {
      if (/countOnly\s*:\s*true/.test(read.args[1] ?? "")) continue;
      if (!/^\[\s*"theirMessage"\s*\]$/.test(read.args[0] ?? "")) flag(rule, f, 'reads text from something other than ["theirMessage"]: the reply reading takes the text of the contact\'s own messages only (never the message box, which may hold a half-written message, and never the person\'s own messages)', text, read.at);
    }
  }
  const common = sourceOf(S25_COMMON);
  if ((find || reply) && !common) add("S25 restricted port keeps its limits", resolve(root, S25_COMMON), `${S25_COMMON} does not exist, but a reading task runs on its restrictPort`);
  if (common) {
    const rule = "S25 restricted port keeps its limits";
    const { f, text } = common;
    const start = text.search(/export\s+function\s+restrictPort\b/);
    if (start === -1) {
      if (find || reply) flag(rule, f, "has no restrictPort function: the reading tasks run on it, and it is what makes 'never types' true by construction");
    } else {
      const end = text.indexOf("\n}", start);
      const body = text.slice(start, end === -1 ? undefined : end + 2);
      if (!/(?<![\w$])type\s*:\s*(?:async\s*)?\(\s*[^)]*\)\s*=>\s*\{\s*throw\b/.test(body)) flag(rule, f, "restrictPort no longer makes type always throw: a restricted port can never type");
      if (/\.\s*type\s*\(|\.\s*fill\s*\(|\.\s*press\s*\(|\.\s*evaluate\s*\(/.test(body)) flag(rule, f, "restrictPort calls type, fill, press or evaluate on the port it wraps: a restricted port can never type");
      if (!/(?<![\w$])click\s*:\s*(?:async\s*)?\(\s*name\s*\)\s*=>\s*\{\s*if\s*\(\s*!\s*clicks\s*\.\s*includes\s*\(\s*name\s*\)\s*\)\s*throw\b/.test(body)) flag(rule, f, "restrictPort no longer refuses a click on an element that is not on its list: it must throw unless clicks.includes(name)");
    }
  }
  const index = sourceOf(S25_INDEX);
  if (index) {
    const rule = "S25 reading kinds run their own runners";
    const { f, text } = index;
    if (/FIND_CONTACTS/.test(text) && !/(?<![\w$])FIND_CONTACTS\s*:\s*runFindContacts\b/.test(text)) flag(rule, f, "FIND_CONTACTS is not run by runFindContacts: the people search kind must run the restricted people-search task");
    if (/CHECK_REPLY/.test(text) && !/(?<![\w$])CHECK_REPLY\s*:\s*runCheckReply\b/.test(text)) flag(rule, f, "CHECK_REPLY is not run by runCheckReply: the reply reading kind must run the restricted reading task");
    if ((/runFindContacts/.test(text) && !find) || (/runCheckReply/.test(text) && !reply)) flag(rule, f, "names a reading task whose file does not exist (find-contacts.mjs or check-reply.mjs)");
  }

  // ---- S26: the system-only entry points of F2 to F4 are named only in the reviewed files ----
  const S26_RULE = "S26 system-only entry points only in the reviewed files";
  const S26_REPLY_MACHINERY = /^lib\/server\/(?:reply-service|reply-answer-service|reply-answer-seam|reply-classify-seam|people-service|autopilot-people-step|autopilot-reply-read-step|autopilot-answer-step)$/;
  const mayName = (allowed, r) => allowed.some((a) => (a.endsWith("/") ? r.startsWith(a) : r === a));
  for (const f of allCodeFiles) {
    const r = rel(f);
    if (!inScope(r)) continue;
    const analysis = analyzeSource(readFileSync(f, "utf8"));
    for (const [name, allowed] of Object.entries(S26_ALLOWED)) {
      const m = new RegExp(`(?<![\\w$])${name}(?![\\w$])`).exec(analysis.text);
      if (m && !mayName(allowed, r)) flag(S26_RULE, f, `names ${name}, a system-only entry point of the people search, the reply reading or the answers (it stops a contact, closes a thread, records a result or stores a reply text); it may appear only in ${allowed.join(", ")}`, analysis.text, m.index);
    }
    if (r.startsWith("app/") || r.startsWith("components/")) {
      for (const t of importSpecifiers(analysis)) {
        const target = specifierTarget(f, t.value);
        if (target !== null && S26_REPLY_MACHINERY.test(bare(target))) flag("S26 human routes never reach the reply machinery", f, `imports ${bare(target)}: no route or screen reaches the code that reads, classifies or answers replies or that searches for people; a person's own screens use lib/server/replies-service`, analysis.text, t.index);
      }
    }
  }

  // ---- S27: the reply prompts and the answer writer ----
  const S27_PROMPTS = ["lib/ai/prompts-reply-answer.ts", "lib/ai/prompts-reply-classify.ts"];
  // an expression of a system prompt is made of ALL-CAPS constants, the methods called on them and the parameters of its own arrow functions (a list of constants filtered and joined): no variable of the caller
  const constantsOnly = (expr) => {
    const code = codeOf(expr);
    const params = new Set();
    for (const m of code.matchAll(/\(\s*([\w$\s,]*?)\s*\)\s*=>|(?<![\w$.])([\w$]+)\s*=>/g)) for (const p of (m[1] ?? m[2]).split(",")) if (p.trim()) params.add(p.trim());
    return [...code.matchAll(/(?<![\w$.])[A-Za-z_$][\w$]*/g)].every((m) => /^[A-Z][A-Z0-9_]*$/.test(m[0]) || params.has(m[0]));
  };
  const S27_UNTRUSTED = ["text", "reply_text", "replyText", "theirMessage", "message", "messages", "contact_name", "contactName", "headline", "profile_url", "profileUrl"];
  // the template literals of a text (each with the position of its opening backtick and its text), and the ${...} expressions inside one
  const templatesOf = (text) => {
    const out = [];
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (c === '"' || c === "'") {
        let j = i + 1;
        while (j < text.length && text[j] !== c && text[j] !== "\n") j += text[j] === "\\" ? 2 : 1;
        i = j;
      } else if (c === "`") {
        let j = i + 1;
        const exprs = [];
        while (j < text.length && text[j] !== "`") {
          if (text[j] === "\\") { j += 2; continue; }
          if (text[j] === "$" && text[j + 1] === "{") {
            let depth = 1;
            let k = j + 2;
            while (k < text.length && depth > 0) {
              if (text[k] === "{") depth++;
              else if (text[k] === "}") depth--;
              k++;
            }
            exprs.push(text.slice(j + 2, k - 1));
            j = k;
            continue;
          }
          j++;
        }
        out.push({ at: i, body: text.slice(i + 1, j), exprs });
        i = j;
      }
    }
    return out;
  };
  for (const path of S27_PROMPTS) {
    const src = sourceOf(path);
    if (!src) continue;
    const { f, text } = src;
    const rule = "S27 reply prompts keep reply text in a data block";
    // a) the system prompt constants interpolate only ALL-CAPS constants and name no link
    const systems = [...text.matchAll(/export\s+const\s+([A-Z][A-Z0-9_]*SYSTEM_PROMPT)\s*=\s*`/g)];
    if (systems.length === 0) flag("S27 reply system prompts are constants", f, "defines no SYSTEM_PROMPT constant written as a template literal: the rule cannot check that the system prompt holds no reply text");
    for (const m of systems) {
      const tpl = templatesOf(text.slice(m.index + m[0].length - 1))[0];
      if (!tpl) continue;
      for (const expr of tpl.exprs) if (!constantsOnly(expr)) flag("S27 reply system prompts are constants", f, `${m[1]} interpolates something that is not made of ALL-CAPS constants: a system prompt holds fixed words only, so no reply text, name or link can ride into it`, text, m.index);
      if (/https?:\/\/|www\./i.test(tpl.body)) flag("S27 reply system prompts are constants", f, `${m[1]} names a web address: the only link the writer is given is the saved booking link, in the user message`, text, m.index);
    }
    // b) in every other template literal and every block( call, the words of the untrusted names are wrapped in escapeDataBlock( or safe(
    const namesRe = new RegExp(`(?<![\\w$])(?:${S27_UNTRUSTED.join("|")})(?![\\w$])`);
    const guarded = (expr) => /(?<![\w$])(?:escapeDataBlock|safe)\s*\(/.test(expr);
    const systemSpots = new Set(systems.map((m) => m.index + m[0].length - 1));
    for (const tpl of templatesOf(text)) {
      if (systemSpots.has(tpl.at)) continue;
      for (const expr of tpl.exprs) {
        const bareExpr = codeOf(expr).replace(/\.\s*length\b/g, "");
        if (namesRe.test(bareExpr) && !guarded(expr)) flag(rule, f, "puts a reply text, a name or a headline into a template literal without escapeDataBlock( or safe(: the text of a stranger enters a prompt only inside a data block, escaped", text, tpl.at);
      }
    }
    for (const call of callsOf(text, /(?<![\w$.])block\s*\(/g)) {
      const args = callArgs(text, call.open);
      if (namesRe.test(codeOf(args)) && !guarded(args)) flag(rule, f, "passes a reply text, a name or a headline to block( without escapeDataBlock( or safe(: the text of a stranger enters a prompt only inside a data block, escaped", text, call.at);
    }
    if (/(?<![\w$])[\w$.]*(?:reply_text|replyText)\s*\+|\+\s*[\w$.]*(?:reply_text|replyText)(?![\w$])/.test(text)) flag(rule, f, "joins a reply text to other text with +: build the prompt with a data block so the text stays marked as data");
  }
  const answerPrompt = sourceOf("lib/ai/prompts-reply-answer.ts");
  if (answerPrompt) {
    const { f, text } = answerPrompt;
    const rule = "S27 AI answer contracts are strict";
    const job = /export\s+const\s+ReplyAnswerJob\s*=[\s\S]*?(?=export\s+type\s+ReplyAnswerJob)/.exec(text);
    if (!job || !/\.strict\s*\(\s*\)/.test(job[0])) flag(rule, f, "the answer job (ReplyAnswerJob) is not .strict(): a key the contract does not name (a name, a headline, a profile link) could ride along into a prompt");
    if (!/export\s+function\s+buildReplyAnswerUserMessage\s*\([^)]*\)[^{]*\{\s*const\s+job\s*=\s*checkedReplyAnswerJob\s*\(/.test(text)) flag(rule, f, "buildReplyAnswerUserMessage does not start with checkedReplyAnswerJob(: the job (and the https-only booking link in it) is checked before any text is built");
    if (!/https:\\\/\\\//.test(text)) flag(rule, f, "the plain https check of the booking link is gone from checkedReplyAnswerJob: the link handed to the writer must be a plain https address");
  }
  const contract = sourceOf("lib/contracts/replies.ts");
  if (contract) {
    const { f, text } = contract;
    for (const name of ["AiReplyClassification", "AiReplyDraft"]) {
      const m = new RegExp(`export\\s+const\\s+${name}\\s*=[\\s\\S]*?(?=\\nexport\\s)`).exec(text);
      if (m && !/\.strict\s*\(\s*\)/.test(m[0])) flag("S27 AI answer contracts are strict", f, `${name} is not .strict(): the model's answer may hold exactly the keys of the contract and no other`);
    }
  }
  const answerService = sourceOf("lib/server/reply-answer-service.ts");
  if (answerService) {
    const { f, text } = answerService;
    const rule = "S27 answer is checked before it is saved";
    const insert = text.search(/\.\s*insertDraft\s*\(/);
    const check = text.search(/(?<![\w$.])validateAnswer\s*\(/);
    if (insert !== -1 && (check === -1 || check > insert)) flag(rule, f, "saves a draft with insertDraft( without calling validateAnswer( first: an automatic answer is saved only after the answer rules A1 to A10 ran on its text");
    if (insert !== -1 && !/(?<![\w$.])holdsBookingLink\s*\(/.test(text)) flag(rule, f, "saves a draft without calling holdsBookingLink(: an automatic answer must hold the saved booking link exactly");
  }

  // ---- S28: the CR-018 migrations keep their tables closed and their functions pinned ----
  const cr018 = migrationFiles.filter((f) => /_cr018_/.test(basename(f)));
  if (cr018.length) {
    const tables = new Set();
    for (const f of cr018) for (const m of stripSqlComments(readFileSync(f, "utf8")).matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?((?:"?public"?\.)?"?[\w]+"?)(?=\s*\()/gi)) tables.add(bareName(m[1]));
    for (const f of migrationFiles) {
      const sql = stripSqlComments(readFileSync(f, "utf8"));
      for (const m of sql.matchAll(/create\s+policy\s+(?:"[^"]+"|\S+)\s+on\s+((?:"?public"?\.)?"?[\w]+"?)/gi)) {
        if (tables.has(bareName(m[1]))) flag("S28 CR-018 tables have no policy", f, `a policy is created on ${bareName(m[1])}: the tables of CR-018 are read and written by the server with the service role only, so they have row security and no policy`);
      }
      for (const chunk of sql.split(";")) {
        const stmt = chunk.replace(/\s+/g, " ").trim();
        const g = /^grant\s+(.+?)\s+on\s+(?:table\s+)?((?:"?public"?\.)?"?[\w]+"?)\s+to\s+(.+)$/i.exec(stmt);
        if (!g || /^(?:function|schema|type|language|sequence)\b/i.test(g[2]) || !tables.has(bareName(g[2]))) continue;
        const roles = g[3].split(",").map((s) => s.trim().toLowerCase());
        if (roles.some((x) => x !== "service_role")) flag("S28 CR-018 tables are granted to the service role only", f, `${bareName(g[2])} is granted to ${roles.filter((x) => x !== "service_role").join(", ")}: the tables of CR-018 are granted to service_role and no other role`);
      }
    }
    for (const f of cr018) {
      const sql = stripSqlComments(readFileSync(f, "utf8"));
      for (const m of sql.matchAll(/create\s+(?:or\s+replace\s+)?function\s+("?[\w.]+"?)/gi)) {
        const name = unquote(m[1]);
        const rest = sql.slice(m.index);
        const dollar = /\$([A-Za-z_]\w*)?\$/.exec(rest);
        let header = rest.slice(0, rest.indexOf(";") === -1 ? undefined : rest.indexOf(";"));
        let tail = "";
        if (dollar) {
          header = rest.slice(0, dollar.index);
          const bodyEnd = rest.indexOf(dollar[0], dollar.index + dollar[0].length);
          const after = bodyEnd === -1 ? "" : rest.slice(bodyEnd + dollar[0].length);
          tail = after.slice(0, after.indexOf(";") === -1 ? undefined : after.indexOf(";"));
        }
        if (!/\bset\s+search_path\s*=\s*''/i.test(`${header} ${tail}`)) flag("S28 CR-018 functions pin an empty search_path", f, `function ${name} does not say set search_path = '': every function of CR-018, invoker or definer, resolves names with an empty search path`);
        const escaped = name.replace(/\./g, "\\.");
        const revoke = new RegExp(`revoke\\s+(?:all|execute)\\s+on\\s+function\\s+"?${escaped}"?\\s*\\([^)]*\\)\\s+from\\s+([^;]*)`, "i").exec(sql);
        const from = revoke ? revoke[1].toLowerCase() : "";
        if (!revoke || !/\bpublic\b/.test(from) || !/\banon\b/.test(from) || !/\bauthenticated\b/.test(from)) flag("S28 CR-018 functions are closed to signed-in roles", f, `function ${name} is not revoked from public, anon and authenticated in the same file: nobody but the server may run it`);
        for (const g of sql.matchAll(new RegExp(`grant\\s+execute\\s+on\\s+function\\s+"?${escaped}"?\\s*\\([^)]*\\)\\s+to\\s+([^;]*)`, "gi"))) {
          const roles = g[1].split(",").map((s) => s.trim().toLowerCase());
          if (roles.some((x) => x !== "service_role")) flag("S28 CR-018 functions are closed to signed-in roles", f, `function ${name} may be run by ${roles.filter((x) => x !== "service_role").join(", ")}: only service_role may execute it`);
        }
      }
    }
  }
}

// ---------- Rules S29 to S32 (Milestone 6, WS-SEC): the read-only guard, the append-only audit log, personal data in M6 code, and what the privacy code may delete ----------
// M6 adds caps, an audit read, cancellation (read-only for 30 days, then deletion), the erase of one contact and a retention job. These rules pin the invariants that make that safe so a later change cannot
// widen them without failing the scan. All are text scans of code as written (a name built at run time or an alias is not seen); the database guards and the live tests (tests/acceptance/M6-*.test.ts,
// tests/security/rls-m6-live.test.ts) are the backstops. A message names the rule, the file and the reason in plain words; it never prints a line of the file. Fixture tests: tests/security/safety-scan-m6.test.ts.
//   S29  the read-only guard. Applies once lib/contracts/governance.ts exists (the M6 contract; a project without it has no cancelled state).
//        a) the entry points every write goes through (lib/server/auth.ts for a person, lib/server/companion-auth.ts for a device) must reach the error ORG_READ_ONLY: the word is in the file, or in a lib/server
//           file the entry point imports. One shared place, never a check copied into each route.
//        b) every non-GET handler of app/api/**/route.ts is written `export const POST = handle(` (the one error and status wrapper) and calls requireRole(, requireUser( or requireDevice( (the guarded entry
//           points), except the routes of S29_EXEMPT, which have no organization to be read-only (a scheduler secret, the creation of the first organization) or are guarded in their own service (the pairing
//           code). A new write route that skips the entry points fails here; adding to the exemption list needs a coordinator review and an edit of the fixture test.
//        c) the opt-out entry point requireRoleReadOnlyOk (a request that is let through for a cancelled organization) is named only in auth.ts, the two cancellation routes and the drafts export route.
//   S30  the audit log is append-only. No code, script or migration updates, upserts, deletes or truncates audit_events, grants UPDATE, DELETE or TRUNCATE on it, or drops or disables its guard trigger.
//        Tests are not read (the harness itself refuses; a test may try an UPDATE to prove the database says no). The cascade that clears audit_events.org_id when an organization is deleted is the database's own
//        action and is not a statement in code.
//   S31  personal data never reaches an audit row, a log line or an error in the M6 files (usage-, audit-, org-cancel-, privacy-, retention- services and stores, lib/domain/caps.ts, the routes of usage, audit,
//        org/cancel and privacy): the arguments of audit(, record...Audit(, console.*, new Error( / new ApiError( and conflict( / badRequest( / forbidden( name no name, email, headline, link, subject, body or text.
//        S24 keeps its own list for the reply and companion files; this one is wider on purpose for the new code (ids, fixed words and counts only).
//   S32  what the privacy code may delete. a) The erase and retention services and their routes (lib/server/privacy-service.ts, lib/server/retention-service.ts, app/api/privacy/**) reach the database only
//        through a store port: no Supabase import, no .from( .rpc( .delete( call, no "DELETE" method string, no `delete from`. b) Code of the privacy, retention and cancellation files and the M6 migrations
//        (supabase/migrations/20261218*) never delete from suppression_entries or client_entries (the suppression list and the client list outlive every cleanup; an organization is removed as a whole row and the
//        database cascade does the rest). A statement that really must carries the comment `-- m6-org-deletion-reviewed` in the same statement and is reviewed by the coordinator.
const S29_EXEMPT = new Set(["app/api/autopilot/tick/route.ts", "app/api/privacy/retention/route.ts", "app/api/org/route.ts", "app/api/companion/pair/route.ts"]);
// The ONLY files that may name requireRoleReadOnlyOk (the entry point that does not refuse a cancelled organization): the cancellation routes (they must answer for a cancelled organization) and the export of drafts (exports still work).
const S29_READ_ONLY_OK = new Set(["lib/server/auth.ts", "app/api/org/cancel/route.ts", "app/api/org/cancel/undo/route.ts", "app/api/drafts/export/route.ts"]);
const S29_GUARD_ENTRY_FILES = ["lib/server/auth.ts", "lib/server/companion-auth.ts"];
const S31_FILES = /^(?:lib\/server\/(?:usage|audit|org-cancel|privacy|retention)-[^/]*\.ts|lib\/domain\/caps\.ts|app\/api\/(?:usage|audit|privacy)\/.*route\.ts|app\/api\/org\/cancel\/.*route\.ts)$/;
const S31_NAMES = ["contact_name", "contactName", "displayName", "display_name", "fullName", "full_name", "email", "emails", "headline", "profile_url", "profileUrl", "subject", "body", "text", "reply_text", "replyText", "snippet", "phone", "markdown"];
// Words that are also ordinary variable names (a step name, a url helper): flagged only as a property read (`c.name`) or an object key (`{ name: ... }`).
const S31_PROPERTY_NAMES = ["name", "names", "url", "link", "content"];
const S32_SERVICE_FILES = /^(?:lib\/server\/privacy-service\.ts|lib\/server\/retention-service\.ts|app\/api\/privacy\/.*route\.ts)$/;
const S32_DELETE_WATCH_FILES = /^(?:lib\/server\/(?:privacy|retention|org-cancel)-[^/]*\.ts|app\/api\/privacy\/.*route\.ts|supabase\/migrations\/20261218[^/]*\.sql)$/;
{
  const seen = new Set();
  const flag = (rule, f, detail, text, idx) => {
    const key = `${rule}|${rel(f)}|${detail}`;
    if (seen.has(key)) return;
    seen.add(key);
    add(rule, f, text === undefined ? detail : `${detail} (line ${lineOf(text, idx)})`);
  };
  const isTestPath = (r) => r.startsWith("tests/") || /\.test\.[cm]?[jt]sx?$/.test(r);
  const productCode = allCodeFiles.filter((f) => !isTestPath(rel(f)) && !inCompanion(rel(f))).map((f) => {
    const analysis = analyzeSource(readFileSync(f, "utf8"));
    return { f, r: rel(f), text: analysis.text, specs: importSpecifiers(analysis) };
  });
  const bareOf = (t) => t.replace(/\.(?:[cm]?[jt]sx?)$/, "").replace(/\/index$/, "");

  // ---- S29: the read-only guard ----
  if (files.some((f) => rel(f) === "lib/contracts/governance.ts")) {
    const byPath = new Map(productCode.map((x) => [x.r, x]));
    const hasWord = (x) => /\bORG_READ_ONLY\b/.test(x.text);
    for (const entryPath of S29_GUARD_ENTRY_FILES) {
      const entry = byPath.get(entryPath);
      if (!entry) continue; // a project without this entry point has nothing to guard there
      const importsGuard = entry.specs.some((t) => {
        const target = specifierTarget(entry.f, t.value);
        if (target === null || !/^lib\/server\//.test(target)) return false;
        const hit = [...byPath.keys()].find((k) => bareOf(k) === bareOf(target));
        return hit !== undefined && hasWord(byPath.get(hit));
      });
      // review 2026-12-17: the word alone is not enough (errors.ts holds it and every entry file imports errors.ts): the entry file must CALL the guard itself
      const callsGuard = /\b(?:assertOrgWritable|isOrgCancelled)\s*\(/.test(entry.text);
      if (!callsGuard || (!hasWord(entry) && !importsGuard)) flag("S29 read-only guard at the entry point", entry.f, `${entryPath} does not reach the error ORG_READ_ONLY (the word is not in the file, nor in a lib/server file it imports): a cancelled organization must be refused at the one place every write passes, not route by route`);
    }
    for (const { f, r, text } of productCode) {
      if (!/^app\/api\/.*\/route\.ts$/.test(r) || S29_EXEMPT.has(r)) continue;
      for (const m of text.matchAll(/\bexport\s+(?:async\s+function|const|function)\s+(POST|PUT|PATCH|DELETE)\b\s*(=\s*)?([\s\S]{0,40})/g)) {
        const wrapped = m[2] ? /^handle\s*\(/.test(m[3].trimStart()) : false;
        if (!wrapped) flag("S29 write routes use handle(", f, `the ${m[1]} handler is not written as \`export const ${m[1]} = handle(...)\`: the one wrapper keeps the error codes (including ORG_READ_ONLY and CAP_REACHED) the same on every route`, text, m.index);
      }
      if (/\bexport\s+(?:async\s+function|const|function)\s+(?:POST|PUT|PATCH|DELETE)\b/.test(text) && !/(?<![\w$.])(?:requireRole|requireRoleReadOnlyOk|requireUser|requireDevice)\s*\(/.test(text)) {
        flag("S29 write routes use a guarded entry point", f, "a write handler calls none of requireRole(, requireUser( or requireDevice(: every write goes through an entry point that knows the organization (and so whether it is cancelled). A route with no organization is listed in S29_EXEMPT after a review");
      }
    }
  }

  for (const { f, r, text } of productCode) {
    if (S29_READ_ONLY_OK.has(r) || r.startsWith("lib/ui/mocks/")) continue;
    const m = /(?<![\w$])requireRoleReadOnlyOk(?![\w$])/.exec(text);
    if (m) flag("S29 read-only opt-out only in the reviewed routes", f, "names requireRoleReadOnlyOk, the entry point that lets a write pass for a cancelled organization: only auth.ts, the two cancellation routes and the drafts export may (a coordinator review adds a file here and in the fixture test)", text, m.index);
  }

  // ---- S30: the audit log is append-only ----
  const AUDIT_SQL = /\b(?:update\s+(?:only\s+)?(?:public\s*\.\s*)?"?audit_events\b|delete\s+from\s+(?:only\s+)?(?:public\s*\.\s*)?"?audit_events\b|truncate\s+(?:table\s+)?(?:only\s+)?(?:public\s*\.\s*)?"?audit_events\b)/i;
  const S30_RULE = "S30 audit log is append-only";
  for (const { f, r, text } of productCode) {
    if (r.startsWith("scripts/safety-scan/") || !/audit_events/.test(text)) continue;
    const sql = AUDIT_SQL.exec(text);
    if (sql) flag(S30_RULE, f, "a statement updates, deletes from or truncates audit_events: the audit log is only ever added to", text, sql.index);
    for (const m of text.matchAll(/audit_events/g)) {
      const after = text.slice(m.index, Math.min(text.length, m.index + 360));
      const stop = after.indexOf(";");
      const chain = stop === -1 ? after : after.slice(0, stop);
      if (/\.\s*(?:update|delete|upsert)\s*\(/.test(chain)) flag(S30_RULE, f, "a call chain on audit_events ends in update(, delete( or upsert(: the audit log is only ever added to", text, m.index);
      const before = text.slice(Math.max(0, m.index - 80), m.index);
      if (/["'`](?:PATCH|DELETE|PUT)["'`]\s*,\s*["'`]?\/?\s*$/.test(before)) flag(S30_RULE, f, "a PATCH, PUT or DELETE request names audit_events: the audit log is only ever added to", text, m.index);
    }
  }
  for (const f of migrationFiles) {
    const sql = stripSqlComments(readFileSync(f, "utf8"));
    if (!/audit_events/i.test(sql)) continue;
    const hit = AUDIT_SQL.exec(sql);
    if (hit) flag(S30_RULE, f, "a statement updates, deletes from or truncates audit_events: the audit log is only ever added to", sql, hit.index);
    for (const chunk of sql.split(";")) {
      const stmt = chunk.replace(/\s+/g, " ").trim();
      if (!/audit_events/i.test(stmt)) continue;
      if (/^grant\b/i.test(stmt) && /\b(?:update|delete|truncate|all)\b/i.test(stmt.replace(/\bon\b.*$/i, ""))) flag(S30_RULE, f, "a grant gives UPDATE, DELETE, TRUNCATE or ALL on audit_events to a role: the audit log is insert and read only for every role");
      if (/\bdisable\s+trigger\b/i.test(stmt) || (/^drop\s+trigger\b/i.test(stmt) && !/create\s+(?:or\s+replace\s+)?trigger\b[^;]*\bon\s+(?:public\s*\.\s*)?"?audit_events\b/i.test(sql))) flag(S30_RULE, f, "the guard trigger of audit_events is dropped (and not created again in the same file) or disabled: the database must keep refusing UPDATE and DELETE");
    }
  }

  // ---- S31: personal data in the M6 files ----
  const S31_SINKS = [
    /(?<![\w$])(?:[\w$]+\s*\.\s*)*(?:audit|record[\w$]*Audit|audit[A-Z][\w$]*)\s*\(/g,
    /(?<![\w$.])console\s*\.\s*(?:log|info|warn|error|debug|trace)\s*\(/g,
    /(?<![\w$])new\s+(?:Api|Type|Range)?Error\s*\(/g,
    /(?<![\w$.])(?:conflict|badRequest|validationFailed|forbidden)\s*\(/g,
  ];
  // the code of an argument list: quoted words are dropped, the code inside a ${...} of a template literal is kept
  const codeOf31 = (src) => withoutStrings(src.replace(/`(?:\\.|[^`\\])*`/g, (t) => [...t.matchAll(/\$\{([^}]*)\}/g)].map((x) => " (" + x[1] + ") ").join("")));
  const s31Re = new RegExp(`(?<![\\w$])(${S31_NAMES.join("|")})(?![\\w$])`, "g");
  const s31PropRe = new RegExp(`(?:\\.\\s*(${S31_PROPERTY_NAMES.join("|")})(?![\\w$])|(?<![\\w$.])(${S31_PROPERTY_NAMES.join("|")})\\s*:(?!:))`, "g");
  for (const { f, r, text } of productCode) {
    if (!S31_FILES.test(r)) continue;
    for (const sink of S31_SINKS) {
      for (const m of text.matchAll(sink)) {
        if (/(?<![\w$])function\s*\*?\s*$/.test(text.slice(Math.max(0, m.index - 24), m.index))) continue; // a declaration, not a call
        const args = codeOf31(callArgs(text, m.index + m[0].length - 1));
        const names = new Set();
        for (const n of args.matchAll(s31Re)) {
          if (/^\s*\??\.\s*length(?![\w$])/.test(args.slice(n.index + n[0].length))) continue; // a count
          names.add(n[1]);
        }
        for (const n of args.matchAll(s31PropRe)) names.add(n[1] ?? n[2]);
        if (names.size) flag("S31 no personal data in an audit row, a log line or an error (M6)", f, `the arguments of ${m[0].replace(/\s*\($/, "").trim()}( name ${[...names].join(", ")}: the M6 code writes ids, fixed words and counts only (never a name, address, headline, link, subject or text)`, text, m.index);
      }
    }
  }

  // ---- S32: what the privacy code may delete ----
  for (const { f, r, text, specs } of productCode) {
    if (!S32_SERVICE_FILES.test(r)) continue;
    const rule = "S32 erase and retention reach the database only through a store";
    for (const t of specs) {
      if (/^@supabase\//.test(t.value) || /supabase-(?:store|client|admin)|\/supabase\/(?:server|admin|client)/.test(t.value)) flag(rule, f, `imports "${t.value}": the erase and retention services and their routes call a store port; only the store files talk to the database`, text, t.index);
    }
    const call = /(?<!\bArray)\.\s*(?:from|rpc|delete)\s*\(/.exec(text) ?? /["'`]DELETE["'`]/.exec(text) ?? /delete\s+from\b/i.exec(text);
    if (call) flag(rule, f, "calls .from(, .rpc( or .delete(, or names the DELETE method or `delete from`: deletion goes through a store port so it can be bounded, tested with the Fake store and read in one place", text, call.index);
  }
  for (const { f, r, text } of productCode) {
    if (!S32_DELETE_WATCH_FILES.test(r)) continue;
    for (const m of text.matchAll(/(?:suppression_entries|client_entries)/g)) {
      const after = text.slice(m.index, Math.min(text.length, m.index + 300));
      const stop = after.indexOf(";");
      if (/\.\s*delete\s*\(/.test(stop === -1 ? after : after.slice(0, stop)) || /delete\s+from\s+(?:public\s*\.\s*)?"?(?:suppression_entries|client_entries)/i.test(text.slice(Math.max(0, m.index - 40), m.index + 40))) {
        flag("S32 suppression and client lists are never deleted by cleanup", f, "deletes from the suppression list or the client list: both outlive every cleanup (an organization is removed as one row and the cascade does the rest)", text, m.index);
      }
    }
  }
  for (const f of migrationFiles) {
    if (!S32_DELETE_WATCH_FILES.test(rel(f))) continue;
    const raw = readFileSync(f, "utf8");
    for (const chunk of raw.split(";")) {
      const stmt = stripSqlComments(chunk).replace(/\s+/g, " ").trim();
      if (!/delete\s+from\s+(?:only\s+)?(?:public\s*\.\s*)?"?(?:suppression_entries|client_entries)\b/i.test(stmt)) continue;
      if (/--\s*m6-org-deletion-reviewed\b/.test(chunk)) continue;
      flag("S32 suppression and client lists are never deleted by cleanup", f, "an M6 migration deletes from the suppression list or the client list without the reviewed marker `-- m6-org-deletion-reviewed`: both outlive every cleanup");
    }
  }
}

if (violations.length) {
  console.error(`Safety scan FAILED: ${violations.length} violation(s)`);
  for (const v of violations) console.error(`  [${v.rule}] ${v.file}: ${v.detail}`);
  process.exit(1);
}
console.log(`Safety scan passed: ${files.length} files checked against rules S1–S14, S18–S20, S21, S22, S23 and S24–S28.`);
console.log(`Milestone 6 rules S29–S32 (read-only guard, append-only audit log, no personal data in M6 code, what the privacy code may delete) also passed.`);
