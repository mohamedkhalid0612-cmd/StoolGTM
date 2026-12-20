/** In-memory Store for offline unit tests (no network, no Supabase). Test support only; never imported by app code. */
import type { StoredQualification } from "./outreach-qualification-store";
import { IcpInput } from "@/lib/contracts";
import type { CompanyStatus, Finding, HoldReason, IcpDraftInput, ImportCounts, ImportRow, ImportSummary, ListEntry, Role, RunLogInput, RunStatus, ScoringOutcome } from "@/lib/contracts";
import { scoreColumnsFor, type StoredFinding, type StoredScore } from "@/lib/domain/evidence";
import type { Candidate, FitItem, DiscoveryRun, IcpSignal, OfferKind, SocialLink } from "@/lib/contracts";
import type { MentionsSnapshot, MentionsToSave, StoredMention } from "@/lib/domain/mentions";
import type { IcpRow } from "@/lib/domain/icp";
import type { OfferContent, OfferRow, OfferSelectionRow } from "@/lib/domain/offers";
import { isActiveRunStatus, readCaps, type RunLogRow, type RunRow } from "@/lib/domain/run";
import type { AuditEvent, AuthUser, CandidateOutcome, OtherOrgKind, CompanyEvidence, FinishedDiscovery, CompanyListFilter, CompanyRow, ContactRow, GateSnapshot, InsertCompanyResult, IcpInsertExtra, InsertIcpResult, InsertRunResult, ListKind, MemberRow, MembershipInfo, NewCompany, NewListEntry, RunCompany, Store } from "./store";
import type { Deps } from "./deps";
import { fakeActivitySources, fakeDashboardCounts } from "./dashboard-store";
import { createFakeNotificationsMethods, type NotificationCursorRow, type NotificationReadRow } from "./notifications-store";
import type { OpenHoldRow } from "./held-list-store";
import { fakeInsightCounts, type InsightWindows } from "./insights-store";
import { createFakeDraftMethods } from "./draft-store";
import { createFakePersonaMethods, type PersonaScoreRow } from "./persona-store";
import { createFakeOutreachMethods, type StoredOutreachRow } from "./outreach-store";
import { createFakeCampaignMethods, type StoredCampaign, type StoredCampaignCompany } from "./campaign-store";
import { createFakeAutopilotMethods, type AutopilotDecisionRow, type AutopilotSettingsRow } from "./autopilot-store";
import { createFakeReplyMethods, type ReplyRow } from "./reply-store";
import { createFakeUsageMethods } from "./usage-store";
import { createFakePrivacyMethods } from "./privacy-store";
import { createFakeOrgCancelMethods, type OrgCancellationRow } from "./org-cancel-store";
import { createFakeAuditReadMethods } from "./audit-read-store";
import { createFakeLinkedinMethods, type StoredContact, type StoredDevice, type StoredPairing, type StoredSettings, type StoredTask } from "./linkedin-store";
import type { DraftRow } from "@/lib/domain/draft-facts";

interface Mem extends MemberRow {
  org_id: string;
}

export class FakeStore implements Store {
  private outreachQualifications = new Map<string, StoredQualification>();
  async getOutreachQualification(org: string, contact: string, version: number) {
    return this.outreachQualifications.get(`${org}|${version}|${contact}`) ?? null;
  }
  async listOutreachQualifications(org: string, version: number) {
    return [...this.outreachQualifications].filter(([key]) => key.startsWith(`${org}|${version}|`)).map(([, row]) => row.result);
  }
  async saveOutreachQualification(org: string, version: number, row: StoredQualification) {
    this.outreachQualifications.set(`${org}|${version}|${row.result.contact_id}`, row);
  }

  orgs = new Map<string, string>();
  members: Mem[] = [];
  emails = new Map<string, string>();
  icps: (IcpRow & { org_id: string })[] = [];
  audits: AuditEvent[] = [];
  /** Simulates a concurrent save that grabs the next version number. */
  stealNextVersions = 0;
  private seq = 0;

  id(prefix: string): string {
    this.seq += 1;
    return `${prefix.padEnd(8, "0").slice(0, 8)}-0000-4000-8000-${String(this.seq).padStart(12, "0")}`;
  }

  addOrg(id: string, name: string) {
    this.orgs.set(id, name);
  }

  addMember(orgId: string, userId: string, roles: Role[], status: Mem["status"] = "active", email = `${userId}@example.test`) {
    this.members.push({ org_id: orgId, user_id: userId, roles, status });
    this.emails.set(userId, email);
  }

  async findOwnMembership(userId: string): Promise<MembershipInfo | null> {
    const m = this.members.find((x) => x.user_id === userId && x.status !== "removed");
    if (!m) return null;
    return { orgId: m.org_id, orgName: this.orgs.get(m.org_id) ?? "", roles: m.roles, status: m.status as "active" | "invited" };
  }
  async activateMembership(orgId: string, userId: string) {
    const m = this.members.find((x) => x.org_id === orgId && x.user_id === userId);
    if (m) m.status = "active";
  }
  websites = new Map<string, string>();
  async createOrganization(userId: string, name: string, websiteUrl?: string) {
    if (this.members.some((x) => x.user_id === userId && x.status !== "removed")) return "exists" as const;
    const orgId = this.id("0a0a0a0a");
    this.orgs.set(orgId, name);
    if (websiteUrl) this.websites.set(orgId, websiteUrl);
    this.members.push({ org_id: orgId, user_id: userId, roles: ["admin"], status: "active" });
    return { orgId };
  }
  async getOrgWebsite(orgId: string) {
    return this.websites.get(orgId) ?? null;
  }
  async setOrgWebsite(orgId: string, websiteUrl: string) {
    this.websites.set(orgId, websiteUrl);
  }
  async countAuditEvents(orgId: string, action: string, sinceIso: string) {
    return this.audits.filter((a) => a.orgId === orgId && a.action === action && new Date(sinceIso).getTime() <= Date.now()).length;
  }
  async listCompanyRenames(orgId: string, sinceIso: string): Promise<{ company_id: string; at: string }[]> {
    return this.audits.flatMap((a, i) => {
      const at = this.auditAt[i] ?? new Date(0).toISOString();
      return a.orgId === orgId && a.action === "COMPANY_RENAMED" && a.targetId && at >= sinceIso ? [{ company_id: a.targetId, at }] : [];
    }).sort((x, y) => y.at.localeCompare(x.at));
  }
  async listMembers(orgId: string): Promise<MemberRow[]> {
    return this.members.filter((m) => m.org_id === orgId && m.status !== "removed").map(({ user_id, roles, status }) => ({ user_id, roles, status }));
  }
  async emailsFor(userIds: string[]) {
    return Object.fromEntries(userIds.filter((u) => this.emails.has(u)).map((u) => [u, this.emails.get(u)!]));
  }
  async existsInAnyOrg(userId: string) {
    return this.members.some((m) => m.user_id === userId && m.status !== "removed");
  }
  async inviteMember(orgId: string, email: string, roles: Role[]) {
    const existing = [...this.emails.entries()].find(([, e]) => e === email)?.[0];
    if (existing && this.members.some((m) => m.user_id === existing && m.status !== "removed")) return "taken" as const;
    const userId = existing ?? this.id("0b0b0b0b");
    this.emails.set(userId, email);
    this.members = this.members.filter((m) => !(m.org_id === orgId && m.user_id === userId));
    this.members.push({ org_id: orgId, user_id: userId, roles, status: "invited" });
    return { userId };
  }
  async updateRoles(orgId: string, userId: string, roles: Role[]) {
    const m = this.members.find((x) => x.org_id === orgId && x.user_id === userId && x.status !== "removed");
    if (m) m.roles = roles;
  }
  async removeMember(orgId: string, userId: string) {
    const m = this.members.find((x) => x.org_id === orgId && x.user_id === userId);
    if (m) m.status = "removed";
  }
  async listIcpVersions(orgId: string): Promise<IcpRow[]> {
    return this.icps.filter((r) => r.org_id === orgId);
  }
  async listIcpVersionsForServer(orgId: string): Promise<IcpRow[]> {
    return this.icps.filter((r) => r.org_id === orgId);
  }
  async insertIcpVersion(orgId: string, version: number, criteria: IcpDraftInput, createdBy: string, extra?: IcpInsertExtra): Promise<InsertIcpResult> {
    if (this.stealNextVersions > 0) {
      this.stealNextVersions -= 1;
      this.icps.push({ org_id: orgId, id: this.id("0c0c0c0c"), version, criteria, source: "manual", evidence: [], created_by: "other", created_at: new Date().toISOString() });
    }
    if (this.icps.some((r) => r.org_id === orgId && r.version === version)) return { ok: false, reason: "version_taken" };
    const row = {
      org_id: orgId,
      id: this.id("0c0c0c0c"),
      version,
      criteria,
      source: extra?.source ?? "manual",
      evidence: extra?.evidence ?? [],
      ...(extra?.profile ? { profile: extra.profile } : {}),
      ...(extra?.analysis ? { analysis: extra.analysis } : {}),
      complete: extra?.complete ?? true,
      created_by: createdBy,
      created_at: new Date().toISOString(),
    };
    this.icps.push(row);
    return { ok: true, row };
  }
  /** The time each audit row was written (same index as `audits`), so the audit read has a time to filter on. */
  auditAt: string[] = [];
  async audit(event: AuditEvent) {
    this.audits.push(event);
    this.auditAt.push(new Date().toISOString());
  }

  // ---------- Milestone 2 ----------
  freemail = new Set<string>(["gmail.com", "yahoo.com", "outlook.com", "hotmail.com", "freemail.example"]);
  companies: (CompanyRow & { org_id: string; company_number: string | null })[] = [];
  contacts: (ContactRow & { org_id: string; company_id: string })[] = [];
  holds: { id: string; org_id: string; company_id: string; reason: HoldReason; note: string | null; placed_by: string | null; placed_at: string; prior_status: CompanyStatus; released_at: string | null; released_by: string | null }[] = [];
  importJobs: (ImportSummary & { org_id: string })[] = [];
  importRows: (ImportRow & { org_id: string; import_id: string })[] = [];
  lists: { org_id: string; kind: ListKind; id: string; type: "domain" | "email"; value: string; reason: string | null; added_at: string }[] = [];
  /** Test switch: the next insert of this many companies reports a unique-index conflict (a concurrent import won). */
  conflictOnDomains = new Set<string>();

  async loadGateSnapshot(orgId: string): Promise<GateSnapshot> {
    const pick = (k: ListKind) => this.lists.filter((l) => l.org_id === orgId && l.kind === k);
    return {
      companies: this.companies.filter((c) => c.org_id === orgId).map((c) => ({ id: c.id, name: c.name, domain: c.domain, companyNumber: c.company_number })),
      suppression: pick("suppression").map((l) => ({ type: l.type, value: l.value })),
      clients: pick("clients").map((l) => l.value),
      freemail: [...this.freemail],
    };
  }
  async createImportJob(orgId: string, input: { fileName: string; attestedBy: string; attestedAt: string }) {
    const id = this.id("0d0d0d0d");
    const created_at = new Date().toISOString();
    this.importJobs.push({ org_id: orgId, id, file_name: input.fileName, status: "processing", counts: countsZero(), attested_at: input.attestedAt, created_at });
    return { id, created_at };
  }
  async insertCompanies(orgId: string, items: NewCompany[]): Promise<InsertCompanyResult[]> {
    const out: InsertCompanyResult[] = [];
    for (const n of items) {
      if (this.conflictOnDomains.has(n.domain) || this.companies.some((c) => c.org_id === orgId && c.domain === n.domain)) {
        out.push({ ok: false, taken: "domain" });
        continue;
      }
      if (n.companyNumber && this.companies.some((c) => c.org_id === orgId && c.company_number === n.companyNumber)) {
        out.push({ ok: false, taken: "company_number" });
        continue;
      }
      this.companies.push({
        org_id: orgId, id: n.id, name: n.name, domain: n.domain, company_number: n.companyNumber, country: n.country, employees: n.employees, status: n.status,
        hold_reason: n.holdReason, possible_duplicate_of: n.possibleDuplicateOf, created_at: new Date().toISOString(), source_of_record: n.sourceOfRecord, collected_on: n.collectedOn, notes: n.notes,
      });
      if (n.contact) this.contacts.push({ org_id: orgId, company_id: n.id, id: this.id("0e0e0e0e"), role: n.contact.role, email: n.contact.email, email_status: n.contact.emailStatus });
      if (n.status === "ON_HOLD" && n.holdReason) {
        this.holds.push({ id: this.id("0f0f0f0f"), org_id: orgId, company_id: n.id, reason: n.holdReason, note: null, placed_by: n.placedBy, placed_at: new Date().toISOString(), prior_status: "IMPORTED", released_at: null, released_by: null });
      }
      out.push({ ok: true });
    }
    return out;
  }
  async findCompanyIdByKey(orgId: string, key: { domain?: string; companyNumber?: string }) {
    const c = this.companies.find((x) => x.org_id === orgId && ((key.domain && x.domain === key.domain) || (key.companyNumber && x.company_number === key.companyNumber)));
    return c?.id ?? null;
  }
  async insertImportRows(orgId: string, importId: string, rows: ImportRow[]) {
    for (const r of rows) this.importRows.push({ ...r, org_id: orgId, import_id: importId });
  }
  async finishImportJob(orgId: string, importId: string, status: "completed" | "failed", counts: ImportCounts) {
    const j = this.importJobs.find((x) => x.org_id === orgId && x.id === importId);
    if (j) Object.assign(j, { status, counts });
  }
  async listImports(orgId: string): Promise<ImportSummary[]> {
    return this.importJobs.filter((j) => j.org_id === orgId).map(stripOrg).reverse();
  }
  async getImport(orgId: string, importId: string) {
    const j = this.importJobs.find((x) => x.org_id === orgId && x.id === importId);
    return j ? stripOrg(j) : null;
  }
  async listImportRows(orgId: string, importId: string): Promise<ImportRow[]> {
    return this.importRows
      .filter((r) => r.org_id === orgId && r.import_id === importId)
      .sort((a, b) => a.row_number - b.row_number)
      .map(({ org_id: _o, import_id: _i, ...r }) => (void _o, void _i, r));
  }
  async listCompanies(orgId: string, f: CompanyListFilter) {
    const q = f.q?.toLowerCase();
    const all = this.companies
      .filter((c) => c.org_id === orgId && (!f.status || c.status === f.status) && (!q || c.name.toLowerCase().includes(q) || c.domain.includes(q)))
      .sort((a, b) => b.created_at.localeCompare(a.created_at) || a.name.localeCompare(b.name));
    return { rows: all.slice((f.page - 1) * f.pageSize, f.page * f.pageSize).map(stripCompany), total: all.length };
  }
  async getCompany(orgId: string, companyId: string) {
    const c = this.companies.find((x) => x.org_id === orgId && x.id === companyId);
    if (!c) return null;
    return { company: stripCompany(c), contacts: this.contacts.filter((k) => k.org_id === orgId && k.company_id === companyId).map(({ id, role, email, email_status }) => ({ id, role, email, email_status })) };
  }
  async existsInOtherOrg(kind: OtherOrgKind, id: string, orgId: string) {
    if (kind === "linkedin_contact") return this.linkedinContacts.some((c) => c.id === id && c.org_id !== orgId);
    if (kind === "linkedin_task") return this.linkedinTasks.some((t) => t.id === id && t.org_id !== orgId);
    if (kind === "companion_device") return this.companionDevices.some((d) => d.id === id && d.org_id !== orgId);
    if (kind === "reply") return this.replies.some((r) => r.id === id && r.org_id !== orgId);
    if (kind === "draft") return this.drafts.some((d) => d.id === id && d.org_id !== orgId);
    if (kind === "outreach") return this.outreachMessages.some((m) => m.id === id && m.org_id !== orgId);
    if (kind === "campaign") return this.campaigns.some((c) => c.id === id && c.org_id !== orgId);
    if (kind === "discovery_run") return this.discoveryRuns.some((r) => r.id === id && r.org_id !== orgId);
    if (kind === "offer") return this.offers.some((o) => o.id === id && o.org_id !== orgId);
    if (kind === "company") return this.companies.some((c) => c.id === id && c.org_id !== orgId);
    if (kind === "run") return this.runs.some((r) => r.id === id && r.org_id !== orgId);
    if (kind === "import") return this.importJobs.some((j) => j.id === id && j.org_id !== orgId);
    const k: ListKind = kind === "suppression" ? "suppression" : "clients";
    return this.lists.some((l) => l.id === id && l.kind === k && l.org_id !== orgId);
  }
  async listEntries(orgId: string, kind: ListKind): Promise<ListEntry[]> {
    return this.lists.filter((l) => l.org_id === orgId && l.kind === kind).map((l) => ({ id: l.id, type: l.type, value: l.value, reason: l.reason, added_at: l.added_at }));
  }
  async addEntries(orgId: string, kind: ListKind, entries: NewListEntry[], reason: string | null) {
    const added: NewListEntry[] = [];
    for (const e of entries) {
      if (this.lists.some((l) => l.org_id === orgId && l.kind === kind && l.type === e.type && l.value === e.value)) continue;
      this.lists.push({ org_id: orgId, kind, id: this.id("0a1a1a1a"), type: e.type, value: e.value, reason, added_at: new Date().toISOString() });
      added.push(e);
    }
    return added;
  }
  async removeEntry(orgId: string, kind: ListKind, id: string) {
    const n = this.lists.length;
    this.lists = this.lists.filter((l) => !(l.org_id === orgId && l.kind === kind && l.id === id));
    return this.lists.length < n;
  }
  async listContactEmails(orgId: string) {
    return this.contacts.filter((k) => k.org_id === orgId && k.email).map((k) => ({ companyId: k.company_id, email: k.email! }));
  }
  async companiesForSuppression(orgId: string) {
    return this.companies.filter((c) => c.org_id === orgId).map((c) => ({ id: c.id, domain: c.domain, status: c.status }));
  }
  async setCompaniesStatus(orgId: string, ids: string[], status: CompanyStatus) {
    for (const c of this.companies) if (c.org_id === orgId && ids.includes(c.id)) Object.assign(c, { status, hold_reason: null });
  }
  async placeHold(orgId: string, companyId: string, hold: { reason: HoldReason; note: string | null; placedBy: string; priorStatus: CompanyStatus }) {
    if (this.holds.some((h) => h.org_id === orgId && h.company_id === companyId && !h.released_at)) return false;
    const c = this.companies.find((x) => x.org_id === orgId && x.id === companyId);
    if (!c) return false;
    this.holds.push({ id: this.id("0f0f0f0f"), org_id: orgId, company_id: companyId, reason: hold.reason, note: hold.note, placed_by: hold.placedBy, placed_at: new Date().toISOString(), prior_status: hold.priorStatus, released_at: null, released_by: null });
    Object.assign(c, { status: "ON_HOLD", hold_reason: hold.reason });
    return true;
  }
  async releaseHold(orgId: string, companyId: string, releasedBy: string) {
    const h = this.holds.find((x) => x.org_id === orgId && x.company_id === companyId && !x.released_at);
    const c = this.companies.find((x) => x.org_id === orgId && x.id === companyId);
    if (!h || !c) return null;
    Object.assign(h, { released_at: new Date().toISOString(), released_by: releasedBy });
    Object.assign(c, { status: h.prior_status, hold_reason: null });
    return h.prior_status;
  }

  // ---------- Milestone 4d ----------
  offers: (OfferRow & { org_id: string })[] = [];
  selections: (OfferSelectionRow & { org_id: string })[] = [];

  async listOffers(orgId: string): Promise<OfferRow[]> {
    return this.offers.filter((o) => o.org_id === orgId).map(stripOrg);
  }
  async getOffer(orgId: string, offerId: string): Promise<OfferRow | null> {
    const o = this.offers.find((x) => x.org_id === orgId && x.id === offerId);
    return o ? stripOrg(o) : null;
  }
  async replaceOffers(orgId: string, icpVersion: number, kinds: OfferKind[], contents: { kind: OfferKind; content: OfferContent }[], createdBy: string | null): Promise<OfferRow[]> {
    this.offers = this.offers.filter((o) => !(o.org_id === orgId && o.icp_version === icpVersion && kinds.includes(o.kind)));
    const now = new Date().toISOString();
    const made = contents.filter((c) => kinds.includes(c.kind)).map((c) => ({ org_id: orgId, id: this.id("0d0d0d0d"), icp_version: icpVersion, kind: c.kind, content: c.content, status: "DRAFT" as const, created_by: createdBy, created_at: now, updated_at: now }));
    this.offers.push(...made);
    return made.map(stripOrg);
  }
  async updateOffer(orgId: string, offerId: string, content: OfferContent): Promise<OfferRow | null> {
    const o = this.offers.find((x) => x.org_id === orgId && x.id === offerId);
    if (!o) return null;
    o.content = content;
    o.status = "EDITED";
    o.updated_at = new Date().toISOString();
    return stripOrg(o);
  }
  async insertSelections(orgId: string, sels: { icpVersion: number; offerId: string; offerKind: OfferKind; selectedBy: string | null }[], at: string): Promise<void> {
    for (const sel of sels) this.selections.push({ org_id: orgId, id: this.id("0e0e0e0e"), icp_version: sel.icpVersion, offer_id: sel.offerId, offer_kind: sel.offerKind, selected_by: sel.selectedBy, selected_at: at });
  }
  async listSelections(orgId: string, icpVersion: number): Promise<OfferSelectionRow[]> {
    return this.selections.filter((s) => s.org_id === orgId && s.icp_version === icpVersion).map(stripOrg);
  }

  // ---------- Milestone 4b (lead discovery) ----------
  discoveryRuns: (DiscoveryRun & { org_id: string; created_by: string | null; finished_at?: string | null })[] = [];
  discoveryCandidates: (Candidate & { org_id: string })[] = [];

  async insertDiscoveryRun(orgId: string, run: { icpVersion: number; offerId: string; createdBy: string | null; signals: IcpSignal[] }): Promise<DiscoveryRun> {
    const row = { org_id: orgId, created_by: run.createdBy, id: this.id("0b0b0b0b"), icp_version: run.icpVersion, offer_id: run.offerId, status: "SEARCHING" as const, queries: [], signals: [...run.signals], counts: { raw: 0, not_a_company: 0, own_domain: 0, excluded: 0, no_quote: 0, duplicates_in_run: 0, shortlisted: 0 }, message: null, created_at: new Date().toISOString(), confirmed_at: null };
    this.discoveryRuns.push(row);
    return runOf(row);
  }
  async getLatestDiscoveryRun(orgId: string): Promise<DiscoveryRun | null> {
    const rows = this.discoveryRuns.filter((r) => r.org_id === orgId);
    const last = rows[rows.length - 1]; // insertion order is time order
    return last ? runOf(last) : null;
  }
  async getDiscoveryRun(orgId: string, runId: string): Promise<DiscoveryRun | null> {
    const r = this.discoveryRuns.find((x) => x.org_id === orgId && x.id === runId);
    return r ? runOf(r) : null;
  }
  async finishDiscoveryRun(orgId: string, runId: string, f: FinishedDiscovery): Promise<boolean> {
    const r = this.discoveryRuns.find((x) => x.org_id === orgId && x.id === runId);
    if (!r || r.status !== "SEARCHING") return false;
    for (const c of f.candidates) {
      this.discoveryCandidates.push({ ...c, org_id: orgId, id: this.id("0c0c0c0c"), run_id: runId, removed: false, gate_result: null, company_id: null, research_started: false });
    }
    Object.assign(r, { status: f.status, queries: f.queries, counts: f.counts, message: f.message, finished_at: new Date().toISOString() });
    return true;
  }
  async listCandidates(orgId: string, runId: string): Promise<Candidate[]> {
    return this.discoveryCandidates.filter((c) => c.org_id === orgId && c.run_id === runId).sort((a, b) => a.rank - b.rank).map(stripOrg);
  }
  async setCandidateRemoved(orgId: string, runId: string, candidateId: string, removed: boolean): Promise<Candidate | null> {
    const run = this.discoveryRuns.find((x) => x.org_id === orgId && x.id === runId);
    const c = this.discoveryCandidates.find((x) => x.org_id === orgId && x.run_id === runId && x.id === candidateId);
    if (!run || run.status !== "SHORTLISTED" || !c) return null;
    c.removed = removed;
    return stripOrg(c);
  }
  async updateCandidateFit(orgId: string, runId: string, candidateId: string, fit: FitItem[], removed: boolean): Promise<Candidate | null> {
    const run = this.discoveryRuns.find((x) => x.org_id === orgId && x.id === runId);
    const c = this.discoveryCandidates.find((x) => x.org_id === orgId && x.run_id === runId && x.id === candidateId);
    if (!run || run.status !== "SHORTLISTED" || !c) return null;
    Object.assign(c, { fit, removed });
    return stripOrg(c);
  }
  async saveLeadQualificationScore(orgId: string, runId: string, candidateId: string, score: number): Promise<void> {
    const candidate = this.discoveryCandidates.find((c) => c.org_id === orgId && c.run_id === runId && c.id === candidateId);
    if (candidate && candidate.lya_qualification_score == null) candidate.lya_qualification_score = score;
  }
  async saveLyaEvidenceComparison(orgId: string, runId: string, candidateId: string, result: NonNullable<Candidate["lya_evidence_comparison"]>): Promise<void> {
    const candidate = this.discoveryCandidates.find((c) => c.org_id === orgId && c.run_id === runId && c.id === candidateId);
    if (candidate && candidate.lya_evidence_comparison == null) candidate.lya_evidence_comparison = result;
  }
  async claimDiscoveryConfirm(orgId: string, runId: string): Promise<boolean> {
    const r = this.discoveryRuns.find((x) => x.org_id === orgId && x.id === runId);
    if (!r || r.status !== "SHORTLISTED") return false;
    Object.assign(r, { status: "CONFIRMED", confirmed_at: new Date().toISOString() });
    return true;
  }
  async recordCandidateOutcome(orgId: string, candidateId: string, o: CandidateOutcome): Promise<void> {
    const c = this.discoveryCandidates.find((x) => x.org_id === orgId && x.id === candidateId);
    if (c) Object.assign(c, { gate_result: o.gateResult, company_id: o.companyId, research_started: o.researchStarted });
  }

  // ---------- Milestone 3 ----------
  runs: (RunRow & { org_id: string })[] = [];
  runLog: (RunLogRow & { org_id: string; run_id: string })[] = [];
  usage = new Map<string, number>();
  caps = new Map<string, Partial<Record<string, number>>>();
  /** Runs handed to the production queue (test record). */
  enqueued: { orgId: string; runId: string }[] = [];
  /** Test switch: the production enqueue fails with this error. */
  enqueueError: Error | null = null;
  private logSeq = 0;

  async latestIcp(orgId: string) {
    const rows = this.icps.filter((r) => r.org_id === orgId && r.complete !== false).sort((a, b) => b.version - a.version);
    if (!rows[0]) return null;
    const parsed = IcpInput.safeParse(rows[0].criteria);
    return parsed.success ? { version: rows[0].version, criteria: parsed.data } : null;
  }
  async getRunCompany(orgId: string, companyId: string): Promise<RunCompany | null> {
    const c = this.companies.find((x) => x.org_id === orgId && x.id === companyId);
    return c ? { id: c.id, name: c.name, domain: c.domain, country: c.country, employees: c.employees, status: c.status } : null;
  }
  async renameCompany(orgId: string, companyId: string, name: string): Promise<void> {
    const c = this.companies.find((x) => x.org_id === orgId && x.id === companyId);
    if (c) c.name = name;
  }
  async getOrgCaps(orgId: string) {
    return readCaps(this.caps.get(orgId) ?? {});
  }
  async getUsage(orgId: string, period: string, metric: "research_runs" | "drafts") {
    return this.usage.get(`${orgId}|${period}|${metric}`) ?? 0;
  }
  async incrementUsage(orgId: string, period: string, metric: "research_runs" | "drafts") {
    const k = `${orgId}|${period}|${metric}`;
    const n = (this.usage.get(k) ?? 0) + 1;
    this.usage.set(k, n);
    return n;
  }
  async insertRun(orgId: string, companyId: string, message: string): Promise<InsertRunResult> {
    if (this.runs.some((r) => r.company_id === companyId && isActiveRunStatus(r.status))) return { ok: false, reason: "active_exists" };
    const run = { org_id: orgId, id: this.id("0b1b1b1b"), company_id: companyId, status: "QUEUED" as RunStatus, message, pages_fetched: 0, attempts: 0, cancel_requested: false, partial: false, started_at: null, ended_at: null, created_at: new Date().toISOString() };
    this.runs.push(run);
    return { ok: true, run: stripOrg(run) };
  }
  private run(orgId: string, runId: string) {
    return this.runs.find((r) => r.org_id === orgId && r.id === runId);
  }
  async getRun(orgId: string, runId: string) {
    const r = this.run(orgId, runId);
    return r ? stripOrg(r) : null;
  }
  async getActiveRun(orgId: string, companyId: string) {
    const r = this.runs.find((x) => x.org_id === orgId && x.company_id === companyId && isActiveRunStatus(x.status));
    return r ? stripOrg(r) : null;
  }
  async getLatestRun(orgId: string, companyId: string) {
    const rows = this.runs.filter((x) => x.org_id === orgId && x.company_id === companyId);
    const r = rows[rows.length - 1];
    return r ? stripOrg(r) : null;
  }
  async listRunLog(orgId: string, runId: string, limit: number): Promise<RunLogRow[]> {
    return this.runLog
      .filter((l) => l.org_id === orgId && l.run_id === runId)
      .slice(0, limit)
      .map(({ org_id: _o, run_id: _r, ...l }) => (void _o, void _r, l));
  }
  async appendRunLog(orgId: string, runId: string, e: RunLogInput) {
    if (!this.run(orgId, runId)) throw new Error("run not found");
    this.logSeq += 1;
    this.runLog.push({ org_id: orgId, run_id: runId, id: this.logSeq, at: new Date().toISOString(), event: e.event, url: e.url ?? null, http_status: e.http_status ?? null, robots_decision: e.robots_decision ?? null, details: e.details ?? {} });
  }
  async claimRun(orgId: string, runId: string) {
    const r = this.run(orgId, runId);
    if (!r || r.status !== "QUEUED") return null;
    Object.assign(r, { status: "RESEARCHING", attempts: r.attempts + 1, started_at: r.started_at ?? new Date().toISOString(), message: "Reading the company's website" });
    return stripOrg(r);
  }
  async requestRunCancel(orgId: string, runId: string) {
    const r = this.run(orgId, runId);
    if (!r || !isActiveRunStatus(r.status)) return false;
    r.cancel_requested = true;
    return true;
  }
  async cancelQueuedRun(orgId: string, runId: string, message: string) {
    const r = this.run(orgId, runId);
    if (!r || r.status !== "QUEUED") return false;
    Object.assign(r, { status: "CANCELLED", cancel_requested: true, ended_at: new Date().toISOString(), message });
    return true;
  }
  async finishRun(orgId: string, runId: string, f: { status: RunStatus; pagesFetched: number; message: string; partial: boolean }) {
    const r = this.run(orgId, runId);
    if (!r || r.status !== "RESEARCHING") return false;
    Object.assign(r, { status: f.status, pages_fetched: f.pagesFetched, message: f.message, partial: f.partial, ended_at: new Date().toISOString() });
    return true;
  }
  async requeueRun(orgId: string, runId: string, message: string) {
    const r = this.run(orgId, runId);
    if (!r || r.status !== "RESEARCHING") return false;
    Object.assign(r, { status: "QUEUED", message });
    return true;
  }
  async retryRun(orgId: string, runId: string, message: string) {
    const r = this.run(orgId, runId);
    if (!r || r.status !== "FAILED") return "not_failed" as const;
    if (this.runs.some((x) => x.company_id === r.company_id && isActiveRunStatus(x.status))) return "active_exists" as const;
    Object.assign(r, { status: "QUEUED", message, cancel_requested: false, ended_at: null });
    return "ok" as const;
  }
  async setCompanyStatus(orgId: string, companyId: string, status: CompanyStatus) {
    const c = this.companies.find((x) => x.org_id === orgId && x.id === companyId);
    if (c) Object.assign(c, { status });
  }
  async enqueueRun(orgId: string, runId: string) {
    if (this.enqueueError) throw this.enqueueError;
    this.enqueued.push({ orgId, runId });
  }

  // ---------- Milestone 4 ----------
  findings: (StoredFinding & { org_id: string; company_id: string; run_id: string })[] = [];
  scores: (StoredScore & { org_id: string; company_id: string })[] = [];
  injectionRuns = new Set<string>();

  async loadEvidence(orgId: string, companyId: string): Promise<CompanyEvidence> {
    const mine = this.findings.filter((f) => f.org_id === orgId && f.company_id === companyId);
    const runId = mine[0]?.run_id ?? null;
    return {
      runId,
      injectionFlagged: runId !== null && this.injectionRuns.has(runId),
      rows: mine.map(({ org_id: _o, company_id: _c, run_id: _r, ...f }) => (void _o, void _c, void _r, { ...f })),
    };
  }
  async replaceFindings(orgId: string, companyId: string, runId: string, findings: Finding[], injectionFlagged: boolean) {
    const run = this.run(orgId, runId);
    if (!run || run.company_id !== companyId) throw new Error("run does not belong to this organization and company");
    this.findings = this.findings.filter((f) => !(f.org_id === orgId && f.company_id === companyId));
    for (const f of findings) this.findings.push({ ...f, resolution: null, org_id: orgId, company_id: companyId, run_id: runId });
    if (injectionFlagged) this.injectionRuns.add(runId);
    else this.injectionRuns.delete(runId);
  }
  async getScore(orgId: string, companyId: string): Promise<StoredScore | null> {
    const s = this.scores.find((x) => x.org_id === orgId && x.company_id === companyId);
    if (!s) return null;
    const { org_id: _o, company_id: _c, ...rest } = s;
    void _o;
    void _c;
    return rest;
  }
  async saveScore(orgId: string, companyId: string, runId: string | null, outcome: ScoringOutcome, icpVersion: number) {
    const cols = scoreColumnsFor(outcome, icpVersion);
    this.scores = this.scores.filter((x) => !(x.org_id === orgId && x.company_id === companyId));
    this.scores.push({ org_id: orgId, company_id: companyId, run_id: runId, ...cols, created_at: new Date().toISOString() });
  }
  async applyResolution(orgId: string, companyId: string, chosenId: string, rejectedIds: string[]) {
    let n = 0;
    for (const f of this.findings) {
      if (f.org_id !== orgId || f.company_id !== companyId || f.label !== "CONFLICTING" || f.resolution !== null) continue;
      if (f.id === chosenId) f.resolution = "CHOSEN";
      else if (rejectedIds.includes(f.id)) f.resolution = "REJECTED";
      else continue;
      n += 1;
    }
    return n;
  }
  async setResolvedRunStatus(orgId: string, runId: string, status: RunStatus, message: string) {
    const r = this.run(orgId, runId);
    if (!r || r.status !== "NEEDS_RESOLUTION") return false;
    Object.assign(r, { status, message });
    return true;
  }

  // ---------- CR-008 public mentions ----------
  mentionRows: (StoredMention & { org_id: string })[] = [];
  socialLinkRows: (SocialLink & { org_id: string; company_id: string; run_id: string })[] = [];
  async replaceMentions(orgId: string, companyId: string, runId: string, data: MentionsToSave) {
    const run = this.run(orgId, runId);
    if (!run || run.company_id !== companyId) throw new Error("run does not belong to this organization and company");
    this.mentionRows = this.mentionRows.filter((m) => !(m.org_id === orgId && m.run_id === runId));
    this.socialLinkRows = this.socialLinkRows.filter((l) => !(l.org_id === orgId && l.run_id === runId));
    data.mentions.forEach((m, i) => this.mentionRows.push({ ...m, id: this.id("0c1c1c1c"), org_id: orgId, company_id: companyId, run_id: runId, rank: i }));
    for (const l of data.social_links) this.socialLinkRows.push({ ...l, org_id: orgId, company_id: companyId, run_id: runId });
  }
  async loadMentions(orgId: string, companyId: string): Promise<MentionsSnapshot> {
    const finished = this.runs.filter((r) => r.org_id === orgId && r.company_id === companyId && !isActiveRunStatus(r.status));
    const run = finished[finished.length - 1];
    if (!run) return { runId: null, links: [], mentions: [], stepCode: null };
    const line = [...this.runLog].reverse().find((l) => l.org_id === orgId && l.run_id === run.id && l.event === "mentions");
    const code = line?.details && typeof line.details.code === "string" ? line.details.code : null;
    return {
      runId: run.id,
      links: this.socialLinkRows.filter((l) => l.org_id === orgId && l.run_id === run.id).map(({ platform, url, found_on }) => ({ platform, url, found_on })),
      mentions: this.mentionRows.filter((m) => m.org_id === orgId && m.run_id === run.id).map(({ org_id: _o, ...m }) => (void _o, m)),
      stepCode: code,
    };
  }

  // ---------- CR-012 dashboard (dashboard-store.ts) ----------
  async loadActivitySources(orgId: string, sinceIso: string, untilIso: string) {
    return fakeActivitySources(this, orgId, sinceIso, untilIso);
  }
  async loadDashboardCounts(orgId: string) {
    return fakeDashboardCounts(this, orgId);
  }
  // ---------- CR-012 notifications (logic in notifications-store.ts, over the tables above) ----------
  notificationCursors: NotificationCursorRow[] = [];
  notificationReads: NotificationReadRow[] = [];
  private notifications = createFakeNotificationsMethods(this);
  loadNotificationSources: Store["loadNotificationSources"] = (...a) => this.notifications.loadNotificationSources(...a);
  loadNotificationReadState: Store["loadNotificationReadState"] = (...a) => this.notifications.loadNotificationReadState(...a);
  saveNotificationReads: Store["saveNotificationReads"] = (...a) => this.notifications.saveNotificationReads(...a);
  advanceNotificationCursor: Store["advanceNotificationCursor"] = (...a) => this.notifications.advanceNotificationCursor(...a);
  notificationRowsInOtherOrg: Store["notificationRowsInOtherOrg"] = (...a) => this.notifications.notificationRowsInOtherOrg(...a);
  // ---------- CR-012 decision 15 (held list: who placed each open hold) ----------
  async listOpenHolds(orgId: string, companyIds: string[]): Promise<OpenHoldRow[]> {
    return this.holds
      .filter((h) => h.org_id === orgId && companyIds.includes(h.company_id) && !h.released_at)
      .map(({ company_id, reason, placed_by, placed_at }) => ({ company_id, reason, placed_by, placed_at }));
  }
  // ---------- CR-012 AI box (insights-store.ts) ----------
  async insightCounts(orgId: string, windows: InsightWindows) {
    return fakeInsightCounts(this, orgId, windows);
  }

  // ---------- Milestone 5 drafts (draft-store.ts, over the tables above) ----------
  drafts: (DraftRow & { org_id: string })[] = [];
  /** Test clock for `created_at` of drafts: strictly increasing, so "oldest first" is deterministic. A test may set `draftNow` to pin the next value. */
  draftNow: string | null = null;
  private draftTick = 0;
  draftClock(): string {
    if (this.draftNow) return this.draftNow;
    this.draftTick += 1;
    return new Date(Date.UTC(2026, 11, 10, 8, 0, 0) + this.draftTick * 1000).toISOString();
  }
  private draftMethods = createFakeDraftMethods(this);
  insertDraft: Store["insertDraft"] = (...a) => this.draftMethods.insertDraft(...a);
  getDraft: Store["getDraft"] = (...a) => this.draftMethods.getDraft(...a);
  listCompanyDrafts: Store["listCompanyDrafts"] = (...a) => this.draftMethods.listCompanyDrafts(...a);
  listCompanyDraftChains: Store["listCompanyDraftChains"] = (...a) => this.draftMethods.listCompanyDraftChains(...a);
  listDraftHeads: Store["listDraftHeads"] = (...a) => this.draftMethods.listDraftHeads(...a);
  listDraftsInState: Store["listDraftsInState"] = (...a) => this.draftMethods.listDraftsInState(...a);
  listDraftsOfCompanies: Store["listDraftsOfCompanies"] = (...a) => this.draftMethods.listDraftsOfCompanies(...a);
  transitionDraft: Store["transitionDraft"] = (...a) => this.draftMethods.transitionDraft(...a);
  createEditedVersion: Store["createEditedVersion"] = (...a) => this.draftMethods.createEditedVersion(...a);
  exportDrafts: Store["exportDrafts"] = (...a) => this.draftMethods.exportDrafts(...a);
  getDraftCompanies: Store["getDraftCompanies"] = (...a) => this.draftMethods.getDraftCompanies(...a);
  getDraftResearchSignals: Store["getDraftResearchSignals"] = (...a) => this.draftMethods.getDraftResearchSignals(...a);
  getDraftScoreSummaries: Store["getDraftScoreSummaries"] = (...a) => this.draftMethods.getDraftScoreSummaries(...a);

  // ---------- CR-014 persona scores (persona-store.ts) ----------
  personaScores: (PersonaScoreRow & { org_id: string })[] = [];
  /** `created_at` of persona attempts: the real time (the stale-pending rule compares it with the service clock, which a test may move forward with `setPersonaClock`). */
  personaClock(): string {
    return new Date().toISOString();
  }
  private personaMethods = createFakePersonaMethods(this);
  insertPersonaAttempt: Store["insertPersonaAttempt"] = (...a) => this.personaMethods.insertPersonaAttempt(...a);
  listPersonaAttempts: Store["listPersonaAttempts"] = (...a) => this.personaMethods.listPersonaAttempts(...a);
  getPersonaAttemptByTask: Store["getPersonaAttemptByTask"] = (...a) => this.personaMethods.getPersonaAttemptByTask(...a);
  getPersonaAttempt: Store["getPersonaAttempt"] = (...a) => this.personaMethods.getPersonaAttempt(...a);
  setPersonaAttemptTask: Store["setPersonaAttemptTask"] = (...a) => this.personaMethods.setPersonaAttemptTask(...a);
  finishPersonaAttempt: Store["finishPersonaAttempt"] = (...a) => this.personaMethods.finishPersonaAttempt(...a);

  // ---------- CR-015 outreach messages (outreach-store.ts) ----------
  outreachMessages: StoredOutreachRow[] = [];
  /** Test clock for `created_at` of outreach messages: strictly increasing, so "newest first" within a day is deterministic. */
  private outreachTick = 0;
  outreachClock(): string {
    this.outreachTick += 1;
    return new Date(Date.UTC(2026, 11, 15, 8, 0, 0) + this.outreachTick * 1000).toISOString();
  }
  private outreachMethods = createFakeOutreachMethods(this);
  insertOutreach: Store["insertOutreach"] = (...a) => this.outreachMethods.insertOutreach(...a);
  getOutreach: Store["getOutreach"] = (...a) => this.outreachMethods.getOutreach(...a);
  getOutreachByDraft: Store["getOutreachByDraft"] = (...a) => this.outreachMethods.getOutreachByDraft(...a);
  listOutreach: Store["listOutreach"] = (...a) => this.outreachMethods.listOutreach(...a);
  listCompanyOutreach: Store["listCompanyOutreach"] = (...a) => this.outreachMethods.listCompanyOutreach(...a);
  countOutreach: Store["countOutreach"] = (...a) => this.outreachMethods.countOutreach(...a);
  updateOutreach: Store["updateOutreach"] = (...a) => this.outreachMethods.updateOutreach(...a);
  outreachCounters: Store["outreachCounters"] = (...a) => this.outreachMethods.outreachCounters(...a);

  // ---------- CR-015 phase C campaigns (campaign-store.ts) ----------
  campaigns: StoredCampaign[] = [];
  campaignCompanies: StoredCampaignCompany[] = [];
  /** Test clock for `created_at`, `added_at` and `archived_at` of campaigns: strictly increasing, so "newest first" is deterministic. */
  private campaignTick = 0;
  campaignClock(): string {
    this.campaignTick += 1;
    return new Date(Date.UTC(2026, 11, 15, 9, 0, 0) + this.campaignTick * 1000).toISOString();
  }
  private campaignMethods = createFakeCampaignMethods(this);
  insertCampaign: Store["insertCampaign"] = (...a) => this.campaignMethods.insertCampaign(...a);
  getCampaign: Store["getCampaign"] = (...a) => this.campaignMethods.getCampaign(...a);
  getCampaigns: Store["getCampaigns"] = (...a) => this.campaignMethods.getCampaigns(...a);
  listCampaigns: Store["listCampaigns"] = (...a) => this.campaignMethods.listCampaigns(...a);
  countCampaigns: Store["countCampaigns"] = (...a) => this.campaignMethods.countCampaigns(...a);
  updateCampaign: Store["updateCampaign"] = (...a) => this.campaignMethods.updateCampaign(...a);
  listCampaignMembers: Store["listCampaignMembers"] = (...a) => this.campaignMethods.listCampaignMembers(...a);
  getCampaignMemberIds: Store["getCampaignMemberIds"] = (...a) => this.campaignMethods.getCampaignMemberIds(...a);
  getActiveCampaignIds: Store["getActiveCampaignIds"] = (...a) => this.campaignMethods.getActiveCampaignIds(...a);
  addCampaignCompanies: Store["addCampaignCompanies"] = (...a) => this.campaignMethods.addCampaignCompanies(...a);
  removeCampaignCompany: Store["removeCampaignCompany"] = (...a) => this.campaignMethods.removeCampaignCompany(...a);
  listCampaignMessages: Store["listCampaignMessages"] = (...a) => this.campaignMethods.listCampaignMessages(...a);
  listCompanyDraftStates: Store["listCompanyDraftStates"] = (...a) => this.campaignMethods.listCompanyDraftStates(...a);
  getCampaignCompanyInfos: Store["getCampaignCompanyInfos"] = (...a) => this.campaignMethods.getCampaignCompanyInfos(...a);

  // ---------- CR-016 phase E1 LinkedIn companion (linkedin-store.ts) ----------
  linkedinSettings: StoredSettings[] = [];
  linkedinContacts: StoredContact[] = [];
  linkedinTasks: StoredTask[] = [];
  companionDevices: StoredDevice[] = [];
  companionPairings: StoredPairing[] = [];
  /** The times (ms) of wrong pairing codes: the lock-out counts them (the table `companion_pairing_failures`). */
  pairingFailures: number[] = [];
  /** Test clock for `created_at` of contacts: strictly increasing, so "oldest first" is deterministic. */
  private linkedinTick = 0;
  linkedinClock(): string {
    this.linkedinTick += 1;
    return new Date(Date.UTC(2026, 11, 15, 7, 0, 0) + this.linkedinTick * 1000).toISOString();
  }
  private linkedinMethods = createFakeLinkedinMethods(this);
  getLinkedinSettings: Store["getLinkedinSettings"] = (...a) => this.linkedinMethods.getLinkedinSettings(...a);
  saveLinkedinSettings: Store["saveLinkedinSettings"] = (...a) => this.linkedinMethods.saveLinkedinSettings(...a);
  setLinkedinPause: Store["setLinkedinPause"] = (...a) => this.linkedinMethods.setLinkedinPause(...a);
  pauseLinkedinIfRunning: Store["pauseLinkedinIfRunning"] = (...a) => this.linkedinMethods.pauseLinkedinIfRunning(...a);
  setLinkedinKillSwitch: Store["setLinkedinKillSwitch"] = (...a) => this.linkedinMethods.setLinkedinKillSwitch(...a);
  insertPairing: Store["insertPairing"] = (...a) => this.linkedinMethods.insertPairing(...a);
  completePairing: Store["completePairing"] = (...a) => this.linkedinMethods.completePairing(...a);
  listDevices: Store["listDevices"] = (...a) => this.linkedinMethods.listDevices(...a);
  getDevice: Store["getDevice"] = (...a) => this.linkedinMethods.getDevice(...a);
  revokeDevice: Store["revokeDevice"] = (...a) => this.linkedinMethods.revokeDevice(...a);
  findDeviceByTokenHash: Store["findDeviceByTokenHash"] = (...a) => this.linkedinMethods.findDeviceByTokenHash(...a);
  touchDevice: Store["touchDevice"] = (...a) => this.linkedinMethods.touchDevice(...a);
  countActiveDevices: Store["countActiveDevices"] = (...a) => this.linkedinMethods.countActiveDevices(...a);
  listContacts: Store["listContacts"] = (...a) => this.linkedinMethods.listContacts(...a);
  getContact: Store["getContact"] = (...a) => this.linkedinMethods.getContact(...a);
  getContacts: Store["getContacts"] = (...a) => this.linkedinMethods.getContacts(...a);
  insertContact: Store["insertContact"] = (...a) => this.linkedinMethods.insertContact(...a);
  updateContact: Store["updateContact"] = (...a) => this.linkedinMethods.updateContact(...a);
  moveConnection: Store["moveConnection"] = (...a) => this.linkedinMethods.moveConnection(...a);
  resetConnection: Store["resetConnection"] = (...a) => this.linkedinMethods.resetConnection(...a);
  deleteContact: Store["deleteContact"] = (...a) => this.linkedinMethods.deleteContact(...a);
  listContactsInStates: Store["listContactsInStates"] = (...a) => this.linkedinMethods.listContactsInStates(...a);
  contactCounts: Store["contactCounts"] = (...a) => this.linkedinMethods.contactCounts(...a);
  markReplyChecked: Store["markReplyChecked"] = (...a) => this.linkedinMethods.markReplyChecked(...a);
  insertTask: Store["insertTask"] = (...a) => this.linkedinMethods.insertTask(...a);
  getTask: Store["getTask"] = (...a) => this.linkedinMethods.getTask(...a);
  listTasks: Store["listTasks"] = (...a) => this.linkedinMethods.listTasks(...a);
  listTasksInStates: Store["listTasksInStates"] = (...a) => this.linkedinMethods.listTasksInStates(...a);
  listTasksOfContact: Store["listTasksOfContact"] = (...a) => this.linkedinMethods.listTasksOfContact(...a);
  listFindTasksOfCompanies: Store["listFindTasksOfCompanies"] = (...a) => this.linkedinMethods.listFindTasksOfCompanies(...a);
  listRecentFindTasks: Store["listRecentFindTasks"] = (...a) => this.linkedinMethods.listRecentFindTasks(...a);
  listTasksOfDraft: Store["listTasksOfDraft"] = (...a) => this.linkedinMethods.listTasksOfDraft(...a);
  getClaimedTaskOfDevice: Store["getClaimedTaskOfDevice"] = (...a) => this.linkedinMethods.getClaimedTaskOfDevice(...a);
  transitionTask: Store["transitionTask"] = (...a) => this.linkedinMethods.transitionTask(...a);
  claimTask: Store["claimTask"] = (...a) => this.linkedinMethods.claimTask(...a);
  listClaimEvents: Store["listClaimEvents"] = (...a) => this.linkedinMethods.listClaimEvents(...a);
  taskCounts: Store["taskCounts"] = (...a) => this.linkedinMethods.taskCounts(...a);
  recentWorkedStates: Store["recentWorkedStates"] = (...a) => this.linkedinMethods.recentWorkedStates(...a);
  linkedinHomeCounts: Store["linkedinHomeCounts"] = (...a) => this.linkedinMethods.linkedinHomeCounts(...a);
  revokeDevicesPairedBy: Store["revokeDevicesPairedBy"] = (...a) => this.linkedinMethods.revokeDevicesPairedBy(...a);
  expirePairingsCreatedBy: Store["expirePairingsCreatedBy"] = (...a) => this.linkedinMethods.expirePairingsCreatedBy(...a);
  listTasksQueuedBy: Store["listTasksQueuedBy"] = (...a) => this.linkedinMethods.listTasksQueuedBy(...a);

  // ---------- Milestone 6 caps and usage (usage-store.ts) ----------
  // ---------- Milestone 6: cancellation (org-cancel-store.ts) and the audit read (audit-read-store.ts) ----------
  orgCancel = new Map<string, OrgCancellationRow>();
  private orgCancelMethods = createFakeOrgCancelMethods(this);
  getOrgCancellation: Store["getOrgCancellation"] = (...a) => this.orgCancelMethods.getOrgCancellation(...a);
  markOrgCancelled: Store["markOrgCancelled"] = (...a) => this.orgCancelMethods.markOrgCancelled(...a);
  clearOrgCancel: Store["clearOrgCancel"] = (...a) => this.orgCancelMethods.clearOrgCancel(...a);
  listUnclaimedTasks: Store["listUnclaimedTasks"] = (...a) => this.orgCancelMethods.listUnclaimedTasks(...a);
  private auditReadMethods = createFakeAuditReadMethods(this);
  listAuditEvents: Store["listAuditEvents"] = (...a) => this.auditReadMethods.listAuditEvents(...a);
  // ---------- Milestone 6: privacy, erase and retention (privacy-store.ts) ----------
  private privacyMethods = createFakePrivacyMethods(this);
  getContactForErase: Store["getContactForErase"] = (...a) => this.privacyMethods.getContactForErase(...a);
  eraseContactRows: Store["eraseContactRows"] = (...a) => this.privacyMethods.eraseContactRows(...a);
  retentionDeleteFindings: Store["retentionDeleteFindings"] = (...a) => this.privacyMethods.retentionDeleteFindings(...a);
  retentionDeleteDrafts: Store["retentionDeleteDrafts"] = (...a) => this.privacyMethods.retentionDeleteDrafts(...a);
  retentionDeleteRunLogs: Store["retentionDeleteRunLogs"] = (...a) => this.privacyMethods.retentionDeleteRunLogs(...a);
  retentionDeleteTasks: Store["retentionDeleteTasks"] = (...a) => this.privacyMethods.retentionDeleteTasks(...a);
  retentionDeleteContacts: Store["retentionDeleteContacts"] = (...a) => this.privacyMethods.retentionDeleteContacts(...a);
  listOrgsDueForDeletion: Store["listOrgsDueForDeletion"] = (...a) => this.privacyMethods.listOrgsDueForDeletion(...a);
  deleteOrgCompaniesBatch: Store["deleteOrgCompaniesBatch"] = (...a) => this.privacyMethods.deleteOrgCompaniesBatch(...a);
  hasDeletionRecord: Store["hasDeletionRecord"] = (...a) => this.privacyMethods.hasDeletionRecord(...a);
  deleteOrganizationIfDue: Store["deleteOrganizationIfDue"] = (...a) => this.privacyMethods.deleteOrganizationIfDue(...a);
  private usageMethods = createFakeUsageMethods(this);
  readOrgCapsJson: Store["readOrgCapsJson"] = (...a) => this.usageMethods.readOrgCapsJson(...a);
  countCompaniesOf: Store["countCompaniesOf"] = (...a) => this.usageMethods.countCompaniesOf(...a);
  hasCapRefusalOn: Store["hasCapRefusalOn"] = (...a) => this.usageMethods.hasCapRefusalOn(...a);

  // ---------- CR-018 phases F3/F4 replies (reply-store.ts) ----------
  replies: ReplyRow[] = [];
  private replyMethods = createFakeReplyMethods(this);
  insertReplies: Store["insertReplies"] = (...a) => this.replyMethods.insertReplies(...a);
  getReply: Store["getReply"] = (...a) => this.replyMethods.getReply(...a);
  listReplies: Store["listReplies"] = (...a) => this.replyMethods.listReplies(...a);
  listRepliesByState: Store["listRepliesByState"] = (...a) => this.replyMethods.listRepliesByState(...a);
  listRepliesForContact: Store["listRepliesForContact"] = (...a) => this.replyMethods.listRepliesForContact(...a);
  updateReply: Store["updateReply"] = (...a) => this.replyMethods.updateReply(...a);
  countRepliesByState: Store["countRepliesByState"] = (...a) => this.replyMethods.countRepliesByState(...a);
  purgeExpiredReplies: Store["purgeExpiredReplies"] = (...a) => this.replyMethods.purgeExpiredReplies(...a);
  closeThread: Store["closeThread"] = (...a) => this.replyMethods.closeThread(...a);
  markContactDoNotContact: Store["markContactDoNotContact"] = (...a) => this.replyMethods.markContactDoNotContact(...a);
  extendReplyRetention: Store["extendReplyRetention"] = (...a) => this.replyMethods.extendReplyRetention(...a);
  listReplyCheckCandidates: Store["listReplyCheckCandidates"] = (...a) => this.replyMethods.listReplyCheckCandidates(...a);
  suppressCompanyAsSystem: Store["suppressCompanyAsSystem"] = (...a) => this.replyMethods.suppressCompanyAsSystem(...a);

  // ---------- CR-018 phase F1 Autopilot (autopilot-store.ts) ----------
  autopilotSettings: AutopilotSettingsRow[] = [];
  autopilotDecisions: AutopilotDecisionRow[] = [];
  /** key: `orgId|day|metric` (the table `autopilot_counters`; `takeAutopilot` adds one only while the new number is within the limit). */
  autopilotCounters = new Map<string, number>();
  private autopilotMethods = createFakeAutopilotMethods(this);
  getAutopilotSettings: Store["getAutopilotSettings"] = (...a) => this.autopilotMethods.getAutopilotSettings(...a);
  saveAutopilotSettings: Store["saveAutopilotSettings"] = (...a) => this.autopilotMethods.saveAutopilotSettings(...a);
  setAutopilotPause: Store["setAutopilotPause"] = (...a) => this.autopilotMethods.setAutopilotPause(...a);
  listActiveAutopilotOrgs: Store["listActiveAutopilotOrgs"] = (...a) => this.autopilotMethods.listActiveAutopilotOrgs(...a);
  claimAutopilotTick: Store["claimAutopilotTick"] = (...a) => this.autopilotMethods.claimAutopilotTick(...a);
  renewAutopilotTick: Store["renewAutopilotTick"] = (...a) => this.autopilotMethods.renewAutopilotTick(...a);
  releaseAutopilotTick: Store["releaseAutopilotTick"] = (...a) => this.autopilotMethods.releaseAutopilotTick(...a);
  takeAutopilot: Store["takeAutopilot"] = (...a) => this.autopilotMethods.takeAutopilot(...a);
  readAutopilotDay: Store["readAutopilotDay"] = (...a) => this.autopilotMethods.readAutopilotDay(...a);
  saveAutopilotDecision: Store["saveAutopilotDecision"] = (...a) => this.autopilotMethods.saveAutopilotDecision(...a);
  getAutopilotDecisions: Store["getAutopilotDecisions"] = (...a) => this.autopilotMethods.getAutopilotDecisions(...a);
  listHeldDecisions: Store["listHeldDecisions"] = (...a) => this.autopilotMethods.listHeldDecisions(...a);
  listAutopilotWork: Store["listAutopilotWork"] = (...a) => this.autopilotMethods.listAutopilotWork(...a);
}

function countsZero(): ImportCounts {
  return { total: 0, accepted: 0, rejected_invalid: 0, duplicate: 0, suppressed: 0, blocked_existing_client: 0, on_hold: 0 };
}
function stripOrg<T extends { org_id: string }>(x: T): Omit<T, "org_id"> {
  const { org_id: _o, ...rest } = x;
  void _o;
  return rest;
}
function runOf(r: DiscoveryRun & { org_id: string; created_by: string | null; finished_at?: string | null }): DiscoveryRun {
  const { org_id: _o, created_by: _c, finished_at: _f, ...rest } = r;
  void _o;
  void _c;
  void _f;
  return { ...rest };
}
function stripCompany(c: CompanyRow & { org_id: string; company_number: string | null }): CompanyRow {
  const { org_id: _o, company_number: _n, ...rest } = c;
  void _o;
  void _n;
  return rest;
}

export function fakeDeps(store: FakeStore, user: AuthUser | null): Deps {
  return { store, currentUser: async () => user };
}
