"use client";

import { useCallback, useEffect, useId, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Globe, Play, Search } from "lucide-react";
import type { CompanyDetail } from "@/lib/contracts/company";
import { FINAL_BLOCKING_STATUSES } from "@/lib/contracts/status";
import { api, ApiClientError } from "@/lib/ui/api";
import { can } from "@/lib/ui/permissions";
import { cx } from "@/lib/ui/cx";
import { FadeIn } from "@/components/ui/Card";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { BentoCell, BentoGrid } from "@/components/ui/bento/BentoGrid";
import { Chip } from "@/components/ui/Chip";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { ErrorBox } from "@/components/ui/ErrorBox";
import { EmailStatusBadge, HOLD_REASON_INFO, HoldReasonBadge } from "@/components/ui/IntakeBadges";
import { ProvenanceBadge } from "@/components/ui/ProvenanceBadge";
import { STATUS_INFO, StatusBadge } from "@/components/ui/StatusBadge";
import { useSession } from "@/components/shell/SessionProvider";
import { CancelResearchDialog, ResearchPanel } from "@/components/research/ResearchPanel";
import { PublicSourcesPanel } from "@/components/research/PublicSourcesPanel";
import { useCompanyResearch } from "@/components/research/useCompanyResearch";
import { EvidencePanel } from "@/components/evidence/EvidencePanel";
import { CompanyDraftsCard } from "@/components/approvals/CompanyDraftsCard";
import { LinkedinContactsCard } from "@/components/linkedin/LinkedinContactsCard";
import { CompanyOutreachCard } from "@/components/outreach/CompanyOutreachCard";
import { CompanyContactDetails } from "@/components/evidence/CompanyContactDetails";
import { Banner } from "./Banner";
import { Btn } from "./Btn";
import { PlainNotes } from "./PlainNotes";

const RESEARCH_RUNNING = "Research is running for this company. Try again when it finishes.";
const INPUT = "block min-h-11 w-full rounded-xl bg-surface px-3 text-sm text-ink shadow-[inset_0_0_0_1px_var(--p-line-strong)]";
const H3 = "m-0 mt-1 text-base leading-[normal] font-semibold tracking-[-0.005em]";

function Fact({ label, wide, children }: { label: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <div className={wide ? "col-span-full flex min-w-0 flex-col gap-0.5 leading-[normal]" : "flex min-w-0 flex-col gap-0.5 leading-[normal]"}>
      <dt className="text-[12.5px] text-ink-muted">{label}</dt>
      <dd className="m-0 text-sm leading-[normal] font-medium [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

/** The Hold card: what the hold is, in words. The buttons (Place hold, Release hold) are in the page header (Company choice A1). */
function HoldCard({ company, canHold }: { company: CompanyDetail; canHold: boolean }) {
  const blocked = FINAL_BLOCKING_STATUSES.includes(company.status);
  const onHold = company.status === "ON_HOLD";
  return (
    <BentoCard title="Hold" bodyClassName="gap-3">
      {blocked ? (
        <p className="m-0 text-sm leading-[1.55] text-ink">This company is {STATUS_INFO[company.status].label.toLowerCase()}, so it is already stopped. A hold would change nothing.</p>
      ) : (
        <>
          <div className={cx("flex flex-wrap items-center gap-x-1.5", onHold && "min-h-11")}>
            {onHold ? (
              <>
                <StatusBadge status="ON_HOLD" />
                {company.hold_reason ? <HoldReasonBadge reason={company.hold_reason} /> : null}
              </>
            ) : (
              <Chip tone="neutral" icon={Play} label="Not on hold" description="This company is not on hold. Research and other work can run." />
            )}
          </div>
          {onHold ? (
            <>
              <p className="m-0 text-sm leading-[1.55] text-pretty text-ink">{company.hold_reason ? HOLD_REASON_INFO[company.hold_reason].description : "This company is on hold. A reviewer or admin can release it."}</p>
              <p className="m-0 text-sm leading-[1.55] text-pretty text-ink-muted">Nothing runs for this company until the hold is released. Releasing makes it available for research again.</p>
              <p className="m-0 text-sm leading-[1.55] text-pretty text-ink-muted">{canHold ? "Release hold is at the top of this page." : "Only a reviewer or admin can place or release a hold."}</p>
            </>
          ) : (
            <>
              <p className="m-0 text-sm leading-[1.55] text-pretty text-ink">Nothing runs for a held company until someone releases it.</p>
              <p className="m-0 text-sm leading-[1.55] text-pretty text-ink-muted">{canHold ? "Place hold is at the top of this page. You can say why you are holding it." : "Only a reviewer or admin can place or release a hold."}</p>
            </>
          )}
        </>
      )}
    </BentoCard>
  );
}

/** The loaded company page: header card with the buttons each role may use, then two stacks of cards. */
function CompanyBody({ company, onChanged, refresh }: { company: CompanyDetail; onChanged: (c: CompanyDetail) => void; refresh: () => void }) {
  const { me } = useSession();
  const canHold = can(me?.roles, "review");
  const research = useCompanyResearch(company, refresh);
  const [placeOpen, setPlaceOpen] = useState(false);
  const [releaseOpen, setReleaseOpen] = useState(false);
  const [note, setNote] = useState("");
  const [holdBusy, setHoldBusy] = useState(false);
  const [holdError, setHoldError] = useState<string | null>(null);
  const [holdDone, setHoldDone] = useState<string | null>(null);
  const whyId = useId();
  const noteId = useId();

  const blocked = FINAL_BLOCKING_STATUSES.includes(company.status);
  const onHold = company.status === "ON_HOLD";
  const running = company.status === "RESEARCHING";
  const queued = company.status === "QUEUED";
  const startReason = research.showStart ? research.startReason : null;

  // The plain reason a header button is off (Company choice R1): shown in words under the buttons and linked to them.
  const holdOff = canHold && !blocked && !onHold && running;
  const why = startReason ?? (holdOff ? RESEARCH_RUNNING : null);

  async function runHold(action: () => Promise<CompanyDetail>, message: string) {
    setHoldBusy(true);
    setHoldError(null);
    setHoldDone(null);
    try {
      onChanged(await action());
      setHoldDone(message);
      setNote("");
      research.reload(); // a queued run is cancelled by a hold, and released companies can be researched again
    } catch (e) {
      setHoldError(e instanceof Error ? e.message : "That did not work. Please try again.");
    } finally {
      setHoldBusy(false);
      setPlaceOpen(false);
      setReleaseOpen(false);
    }
  }

  return (
    <>
      <section aria-labelledby="company-name" className="flex flex-col gap-4 rounded-card bg-surface p-5 shadow-card sm:p-6 md:flex-row md:items-start md:justify-between md:gap-7">
        <div className="flex min-w-0 flex-col gap-3">
          <h1 id="company-name" className="m-0 text-[2rem] leading-[1.05] font-medium tracking-[-0.03em] text-ink [overflow-wrap:anywhere] sm:text-display">
            {company.name}
          </h1>
          <div className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-2">
            <span className="flex flex-wrap items-center gap-x-1.5">
              <StatusBadge status={company.status} />
              {company.hold_reason ? <HoldReasonBadge reason={company.hold_reason} /> : null}
            </span>
            <span className="inline-flex items-center gap-1.5 text-sm text-ink-muted [overflow-wrap:anywhere]">
              <Globe aria-hidden className="size-4 shrink-0" />
              {company.domain}
            </span>
          </div>
          <p className="m-0 max-w-[860px] text-[14.5px] leading-normal text-ink-muted">{STATUS_INFO[company.status].description}</p>
        </div>

        <div className="flex min-w-0 flex-col gap-2 md:max-w-[440px] md:flex-none md:items-end">
          <div className="flex flex-wrap gap-2 md:justify-end">
            {research.loaded && research.showRetry ? (
              <Btn variant="pri" loading={research.busy === "retry"} onClick={research.retry}>
                Retry
              </Btn>
            ) : null}
            {research.loaded && research.showStart ? (
              <Btn
                variant={research.showRetry ? "sec" : "pri"}
                loading={research.busy === "start"}
                aria-disabled={startReason !== null || undefined}
                aria-describedby={startReason ? whyId : undefined}
                onClick={startReason === null ? research.start : undefined}
              >
                <Search aria-hidden className="size-4" />
                {research.startLabel}
              </Btn>
            ) : null}
            {research.loaded && research.showCancel ? (
              <Btn variant="sec" disabled={!!research.run?.cancel_requested} loading={research.busy === "cancel"} onClick={() => research.setConfirmCancel(true)}>
                Cancel research
              </Btn>
            ) : null}
            {canHold && !blocked ? (
              onHold ? (
                <Btn variant="sec" onClick={() => setReleaseOpen(true)}>
                  Release hold
                </Btn>
              ) : (
                <Btn variant="sec" aria-disabled={holdOff || undefined} aria-describedby={holdOff ? whyId : undefined} onClick={holdOff ? undefined : () => setPlaceOpen(true)}>
                  Place hold
                </Btn>
              )
            ) : null}
          </div>
          {why ? (
            <p id={whyId} className="m-0 text-[13px] leading-snug text-ink-muted md:text-right">
              {why}{" "}
              {why.startsWith("Set up your ICP") ? (
                <Link href="/icp" className="inline-flex min-h-11 items-center font-semibold text-link underline underline-offset-[3px]">
                  Go to the ICP page
                </Link>
              ) : null}
            </p>
          ) : null}
        </div>
      </section>

      {holdError ? (
        <Banner tone="danger" title="Not changed">
          {holdError}
        </Banner>
      ) : null}
      {holdDone ? <Banner tone="ok">{holdDone}</Banner> : null}
      {company.possible_duplicate_of ? (
        <Banner tone="warn" title="Possible duplicate">
          <Link href={`/companies/${encodeURIComponent(company.possible_duplicate_of)}`} className="inline-flex min-h-11 items-center font-semibold underline underline-offset-[3px]">
            Another company has a very similar name
          </Link>
          . Nothing was merged. Please check whether they are the same business.
        </Banner>
      ) : null}

      <BentoGrid className="xl:items-start">
        <BentoCell span={{ xl: 8 }}>
          <ResearchPanel company={company} research={research} />
          <EvidencePanel company={company} onCompanyChanged={refresh} />
          <CompanyDraftsCard company={company} />
          <CompanyOutreachCard companyId={company.id} />
          <LinkedinContactsCard companyId={company.id} companyStatus={company.status} companyName={company.name} />
          <PublicSourcesPanel company={company} />
        </BentoCell>
        <BentoCell span={{ xl: 4 }}>
          <BentoCard title="About this company" bodyClassName="gap-3.5">
            <dl className="m-0 grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
              <Fact label="Domain" wide>
                {company.domain}
              </Fact>
              <Fact label="Country">{company.country}</Fact>
              <Fact label="Employees">{company.employees ?? "Not given"}</Fact>
              <Fact label="Where this came from" wide>
                {company.source_of_record}
              </Fact>
              <Fact label="Date collected">{company.collected_on}</Fact>
              <Fact label="Added">{new Date(company.created_at).toLocaleDateString("en-GB")}</Fact>
            </dl>
            <h3 className={H3}>Notes from your file</h3>
            <p className="m-0 text-xs leading-[1.45] text-ink-muted">Shown exactly as imported, as plain text. We never follow instructions found in imported text.</p>
            <PlainNotes notes={company.notes} />
          </BentoCard>

          <BentoCard title="Contacts" bodyClassName="gap-3.5">
            <CompanyContactDetails companyId={company.id} status={company.status} />
            <h3 className={H3}>From your list</h3>
            <p className="m-0 text-xs leading-[1.45] text-ink-muted">Only contacts from your own list. We do not guess or look up email addresses, and we never mark an address as verified.</p>
            {company.contacts.length === 0 ? (
              <p className="m-0 text-sm leading-[1.55] text-ink">No contact was given for this company.</p>
            ) : (
              <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                {company.contacts.map((c) => (
                  <li key={c.id} className="flex min-w-0 flex-col gap-1.5 rounded-2xl px-3.5 py-3 shadow-[inset_0_0_0_1px_var(--p-line)]">
                    <b className="text-sm font-semibold">{c.role ?? "Role not given"}</b>
                    <span className="text-sm [overflow-wrap:anywhere]">{c.email ?? "No email"}</span>
                    <span className="flex min-h-11 flex-wrap items-center gap-x-1.5">
                      <EmailStatusBadge status={c.email_status} />
                      <ProvenanceBadge label={c.provenance} />
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </BentoCard>

          <HoldCard company={company} canHold={canHold} />
        </BentoCell>
      </BentoGrid>

      <CancelResearchDialog company={company} research={research} />

      <ConfirmDialog
        open={placeOpen}
        title={`Place a hold on ${company.name}?`}
        confirmLabel="Place hold"
        confirmVariant="primary"
        busy={holdBusy}
        onConfirm={() => void runHold(() => api.placeHold(company.id, note.trim() ? { note: note.trim() } : {}), "Hold placed.")}
        onCancel={() => setPlaceOpen(false)}
      >
        <div className="flex flex-col gap-3">
          <p className="m-0 text-ink">Nothing runs for a held company until someone releases it.</p>
          {queued ? (
            <Banner tone="warn">Its queued research run will be cancelled. When the hold is released, the company goes back to Imported and research can be started again.</Banner>
          ) : null}
          <div className="flex flex-col gap-1.5">
            <label htmlFor={noteId} className="text-sm font-semibold text-ink">
              Why are you holding it? (optional)
            </label>
            <input id={noteId} type="text" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} autoComplete="off" className={INPUT} />
          </div>
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={releaseOpen}
        title={`Release the hold on ${company.name}?`}
        confirmLabel="Release hold"
        confirmVariant="primary"
        busy={holdBusy}
        onConfirm={() => void runHold(() => api.releaseHold(company.id), "Hold released.")}
        onCancel={() => setReleaseOpen(false)}
      >
        The company goes back to “{STATUS_INFO.IMPORTED.label}” and can be researched. The release is recorded with your name.
      </ConfirmDialog>
    </>
  );
}

/** Company detail: header with the status and the buttons each role may use, then research, evidence, public sources, facts, contacts and hold. */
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
      <div className="flex flex-col gap-4">
        <Link href="/companies" className="-mb-1.5 inline-flex min-h-11 items-center gap-1.5 self-start text-sm font-semibold text-link underline underline-offset-[3px]">
          <ArrowLeft aria-hidden className="size-4" />
          Back to companies
        </Link>
        {error ? (
          <div className="flex min-h-[366px] items-center justify-center">
            <ErrorBox title={error.notFound ? "Company not found" : "Something went wrong"} message={error.message} onRetry={error.notFound ? undefined : () => void load()} />
          </div>
        ) : !company ? (
          <div role="status" aria-label="Loading company" className="flex flex-col gap-4">
            <div className="flex flex-col gap-3.5 rounded-card bg-surface p-5 shadow-card sm:p-6">
              <div aria-hidden className="h-[18px] w-[40%] animate-pulse rounded-[10px] bg-surface-sunken" />
              <div aria-hidden className="h-11 w-[28%] animate-pulse rounded-[10px] bg-surface-sunken" />
              <div aria-hidden className="h-10 animate-pulse rounded-[10px] bg-surface-sunken" />
            </div>
            <BentoGrid>
              <BentoCell span={{ xl: 8 }}>
                <div className="flex flex-col gap-3.5 rounded-card bg-surface p-5 shadow-card sm:p-6">
                  <div aria-hidden className="h-[18px] w-[40%] animate-pulse rounded-[10px] bg-surface-sunken" />
                  <div aria-hidden className="h-11 w-[28%] animate-pulse rounded-[10px] bg-surface-sunken" />
                  <div aria-hidden className="h-[180px] animate-pulse rounded-[10px] bg-surface-sunken" />
                </div>
              </BentoCell>
              <BentoCell span={{ xl: 4 }}>
                <div className="flex flex-col gap-3.5 rounded-card bg-surface p-5 shadow-card sm:p-6">
                  <div aria-hidden className="h-[18px] w-[40%] animate-pulse rounded-[10px] bg-surface-sunken" />
                  <div aria-hidden className="h-[120px] animate-pulse rounded-[10px] bg-surface-sunken" />
                </div>
              </BentoCell>
            </BentoGrid>
          </div>
        ) : (
          <CompanyBody company={company} onChanged={setCompany} refresh={() => void refreshCompany()} />
        )}
      </div>
    </FadeIn>
  );
}
