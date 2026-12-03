"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import type { CompanyDetail } from "@/lib/contracts/company";
import { FINAL_BLOCKING_STATUSES } from "@/lib/contracts/status";
import { api, ApiClientError } from "@/lib/ui/api";
import { Button } from "@/components/ui/Button";
import { Card, FadeIn } from "@/components/ui/Card";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { TextField } from "@/components/ui/Field";
import { EmailStatusBadge, HoldReasonBadge } from "@/components/ui/IntakeBadges";
import { ProvenanceBadge } from "@/components/ui/ProvenanceBadge";
import { Alert, ErrorState, Skeleton } from "@/components/ui/States";
import { STATUS_INFO, StatusBadge } from "@/components/ui/StatusBadge";
import { useSession } from "@/components/shell/SessionProvider";
import { ResearchPanel } from "@/components/research/ResearchPanel";
import { PublicSourcesPanel } from "@/components/research/PublicSourcesPanel";
import { EvidencePanel } from "@/components/evidence/EvidencePanel";
import { CompanyContactDetails } from "@/components/evidence/CompanyContactDetails";
import { PlainNotes } from "./PlainNotes";

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-aa">{label}</dt>
      <dd className="mt-0.5 text-sm text-ink">{children}</dd>
    </div>
  );
}

function HoldPanel({ company, onChanged }: { company: CompanyDetail; onChanged: (c: CompanyDetail) => void }) {
  const { me } = useSession();
  const canHold = !!me?.roles.some((r) => r === "admin" || r === "reviewer");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const blocked = FINAL_BLOCKING_STATUSES.includes(company.status);
  const onHold = company.status === "ON_HOLD";

  async function run(action: () => Promise<CompanyDetail>, message: string) {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      onChanged(await action());
      setDone(message);
      setNote("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "That did not work. Please try again.");
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  }

  return (
    <Card aria-labelledby="hold-heading" className="space-y-4">
      <h2 id="hold-heading" className="text-lg">
        Hold
      </h2>
      {error ? <Alert tone="danger" title="Not changed">{error}</Alert> : null}
      <p role="status" className="text-sm text-primary">
        {done ?? ""}
      </p>
      {blocked ? (
        <p className="text-sm text-muted-aa">This company is {STATUS_INFO[company.status].label.toLowerCase()}, so it is already stopped. A hold would change nothing.</p>
      ) : !canHold ? (
        <p className="text-sm text-muted-aa">{onHold ? "This company is on hold. A reviewer or admin can release it." : "Only a reviewer or admin can place or release a hold."}</p>
      ) : onHold ? (
        <>
          <p className="text-sm text-muted-aa">Nothing runs for this company until the hold is released. Releasing makes it available for research again.</p>
          <Button variant="secondary" onClick={() => setConfirm(true)}>
            Release hold
          </Button>
          <ConfirmDialog open={confirm} title={`Release the hold on ${company.name}?`} confirmLabel="Release hold" busy={busy} onConfirm={() => void run(() => api.releaseHold(company.id), "Hold released.")} onCancel={() => setConfirm(false)}>
            The company goes back to “{STATUS_INFO.IMPORTED.label}” and can be researched. The release is recorded with your name.
          </ConfirmDialog>
        </>
      ) : (
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => api.placeHold(company.id, note.trim() ? { note: note.trim() } : {}), "Hold placed.");
          }}
          className="space-y-3"
        >
          <TextField label="Why are you holding it? (optional)" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} autoComplete="off" className="sm:max-w-lg" />
          <Button type="submit" variant="secondary" loading={busy}>
            Place hold
          </Button>
        </form>
      )}
    </Card>
  );
}

/** Company detail: facts, imported notes as plain text only (FR-IMP-7), contacts with honest email wording (FR-REC-2). */
export function CompanyDetailView({ id }: { id: string }) {
  const [company, setCompany] = useState<CompanyDetail | null>(null);
  const [error, setError] = useState<{ message: string; notFound: boolean } | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setCompany(await api.getCompany(id));
    } catch (e) {
      setError({ message: e instanceof Error ? e.message : "Something went wrong.", notFound: e instanceof ApiClientError && e.status === 404 });
    }
  }, [id]);

  /** Re-read the company after research changed its status; a failed refresh keeps what is on screen. */
  const refreshCompany = useCallback(async () => {
    try {
      setCompany(await api.getCompany(id));
    } catch {
      /* keep the current view */
    }
  }, [id]);

  useEffect(() => {
    // Fetch on mount; state is set after the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  return (
    <FadeIn>
      <Link href="/companies" className="mb-4 inline-flex min-h-11 items-center gap-2 text-sm font-medium text-secondary underline">
        <ArrowLeft aria-hidden className="size-4" />
        Back to companies
      </Link>
      {error ? (
        <ErrorState title={error.notFound ? "Company not found" : "Something went wrong"} message={error.message} onRetry={error.notFound ? undefined : () => void load()} />
      ) : !company ? (
        <div role="status" aria-label="Loading company" className="space-y-3">
          <Skeleton className="h-24" />
          <Skeleton className="h-48" />
        </div>
      ) : (
        <div className="space-y-6">
          <header className="space-y-3">
            <h1 className="text-2xl break-words sm:text-3xl">{company.name}</h1>
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={company.status} />
              {company.hold_reason ? <HoldReasonBadge reason={company.hold_reason} /> : null}
              <span className="text-sm text-muted-aa">{company.domain}</span>
            </div>
            <p className="max-w-2xl text-sm text-muted-aa">{STATUS_INFO[company.status].description}</p>
            {company.possible_duplicate_of ? (
              <Alert tone="warning" title="Possible duplicate">
                <Link href={`/companies/${encodeURIComponent(company.possible_duplicate_of)}`} className="font-medium text-secondary underline">
                  Another company has a very similar name
                </Link>
                . Nothing was merged. Please check whether they are the same business.
              </Alert>
            ) : null}
          </header>

          <ResearchPanel company={company} onCompanyChanged={() => void refreshCompany()} />

          <EvidencePanel company={company} onCompanyChanged={() => void refreshCompany()} />

          <PublicSourcesPanel company={company} />

          <Card aria-labelledby="facts-heading" className="space-y-4">
            <h2 id="facts-heading" className="text-lg">
              About this company
            </h2>
            <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <Fact label="Domain">{company.domain}</Fact>
              <Fact label="Country">{company.country}</Fact>
              <Fact label="Employees">{company.employees ?? "Not given"}</Fact>
              <Fact label="Where this came from">{company.source_of_record}</Fact>
              <Fact label="Date collected">{company.collected_on}</Fact>
              <Fact label="Added">{new Date(company.created_at).toLocaleDateString("en-GB")}</Fact>
            </dl>
            <div>
              <h3 className="text-sm font-medium text-ink">Notes from your file</h3>
              <p className="mt-0.5 text-xs text-muted-aa">Shown exactly as imported, as plain text. We never follow instructions found in imported text.</p>
              <PlainNotes notes={company.notes} />
            </div>
          </Card>

          <Card aria-labelledby="contacts-heading" className="space-y-3">
            <h2 id="contacts-heading" className="text-lg">
              Contacts
            </h2>
            <CompanyContactDetails companyId={company.id} status={company.status} />
            <h3 className="pt-2 text-base font-medium text-ink">From your list</h3>
            <p className="text-sm text-muted-aa">Only contacts from your own list. We do not guess or look up email addresses, and we never mark an address as verified.</p>
            {company.contacts.length === 0 ? (
              <p className="text-sm text-muted-aa">No contact was given for this company.</p>
            ) : (
              <ul className="space-y-3">
                {company.contacts.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-control border border-line p-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-ink">{c.role ?? "Role not given"}</p>
                      <p className="text-sm break-all text-muted-aa">{c.email ?? "No email"}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <EmailStatusBadge status={c.email_status} />
                      <ProvenanceBadge label={c.provenance} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <HoldPanel company={company} onChanged={setCompany} />
        </div>
      )}
    </FadeIn>
  );
}
