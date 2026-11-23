#!/usr/bin/env node
/**
 * Pull-request helper using GITHUB_TOKEN from .env (never printed). Works from git worktrees.
 *
 *   npm run pr -- create --title "..." [--body-file path] [--draft]   open a PR from the current branch into main
 *   npm run pr -- list                                                 list open PRs
 *   npm run pr -- merge <number>                                       squash-merge (COORDINATOR ONLY, decision D-09)
 *
 * Owner: coordinator.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const git = (a) => { const r = spawnSync("git", a, { encoding: "utf8" }); return r.status === 0 ? r.stdout.trim() : ""; };
const top = git(["rev-parse", "--show-toplevel"]);
const common = git(["rev-parse", "--path-format=absolute", "--git-common-dir"]);
const envFile = [top && path.join(top, ".env"), common && path.join(path.dirname(common), ".env")].filter(Boolean).find((p) => existsSync(p));
if (envFile) process.loadEnvFile(envFile);
const token = process.env.GITHUB_TOKEN;
if (!token) { console.error("GITHUB_TOKEN missing (read from the main checkout's .env)."); process.exit(2); }

const remote = git(["remote", "get-url", "origin"]);
const m = remote.match(/github\.com[/:]([^/]+)\/([^/.]+)/);
if (!m) { console.error("Could not read owner/repo from the origin remote."); process.exit(2); }
const [, owner, repo] = m;
const api = async (method, p, body) => {
  const res = await fetch(`https://api.github.com/repos/${owner}/${repo}${p}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "stoolgtm-pr-helper", "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null; try { json = await res.json(); } catch { /* empty */ }
  return { status: res.status, json };
};

const [cmd, ...args] = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };

if (cmd === "create") {
  const title = flag("--title");
  const branch = git(["rev-parse", "--abbrev-ref", "HEAD"]);
  if (!title) { console.error('Usage: npm run pr -- create --title "..." [--body-file path] [--draft]'); process.exit(2); }
  if (branch === "main") { console.error("Refusing to open a PR from main. Use a branch named ws/<stream>/m<N>-<topic>."); process.exit(2); }
  const body = flag("--body-file") ? readFileSync(flag("--body-file"), "utf8") : "";
  const r = await api("POST", "/pulls", { title, head: branch, base: "main", body, draft: args.includes("--draft") });
  if (r.status === 201) console.log(`PR #${r.json.number}: ${r.json.html_url}`);
  else { console.error(`Create failed: HTTP ${r.status} ${r.json?.message ?? ""} ${JSON.stringify(r.json?.errors ?? "")}`); process.exit(1); }
} else if (cmd === "list") {
  const r = await api("GET", "/pulls?state=open&per_page=50");
  if (r.status !== 200) { console.error(`List failed: HTTP ${r.status}`); process.exit(1); }
  if (!r.json.length) console.log("No open PRs.");
  for (const p of r.json) console.log(`#${p.number} ${p.head.ref} -> ${p.base.ref} | ${p.title} | ${p.html_url}`);
} else if (cmd === "merge") {
  const n = args[0];
  if (!/^\d+$/.test(n ?? "")) { console.error("Usage: npm run pr -- merge <number>"); process.exit(2); }
  const r = await api("PUT", `/pulls/${n}/merge`, { merge_method: "squash" });
  if (r.status === 200) console.log(`Merged PR #${n}: ${r.json.sha?.slice(0, 7)}`);
  else { console.error(`Merge failed: HTTP ${r.status} ${r.json?.message ?? ""}`); process.exit(1); }
} else {
  console.error("Commands: create | list | merge <number>");
  process.exit(2);
}
