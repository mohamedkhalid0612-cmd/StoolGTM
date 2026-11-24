#!/usr/bin/env node
/**
 * Runs SQL on the Supabase project through the Management API (SUPABASE_ACCESS_TOKEN), for the times the direct
 * database connection (pooler) is unavailable. Same project, same consent rules as scripts/supabase-cloud.mjs.
 *
 *   node scripts/mgmt-sql.mjs dry   <migration.sql>   runs the file inside BEGIN ... ROLLBACK (nothing is kept)
 *   node scripts/mgmt-sql.mjs apply <migration.sql>   runs the file and records it in supabase_migrations
 *   node scripts/mgmt-sql.mjs query "<sql>"           runs a read query
 *
 * Owner: coordinator. Secrets come from .env and are never printed.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

process.loadEnvFile(".env");
const token = process.env.SUPABASE_ACCESS_TOKEN;
const ref = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").hostname.split(".")[0];
if (!token || !ref) {
  console.error("SUPABASE_ACCESS_TOKEN or NEXT_PUBLIC_SUPABASE_URL missing in .env");
  process.exit(2);
}

async function run(sql) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ query: sql }),
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

const [mode, arg] = process.argv.slice(2);
if (mode === "query") {
  const r = await run(arg);
  console.log(r.status, JSON.stringify(r.body).slice(0, 4000));
  process.exit(r.status === 201 || r.status === 200 ? 0 : 1);
} else if (mode === "dry" || mode === "apply") {
  const sql = readFileSync(arg, "utf8");
  const file = path.basename(arg, ".sql");
  const [, version, name] = /^(\d+)_(.+)$/.exec(file) ?? [];
  if (!version) {
    console.error("Migration file must be named <version>_<name>.sql");
    process.exit(2);
  }
  const record = `insert into supabase_migrations.schema_migrations (version, name, statements) values ('${version}', '${name}', array[$stmt$${sql}$stmt$]) on conflict (version) do nothing;`;
  const query = mode === "dry" ? `begin;\n${sql}\nrollback;` : `begin;\n${sql}\n${record}\ncommit;`;
  const r = await run(query);
  console.log(mode.toUpperCase(), "HTTP", r.status, JSON.stringify(r.body).slice(0, 600));
  process.exit(r.status === 201 || r.status === 200 ? 0 : 1);
} else {
  console.error("Usage: mgmt-sql.mjs dry|apply <file.sql> | query <sql>");
  process.exit(2);
}
