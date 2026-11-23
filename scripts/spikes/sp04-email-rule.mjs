#!/usr/bin/env node
/**
 * M0 checks against the Supabase cloud DEV project (CR-001). Never prints credentials.
 *  1. Schema present: every M0 table answers through the Data API.
 *  2. RLS deny-by-default: the publishable (browser) key sees NO rows even when rows exist.
 *  3. Spike SP-04 (AN-10): the Postgres CHECK on contacts.email accepts/rejects exactly the same
 *     addresses as the canonical rule in lib/contracts/email.ts.
 * Creates one organization named test_m0_<timestamp> and deletes it (cascade) at the end.
 * Usage: node scripts/spikes/sp04-email-rule.mjs
 */
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
process.loadEnvFile(path.join(root, ".env"));
const base = process.env.NEXT_PUBLIC_SUPABASE_URL.replace(/\/$/, "") + "/rest/v1";
const secret = process.env.SUPABASE_SECRET_KEY;
const publishable = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

// Same pattern as lib/contracts/email.ts (EMAIL_PATTERN_SOURCE); duplicated here only for this spike.
const EMAIL_REGEX = new RegExp("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", "i");

const h = (key, extra = {}) => ({ apikey: key, "Content-Type": "application/json", ...extra });
async function api(method, url, key, body, prefer) {
  const res = await fetch(base + url, { method, headers: h(key, prefer ? { Prefer: prefer } : {}), body: body ? JSON.stringify(body) : undefined });
  let json = null;
  try { json = await res.json(); } catch { /* empty body */ }
  return { status: res.status, json };
}

const results = [];
const check = (name, ok, detail = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ": " + detail : ""}`); };

const TABLES = ["organizations", "memberships", "icp_versions", "import_jobs", "companies", "import_rows", "contacts", "freemail_domains", "suppression_entries", "client_entries", "holds", "research_runs", "run_log_entries", "findings", "scores", "drafts", "audit_events", "usage_counters"];

let orgId = null;
try {
  // 1. Schema present
  const missing = [];
  for (const t of TABLES) {
    const r = await api("GET", `/${t}?select=*&limit=1`, secret);
    if (r.status !== 200) missing.push(`${t}(${r.status})`);
  }
  check("1. All 18 tables reachable with the secret key", missing.length === 0, missing.join(", ") || "18/18");

  // Test data
  const org = await api("POST", "/organizations", secret, { name: `test_m0_${Date.now()}` }, "return=representation");
  orgId = org.json?.[0]?.id;
  check("Setup: test organization created", org.status === 201 && !!orgId, `HTTP ${org.status}`);
  const co = await api("POST", "/companies", secret, {
    org_id: orgId, name: "Northwind Logistics Ltd", domain_normalized: "northwind.example", country: "GB",
    source_of_record: "M0 spike", collected_on: "2026-10-01",
  }, "return=representation");
  const companyId = co.json?.[0]?.id;
  check("Setup: test company created", co.status === 201 && !!companyId, `HTTP ${co.status}`);

  // 2. RLS deny-by-default
  const anonView = await api("GET", `/organizations?select=id&id=eq.${orgId}`, publishable);
  // Anonymous access is denied at the privilege level (sec_m0_grants revokes anon) or, if ever
  // granted, filtered to zero rows by RLS. Either outcome means no data leaks.
  const anonBlocked = anonView.status === 401 || anonView.status === 403 || (anonView.status === 200 && Array.isArray(anonView.json) && anonView.json.length === 0);
  check("2. Publishable (anonymous) key cannot read the existing test organization", anonBlocked, `HTTP ${anonView.status}${anonView.json?.code ? " " + anonView.json.code : ""}`);
  const anonWrite = await api("POST", "/organizations", publishable, { name: "test_rls_should_fail" });
  check("2. RLS: publishable key cannot insert", anonWrite.status >= 400, `HTTP ${anonWrite.status}`);

  // 3. SP-04: DB CHECK vs canonical regex
  const samples = [
    "operations@northwind.example", "sam.patel@freemail.example", "ceo@othercorp.example", "Ops@NorthWind.Example",
    "first.last+tag@sub.domain.example", "ops@@pinecrest.example", "no-at-sign.example", "spaces in@name.example",
    "missing-dot@example", "trailing@dot.", "@nouser.example", "user@", "a@b.c", "user@domain..example",
  ];
  const disagreements = [];
  for (const email of samples) {
    const codeOk = EMAIL_REGEX.test(email);
    const r = await api("POST", "/contacts", secret, { org_id: orgId, company_id: companyId, email });
    const dbOk = r.status === 201;
    const dbRejectedByCheck = r.status === 400 && r.json?.code === "23514";
    if (codeOk !== dbOk || (!dbOk && !dbRejectedByCheck)) disagreements.push(`${email} code=${codeOk} db=${r.status}${r.json?.code ? "/" + r.json.code : ""}`);
  }
  check(`3. SP-04: database CHECK and code rule agree on ${samples.length} addresses`, disagreements.length === 0, disagreements.join("; ") || "all agree");
} finally {
  if (orgId) {
    const del = await api("DELETE", `/organizations?id=eq.${orgId}`, secret);
    const left = await api("GET", `/contacts?select=id&org_id=eq.${orgId}`, secret);
    check("Cleanup: test organization and its rows deleted", (del.status === 204 || del.status === 200) && left.json?.length === 0, `HTTP ${del.status}`);
  }
}
console.log(`\n${results.filter(Boolean).length}/${results.length} checks passed`);
process.exit(results.every(Boolean) ? 0 : 1);
