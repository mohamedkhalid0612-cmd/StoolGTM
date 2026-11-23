#!/usr/bin/env node
/**
 * Run git with the StoolGTM GitHub token from .env (GITHUB_TOKEN), without storing it anywhere.
 *
 *   npm run push                 -> git push (sets upstream on first push)
 *   npm run git -- <git args>    -> e.g. npm run git -- fetch origin
 *
 * How it stays safe:
 *  - the token is passed to git only through this process's environment, read by a one-off
 *    credential helper; it never appears in command-line arguments, git config or output
 *  - other credential helpers are disabled for this call, so the MedAssist (or any other)
 *    saved token is never used for this repo
 *  - works from git worktrees too: if the worktree has no .env, the main checkout's .env is used
 *
 * Owner: coordinator.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

function gitOut(args) {
  const r = spawnSync("git", args, { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : "";
}

const top = gitOut(["rev-parse", "--show-toplevel"]);
const commonDir = gitOut(["rev-parse", "--path-format=absolute", "--git-common-dir"]);
const candidates = [top && path.join(top, ".env"), commonDir && path.join(path.dirname(commonDir), ".env")].filter(Boolean);
const envFile = candidates.find((p) => existsSync(p));
if (envFile) process.loadEnvFile(envFile);

const token = process.env.GITHUB_TOKEN;
if (!token) {
  console.error("GITHUB_TOKEN is empty. Add your fine-grained StoolGTM token to .env (see .env.example).");
  process.exit(2);
}
if (!/^(github_pat_|ghp_)[A-Za-z0-9_]{20,}$/.test(token)) {
  console.error("GITHUB_TOKEN does not look like a GitHub token (expected github_pat_... or ghp_...). Check .env.");
  process.exit(2);
}

const [mode, ...rest] = process.argv.slice(2);
let gitArgs;
if (mode === "push") {
  const branch = gitOut(["rev-parse", "--abbrev-ref", "HEAD"]);
  const hasUpstream = gitOut(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]);
  gitArgs = hasUpstream ? ["push", ...rest] : ["push", "-u", "origin", branch, ...rest];
} else if (mode === "git") {
  gitArgs = rest;
} else {
  console.error("Usage: node scripts/git-auth.mjs push [args] | git <git args>");
  process.exit(2);
}

// One-off helper: prints the username and the token from the environment variable only.
const helper = '!f() { test "$1" = get || exit 0; echo username=x-access-token; echo "password=$STOOLGTM_GH_TOKEN"; }; f';
const r = spawnSync(
  "git",
  ["-c", "credential.helper=", "-c", `credential.helper=${helper}`, ...gitArgs],
  { stdio: "inherit", env: { ...process.env, STOOLGTM_GH_TOKEN: token, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" } },
);
process.exit(r.status ?? 1);
