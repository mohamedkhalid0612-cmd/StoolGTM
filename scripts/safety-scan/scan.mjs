#!/usr/bin/env node
/**
 * Safety scan: enforces PRD v2.2 hard rules on every PR (testing-strategy.md §2).
 * Created by the coordinator in M0; owned by WS-SEC from M1 (coordination.md §2).
 * Exit code 1 if any rule is broken. No dependencies; runs on Windows and Linux.
 */
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, relative, sep } from "node:path";

const root = process.cwd();
const SKIP_DIRS = new Set(["node_modules", ".next", ".git", "out", "build", "coverage", ".claude", "dist"]);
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
for (const f of codeFiles) {
  const text = readFileSync(f, "utf8");
  if (/proxy\s*[:=]\s*["'`](stealth|enhanced|auto)["'`]/i.test(text)) add("S2 Firecrawl basic proxy only", f, "stealth/enhanced/auto proxy option found");
  if (/firecrawl/i.test(text) && /\/v\d+\/(crawl|map|search|extract)\b/.test(text)) add("S2 Firecrawl /scrape only", f, "Firecrawl crawl/map/search/extract endpoint referenced");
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
  const text = readFileSync(f, "utf8");
  if (/\btools\s*:/.test(text) || /tool_choice/.test(text)) add("S4 Claude gets no tools", f, "tools/tool_choice passed to the model");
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

if (violations.length) {
  console.error(`Safety scan FAILED: ${violations.length} violation(s)`);
  for (const v of violations) console.error(`  [${v.rule}] ${v.file}: ${v.detail}`);
  process.exit(1);
}
console.log(`Safety scan passed: ${files.length} files checked against rules S1–S6.`);
