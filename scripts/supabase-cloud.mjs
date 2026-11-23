#!/usr/bin/env node
/**
 * Supabase CLI against the cloud DEV project, without Docker (CR-001).
 * Reads credentials from .env and never prints them.
 *
 *   npm run cloud -- db:push:dry        show which migrations would be applied
 *   npm run cloud -- db:push [--yes]    apply pending migrations to the dev project (--yes only after owner confirmation)
 *   npm run cloud -- functions:deploy <name>
 *   npm run cloud -- secrets:set NAME [NAME...]   copy named values from .env into Edge Function secrets
 *   npm run cloud -- status             check which credentials are present (values never shown)
 *
 * Owner: coordinator.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const envFile = path.join(root, ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

const cli = path.join(root, "node_modules", "supabase", "dist", "supabase.js");
const env = process.env;
const projectRef = (env.NEXT_PUBLIC_SUPABASE_URL || "").match(/^https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1];

function need(name) {
  if (!env[name]) {
    console.error(`Missing ${name} in .env. See .env.example for where to find it.`);
    process.exit(2);
  }
}

function run(args, extraEnv = {}) {
  const r = spawnSync(process.execPath, [cli, ...args], { cwd: root, stdio: "inherit", env: { ...env, ...extraEnv } });
  process.exit(r.status ?? 1);
}

const [cmd, ...rest] = process.argv.slice(2);
switch (cmd) {
  case "status": {
    const show = (k) => console.log(`${k.padEnd(38)} ${env[k] ? "set" : "MISSING"}`);
    ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "SUPABASE_SECRET_KEY", "SUPABASE_DB_URL", "SUPABASE_ACCESS_TOKEN"].forEach(show);
    console.log(`${"project ref (from URL)".padEnd(38)} ${projectRef ? "found" : "MISSING"}`);
    break;
  }
  case "db:push:dry":
    need("SUPABASE_DB_URL");
    run(["db", "push", `--remote=${env.SUPABASE_DB_URL}`, "--dry-run"]);
    break;
  case "db:push":
    need("SUPABASE_DB_URL");
    // --yes is passed only when the owner has confirmed the change (CLI consent rule)
    run(["db", "push", `--remote=${env.SUPABASE_DB_URL}`, ...rest]);
    break;
  case "db:query": {
    // Read-only by default. Pass --write (and --yes after owner confirmation) to allow changes.
    need("SUPABASE_DB_URL");
    const write = rest.includes("--write");
    const args = rest.filter((a) => a !== "--write");
    run(["db", "query", `--remote=${env.SUPABASE_DB_URL}`, ...(write ? [] : ["--read-only"]), ...args]);
    break;
  }
  case "functions:deploy":
    need("SUPABASE_ACCESS_TOKEN");
    if (!projectRef) { console.error("Could not read the project ref from NEXT_PUBLIC_SUPABASE_URL"); process.exit(2); }
    if (!rest[0]) { console.error("Usage: npm run cloud -- functions:deploy <function-name> [--no-verify-jwt] [--yes]"); process.exit(2); }
    run(["functions", "deploy", rest[0], "--project-ref", projectRef, "--use-api", ...rest.slice(1)], { SUPABASE_ACCESS_TOKEN: env.SUPABASE_ACCESS_TOKEN });
    break;
  case "functions:delete":
    need("SUPABASE_ACCESS_TOKEN");
    if (!projectRef || !rest[0]) { console.error("Usage: npm run cloud -- functions:delete <function-name> [--yes]"); process.exit(2); }
    run(["functions", "delete", rest[0], "--project-ref", projectRef, ...rest.slice(1)], { SUPABASE_ACCESS_TOKEN: env.SUPABASE_ACCESS_TOKEN });
    break;
  case "secrets:set": {
    need("SUPABASE_ACCESS_TOKEN");
    if (!projectRef || rest.length === 0) { console.error("Usage: npm run cloud -- secrets:set NAME [NAME...]"); process.exit(2); }
    const pairs = rest.map((name) => { need(name); return `${name}=${env[name]}`; });
    run(["secrets", "set", ...pairs, "--project-ref", projectRef], { SUPABASE_ACCESS_TOKEN: env.SUPABASE_ACCESS_TOKEN });
    break;
  }
  default:
    console.error("Commands: status | db:push:dry | db:push [--yes] | db:query [--write] [--yes] <sql|-f file> | functions:deploy <name> [flags] | functions:delete <name> [--yes] | secrets:set NAME...");
    process.exit(2);
}
