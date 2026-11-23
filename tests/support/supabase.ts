/**
 * Live test harness (WS-QA): `fetch` against the Supabase Data API (PostgREST) and Auth admin API.
 * Same safe pattern as scripts/spikes/sp04-email-rule.mjs. Never prints credentials.
 *
 *   const h = createHarness(env, { appBase });
 *   const org  = await h.createTestOrg("a");                    // name: test_<runId>_a
 *   const user = await h.createTestUser(org.id, ["admin"]);     // synthetic <...>@qa.example
 *   const api  = h.clientFor(user);                              // session client (user's token)
 *   await api.app("POST", "/api/icp", body);                     // app route (needs APP_BASE_URL)
 *   await api.rest("GET", "/icp_versions?select=*");             // Data API as the user (RLS applies)
 *   await h.cleanup();                                           // deletes everything created, always
 *
 * Safety:
 *  - organizations are only created with the `test_<runId>_` prefix;
 *  - destructive secret-key requests (DELETE/PATCH) are refused unless they target a tracked organization
 *    whose name starts with `test_` (re-checked against the database at the moment of deletion);
 *  - the audit log (insert-only, FR-LOG-1) is never deleted; cascade sets its org_id to null;
 *  - nothing is reset or dropped. Cleanup runs even when tests fail (call it from afterAll).
 */
import type { Role } from "../../lib/contracts/status";
import type { LiveEnv } from "./env";
import { NEVER_DELETE_TABLES, TestGuardError, assertTestOrgName, newRunId, syntheticEmail, testOrgName } from "./guard";

export interface HttpResult {
  status: number;
  /** Raw response text ("" for an empty body). */
  text: string;
  /** Parsed JSON, or null when the body is empty or not JSON. */
  json: unknown;
  headers: Headers;
}

export interface TestOrg {
  id: string;
  name: string;
}

export interface TestUser {
  id: string;
  email: string;
  password: string;
  orgId: string | null;
  roles: Role[];
  accessToken: string;
  refreshToken: string;
  /** Epoch seconds. */
  expiresAt: number;
}

export interface TestClient {
  user: TestUser;
  /** Data API as this user (RLS applies). `path` starts with the table, e.g. "/organizations?select=id". */
  rest(method: string, path: string, body?: unknown, prefer?: string): Promise<HttpResult>;
  /** App route as this user, e.g. app("GET", "/api/me"). Needs `appBase`. Sends bearer token AND session cookie. */
  app(method: string, path: string, body?: unknown, extraHeaders?: Record<string, string>): Promise<HttpResult>;
}

export interface HarnessOptions {
  appBase?: string | null;
  runId?: string;
  fetchImpl?: typeof fetch;
}

const COOKIE_CHUNK = 3180; // @supabase/ssr chunk size

export function createHarness(env: LiveEnv, options: HarnessOptions = {}) {
  const runId = options.runId ?? newRunId();
  const doFetch: typeof fetch = options.fetchImpl ?? fetch;
  const appBase = options.appBase ?? null;
  const projectRef = new URL(env.url).hostname.split(".")[0];
  const orgs = new Map<string, TestOrg>();
  const users = new Map<string, TestUser>();
  let userCounter = 0;

  async function send(url: string, init: RequestInit): Promise<HttpResult> {
    const res = await doFetch(url, init);
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      /* not JSON */
    }
    return { status: res.status, text, json, headers: res.headers };
  }

  const restHeaders = (key: string, bearer: string, prefer?: string): Record<string, string> => ({
    apikey: key,
    Authorization: `Bearer ${bearer}`,
    "Content-Type": "application/json",
    ...(prefer ? { Prefer: prefer } : {}),
  });

  /** Secret-key Data API call. Destructive methods are guarded. */
  async function service(method: string, path: string, body?: unknown, prefer?: string): Promise<HttpResult> {
    await assertServiceRequestAllowed(method, path);
    return send(`${env.url}/rest/v1${path}`, {
      method,
      headers: restHeaders(env.secret, env.secret, prefer),
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  function tableOf(path: string): string {
    return path.replace(/^\//, "").split("?")[0];
  }

  /** PATCH/DELETE with the secret key may only target a tracked test organization (or rows of one). */
  async function assertServiceRequestAllowed(method: string, path: string): Promise<void> {
    const m = method.toUpperCase();
    if (m !== "DELETE" && m !== "PATCH") return;
    const table = tableOf(path);
    if ((NEVER_DELETE_TABLES as readonly string[]).includes(table)) {
      throw new TestGuardError(`REFUSED ${m} on ${table}: the audit log is insert-only and is never modified by tests.`);
    }
    const query = path.includes("?") ? path.slice(path.indexOf("?") + 1) : "";
    const params = new URLSearchParams(query);
    const eq = (k: string) => params.get(k)?.match(/^eq\.([0-9a-f-]{36})$/)?.[1] ?? null;
    const orgId = table === "organizations" ? eq("id") : eq("org_id");
    if (!orgId) throw new TestGuardError(`REFUSED ${m} ${table}: must filter by exactly one organization (id=eq.<uuid> / org_id=eq.<uuid>).`);
    if (!orgs.has(orgId)) throw new TestGuardError(`REFUSED ${m} ${table}: organization ${orgId} was not created or adopted by this harness run.`);
    const lookup = await send(`${env.url}/rest/v1/organizations?select=name&id=eq.${orgId}`, { method: "GET", headers: restHeaders(env.secret, env.secret) });
    const name = Array.isArray(lookup.json) ? (lookup.json[0] as { name?: string } | undefined)?.name : undefined;
    if (name === undefined) return; // already gone: nothing to protect, delete is a no-op
    assertTestOrgName(name, `${m} ${table}`);
  }

  async function createTestOrg(prefix: string): Promise<TestOrg> {
    const name = testOrgName(runId, prefix);
    assertTestOrgName(name, "create organization");
    const r = await service("POST", "/organizations", { name }, "return=representation");
    const row = Array.isArray(r.json) ? (r.json[0] as { id?: string } | undefined) : undefined;
    if (r.status !== 201 || !row?.id) throw new Error(`createTestOrg failed: HTTP ${r.status} ${r.text.slice(0, 200)}`);
    const org = { id: row.id, name };
    orgs.set(org.id, org);
    return org;
  }

  /** Track an organization created by the app under test (e.g. by POST /api/org). Refuses non-test names. */
  async function adoptOrg(orgId: string): Promise<TestOrg> {
    const r = await service("GET", `/organizations?select=id,name&id=eq.${orgId}`);
    const row = Array.isArray(r.json) ? (r.json[0] as TestOrg | undefined) : undefined;
    if (!row) throw new Error(`adoptOrg: organization ${orgId} not found`);
    assertTestOrgName(row.name, "adopt organization");
    orgs.set(row.id, row);
    return row;
  }

  async function adoptOrgByName(name: string): Promise<TestOrg> {
    assertTestOrgName(name, "adopt organization");
    const r = await service("GET", `/organizations?select=id,name&name=eq.${encodeURIComponent(name)}`);
    const row = Array.isArray(r.json) ? (r.json[0] as TestOrg | undefined) : undefined;
    if (!row) throw new Error(`adoptOrgByName: no organization named ${name}`);
    orgs.set(row.id, row);
    return row;
  }

  async function signIn(email: string, password: string): Promise<{ access_token: string; refresh_token: string; expires_at?: number; expires_in: number; user: unknown }> {
    const r = await send(`${env.url}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: { apikey: env.publishable, "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    if (r.status !== 200 || !r.json) throw new Error(`sign-in failed: HTTP ${r.status}`);
    return r.json as never;
  }

  /** Create a confirmed Auth user with a synthetic .example email; with `orgId`, also an active membership. */
  async function createTestUser(orgId: string | null, roles: Role[] = ["admin"]): Promise<TestUser> {
    if (orgId && !orgs.has(orgId)) throw new TestGuardError(`REFUSED createTestUser: organization ${orgId} is not a tracked test organization.`);
    const email = syntheticEmail(runId, ++userCounter);
    const password = `Aa1!${crypto.randomUUID()}`;
    const created = await send(`${env.url}/auth/v1/admin/users`, {
      method: "POST",
      headers: restHeaders(env.secret, env.secret),
      body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { qa_run: runId } }),
    });
    const id = (created.json as { id?: string } | null)?.id;
    if (created.status >= 300 || !id) throw new Error(`createTestUser failed: HTTP ${created.status}`);
    const stub: TestUser = { id, email, password, orgId, roles, accessToken: "", refreshToken: "", expiresAt: 0 };
    users.set(id, stub); // tracked before anything else can fail
    if (orgId) {
      const m = await service("POST", "/memberships", { org_id: orgId, user_id: id, roles, status: "active" });
      if (m.status !== 201) throw new Error(`membership insert failed: HTTP ${m.status} ${m.text.slice(0, 200)}`);
    }
    const s = await signIn(email, password);
    stub.accessToken = s.access_token;
    stub.refreshToken = s.refresh_token;
    stub.expiresAt = s.expires_at ?? Math.floor(Date.now() / 1000) + s.expires_in;
    return stub;
  }

  /** Add (or replace) a membership for an existing test user in a tracked test organization. */
  async function addMembership(orgId: string, user: TestUser, roles: Role[], status: "active" | "invited" | "removed" = "active") {
    if (!orgs.has(orgId)) throw new TestGuardError(`REFUSED addMembership: organization ${orgId} is not tracked.`);
    const r = await service("POST", "/memberships", { org_id: orgId, user_id: user.id, roles, status });
    if (r.status !== 201) throw new Error(`addMembership failed: HTTP ${r.status}`);
    user.orgId = orgId;
    user.roles = roles;
  }

  /** Insert seed rows (secret key) into a tracked test organization only. Returns inserted rows. */
  async function seed<T = Record<string, unknown>>(table: string, row: Record<string, unknown>): Promise<T> {
    const orgId = row.org_id;
    if (typeof orgId !== "string" || !orgs.has(orgId)) throw new TestGuardError(`REFUSED seed into ${table}: org_id must be a tracked test organization.`);
    const r = await service("POST", `/${table}`, row, "return=representation");
    if (r.status !== 201 || !Array.isArray(r.json)) throw new Error(`seed ${table} failed: HTTP ${r.status} ${r.text.slice(0, 200)}`);
    return r.json[0] as T;
  }

  /** Read-only query with the secret key (bypasses RLS) for verifying state, e.g. audit events. */
  async function readAdmin<T = Record<string, unknown>>(table: string, query: string): Promise<T[]> {
    const r = await service("GET", `/${table}?${query}`);
    if (r.status !== 200 || !Array.isArray(r.json)) throw new Error(`readAdmin ${table} failed: HTTP ${r.status}`);
    return r.json as T[];
  }

  /** Audit events of a test organization with a given action (org_id is nulled on org delete, so read before cleanup). */
  const auditEvents = (orgId: string, action: string) =>
    readAdmin<{ id: number; actor: string | null; action: string; target_type: string | null; target_id: string | null; details: unknown }>(
      "audit_events",
      `select=id,actor,action,target_type,target_id,details&org_id=eq.${orgId}&action=eq.${action}&order=id.asc`,
    );

  function sessionCookie(u: TestUser, accessToken: string): string {
    const session = { access_token: accessToken, token_type: "bearer", expires_in: 3600, expires_at: u.expiresAt, refresh_token: u.refreshToken, user: { id: u.id, email: u.email } };
    const value = "base64-" + Buffer.from(JSON.stringify(session)).toString("base64url");
    const name = `sb-${projectRef}-auth-token`;
    if (value.length <= COOKIE_CHUNK) return `${name}=${value}`;
    const parts: string[] = [];
    for (let i = 0; i * COOKIE_CHUNK < value.length; i++) parts.push(`${name}.${i}=${value.slice(i * COOKIE_CHUNK, (i + 1) * COOKIE_CHUNK)}`);
    return parts.join("; ");
  }

  /** Session client for a user. `accessToken: null` = no session; a string overrides the token (e.g. expired/garbage). */
  function clientFor(user: TestUser, override: { accessToken?: string | null } = {}): TestClient {
    const token = override.accessToken === undefined ? user.accessToken : override.accessToken;
    return {
      user,
      rest: (method, path, body, prefer) =>
        send(`${env.url}/rest/v1${path}`, {
          method,
          headers: restHeaders(env.publishable, token ?? env.publishable, prefer),
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
      app: (method, path, body, extraHeaders = {}) => {
        if (!appBase) throw new Error("APP_BASE_URL is not set; route-level tests need the running app.");
        const headers: Record<string, string> = { "Content-Type": "application/json", ...extraHeaders };
        if (token) {
          headers.Authorization = `Bearer ${token}`;
          headers.Cookie = sessionCookie(user, token);
        }
        return send(`${appBase}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual" });
      },
    };
  }

  /** Delete everything this run created (orgs cascade, then Auth users). Attempts all steps; throws a summary at the end. */
  async function cleanup(): Promise<void> {
    const problems: string[] = [];
    for (const org of [...orgs.values()].reverse()) {
      try {
        const del = await service("DELETE", `/organizations?id=eq.${org.id}`);
        if (del.status !== 204 && del.status !== 200) problems.push(`organization ${org.name} (${org.id}): delete HTTP ${del.status}`);
        else orgs.delete(org.id);
      } catch (e) {
        problems.push(`organization ${org.name} (${org.id}): ${(e as Error).message}`);
      }
    }
    for (const u of [...users.values()]) {
      try {
        const del = await send(`${env.url}/auth/v1/admin/users/${u.id}`, { method: "DELETE", headers: restHeaders(env.secret, env.secret) });
        if (del.status >= 300 && del.status !== 404) problems.push(`user ${u.email}: delete HTTP ${del.status}`);
        else users.delete(u.id);
      } catch (e) {
        problems.push(`user ${u.email}: ${(e as Error).message}`);
      }
    }
    if (problems.length) throw new Error(`Test cleanup incomplete (remove manually; names start with test_${runId}_ / qa-${runId}-):\n${problems.join("\n")}`);
  }

  return {
    runId,
    createTestOrg,
    adoptOrg,
    adoptOrgByName,
    createTestUser,
    addMembership,
    clientFor,
    seed,
    readAdmin,
    auditEvents,
    cleanup,
    /** Secret-key request. Exposed for guard tests; destructive methods are refused for non-test organizations. */
    service,
    trackedOrgIds: () => [...orgs.keys()],
  };
}

export type Harness = ReturnType<typeof createHarness>;
