"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { FileQuestion } from "lucide-react";
import type { IcpSection, IcpState, IcpVersion } from "@/lib/contracts/icp";
import { isIcpComplete } from "@/lib/contracts/icp";
import { api } from "@/lib/ui/api";
import { websiteReadsFor } from "@/lib/ui/api-cr012-icp";
import { generateIcpAndWait, type WaitingInfo } from "@/lib/ui/icp-generate";
import { SECTION_META, sectionsFor } from "@/lib/ui/icp-sections";
import { offersBlockedReason } from "@/lib/ui/niche";
import { BentoCell, BentoGrid } from "@/components/ui/bento/BentoGrid";
import { ErrorBox } from "@/components/ui/ErrorBox";
import { FadeIn, PageHeader } from "@/components/ui/Card";
import { useSession } from "@/components/shell/SessionProvider";
import { GenerateIcpPanel, ReadingProgress, ReadsInline, WaitingForAi } from "./IcpAuto";
import { IcpHistory } from "./IcpHistory";
import { NicheCard } from "./NicheCard";
import { askedMissing, ConfidenceCard, MissingCard, QualificationCard, RequiredChecklist, ValidationCard } from "./IcpReview";
import { IcpSectionCard } from "./IcpSectionCard";
import { IcpSummary } from "./IcpSummary";
import { IcpStepper, type IcpStep } from "./IcpStepper";
import { EmptyPanel, Notice, PrimaryButton, SkeletonBlock, SkeletonCard } from "./parts";

const H2 = "m-0 text-[1.375rem] font-semibold tracking-[-0.02em] text-ink outline-none";

/** Where the keyboard goes back to after a card's save or read ends: the cards remount with the new version, so the page remembers which button it was. */
type FocusBack = { section: IcpSection; which: "edit" | "regenerate" };

/** Grey placeholders in the shape of the page (board "Loading"): the step bar, an 8 + 4 pair, then two cards. One status line says what is loading. */
function IcpLoading() {
  return (
    <div role="status" aria-label="Loading ICP" className="flex flex-col gap-4">
      <SkeletonBlock className="h-[52px] w-full max-w-[835px] rounded-[16px]" />
      <BentoGrid aria-hidden>
        <BentoCell span={{ xl: 8 }}>
          <SkeletonCard className="min-h-[268px] flex-1">
            <SkeletonBlock className="h-[52px] w-48" />
            <SkeletonBlock className="h-3.5 w-full rounded-full" />
            <SkeletonBlock className="h-3.5 w-full rounded-full" />
          </SkeletonCard>
        </BentoCell>
        <BentoCell span={{ xl: 4 }}>
          <SkeletonCard className="flex-1 justify-center">
            <SkeletonBlock className="h-16 w-full rounded-[14px]" />
            <SkeletonBlock className="h-16 w-full rounded-[14px]" />
            <SkeletonBlock className="h-16 w-full rounded-[14px]" />
          </SkeletonCard>
        </BentoCell>
        <BentoCell span={{ xl: 6 }}>
          <SkeletonCard className="flex-1">
            <SkeletonBlock className="h-[90px] w-full rounded-[14px]" />
          </SkeletonCard>
        </BentoCell>
        <BentoCell span={{ xl: 6 }}>
          <SkeletonCard className="flex-1">
            <SkeletonBlock className="h-[90px] w-full rounded-[14px]" />
          </SkeletonCard>
        </BentoCell>
      </BentoGrid>
    </div>
  );
}

/**
 * ICP page (CR-003, CR-007, CR-012). Three steps: Business information, ICP, Review. Every value is "Verified on your website" (with its quote),
 * "From you", or "Not known". The ICP is a draft until it has a customer industry and a country; research uses the latest complete version.
 * Admins also see how many website reads their organization has used in the last 24 hours (`website_reads`, hidden when the server does not send it).
 */
export function IcpView() {
  const { isAdmin } = useSession();
  const [state, setState] = useState<IcpState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState<IcpStep | null>(null);
  const [notice, setNotice] = useState<{ title: string; lines: string[] } | null>(null);
  const [regen, setRegen] = useState<{ section: IcpSection; waiting: WaitingInfo | null } | null>(null);
  const [regenError, setRegenError] = useState<string | null>(null);
  const [focusBack, setFocusBack] = useState<FocusBack | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  const refresh = useCallback(async () => {
    const s = await api.getIcp();
    setState(s);
    return s;
  }, []);

  const load = useCallback(async () => {
    setError(null);
    try {
      const s = await refresh();
      setStep((cur) => cur ?? (s.draft ?? s.current ? "icp" : "info"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    }
  }, [refresh]);

  useEffect(() => {
    // Fetch on mount; state is set after the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const draft = state?.draft ?? null;
  const current = state?.current ?? null;
  const view = draft ?? current;
  const canEdit = isAdmin;
  const reads = websiteReadsFor(state, isAdmin);
  const nextVersion = (state?.versions.reduce((m, v) => Math.max(m, v.version), 0) ?? 0) + 1;

  async function adopt(saved: IcpVersion, title: string, extra: string[] = [], back: FocusBack | null = null) {
    try {
      await refresh();
    } catch {
      /* the next load shows it */
    }
    const done = isIcpComplete(saved);
    setNotice({
      title,
      lines: [done ? "Companies researched from now on are scored against this version. Existing scores keep the version they used." : "This is still a draft: research stays off until a customer industry and a country are filled in.", ...extra],
    });
    if (back) setFocusBack(back);
  }

  async function regenerate(section: IcpSection) {
    if (!view) return;
    setRegenError(null);
    setNotice(null);
    setRegen({ section, waiting: null });
    try {
      const res = await generateIcpAndWait({ sections: [section], base_version: view.version }, (w) => setRegen({ section, waiting: w }));
      await adopt(res.icp, `${SECTION_META[section].title} was read again as version ${res.icp.version}`, res.warnings, { section, which: "regenerate" });
    } catch (e) {
      setRegenError(e instanceof Error ? e.message : "We could not read your website again. Please try again.");
      setFocusBack({ section, which: "regenerate" });
      // A read that failed still counts against the daily limit: ask for the count again.
      void refresh().catch(() => undefined);
    } finally {
      setRegen(null);
    }
  }

  function go(s: IcpStep) {
    setStep(s);
    requestAnimationFrame(() => heading.current?.focus());
  }

  const analysis = view?.analysis;
  const missingBySection = new Map((analysis?.missing ?? []).map((m) => [m.section, m.question]));
  const blocked = view ? offersBlockedReason(view.criteria) : undefined;
  const missingAsked = analysis ? askedMissing(analysis).length > 0 : false;

  return (
    <FadeIn>
      <PageHeader
        title="Ideal customer profile"
        description="We read your website and keep only what a quote on your pages backs. What you tell us is marked From you. Anything else is shown as Not known, with a question."
      />
      {error ? (
        <ErrorBox className="max-w-none" message={error} onRetry={() => void load()} />
      ) : !state || !step ? (
        <IcpLoading />
      ) : (
        <div className="flex flex-col gap-5">
          <IcpStepper step={step} onStep={go} reviewEnabled={view !== null} missing={blocked} />
          <div className="flex flex-col gap-4">
            {notice ? (
              <Notice tone={view && isIcpComplete(view) ? "ok" : "warn"} title={notice.title}>
                {notice.lines.map((l) => (
                  <span key={l} className="block">
                    {l}
                  </span>
                ))}
              </Notice>
            ) : null}

            {current === null ? (
              <Notice tone="warn" title="Research is off">
                Research cannot start until an ICP has at least one customer industry and one country. {canEdit ? "Create it below." : "Ask an admin to create it."}
              </Notice>
            ) : draft ? (
              <Notice tone="warn" title="A newer draft is not complete yet">
                Research keeps using version {current.version} until the draft has a customer industry and a country.
              </Notice>
            ) : null}

            {step === "info" ? (
              <>
                <h2 ref={heading} tabIndex={-1} className={H2}>
                  Business information
                </h2>
                {canEdit ? (
                  <GenerateIcpPanel
                    hasIcp={view !== null}
                    reads={reads}
                    nextVersion={nextVersion}
                    shownVersion={view?.version ?? null}
                    onStart={() => requestAnimationFrame(() => heading.current?.focus())}
                    onSettled={() => void refresh().catch(() => undefined)}
                    onGenerated={(v, w) => {
                      void adopt(v, `Created as version ${v.version}`, w).then(() => go("icp"));
                    }}
                  />
                ) : (
                  <Notice tone="info" title="View only">
                    Only an admin can create or change the ICP.
                  </Notice>
                )}
              </>
            ) : null}

            {step === "icp" ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
                  <h2 ref={heading} tabIndex={-1} className={H2}>
                    Your ideal customer
                    {view ? (
                      <span className="font-normal text-ink-muted">
                        {" "}
                        · version {view.version}
                        {isIcpComplete(view) ? "" : ", draft"}
                      </span>
                    ) : null}
                  </h2>
                  {view && reads ? <ReadsInline usage={reads} /> : null}
                </div>
                {!view ? (
                  <EmptyPanel
                    icon={FileQuestion}
                    title="No ICP yet"
                    action={canEdit ? <PrimaryButton onClick={() => go("info")}>Start with your website</PrimaryButton> : undefined}
                  >
                    Once your website has been read, each part of your ideal customer appears here as a card.
                  </EmptyPanel>
                ) : (
                  <>
                    {!isIcpComplete(view) && analysis ? (
                      <>
                        <Notice tone="warn" title="Your ICP is a draft">
                          Your website does not say everything we need to find your customers. Answer the questions below. Until a customer industry and a country are filled in, research stays off.
                        </Notice>
                        <MissingCard version={view} analysis={{ ...analysis, missing: analysis.missing.filter((m) => m.critical) }} canEdit={canEdit} onSaved={(v) => void adopt(v, `Saved as version ${v.version}`)} />
                      </>
                    ) : null}
                    {regen ? <div className="rounded-card bg-surface p-5 shadow-card sm:p-6">{regen.waiting ? <WaitingForAi info={regen.waiting} /> : <ReadingProgress />}</div> : null}
                    {regenError ? (
                      <Notice tone="danger" title="We could not read your website again">
                        {regenError}
                      </Notice>
                    ) : null}
                    <IcpSummary version={view} />
                    <NicheCard version={view} canEdit={canEdit} onSaved={(v) => void adopt(v, `Niche saved as version ${v.version}`, ["Offers have to be made again for this version."])} />
                    {/* Two columns that fill from the top, so a short card never leaves a hole beside a tall one (owner feedback 2026-12-03). */}
                    <div className="gap-4 md:columns-2">
                      {sectionsFor(view).map((s) => (
                        <div key={`${view.version}-${s}`} className="mb-4 break-inside-avoid">
                          <IcpSectionCard
                            version={view}
                            section={s}
                            canEdit={canEdit}
                            question={missingBySection.get(s)}
                            regenerating={regen?.section === s}
                            regenerateDisabled={regen !== null}
                            restoreFocus={focusBack?.section === s ? focusBack.which : null}
                            onFocusRestored={() => setFocusBack(null)}
                            onRegenerate={(sec) => void regenerate(sec)}
                            onSaved={(v) => void adopt(v, `Saved as version ${v.version}`, [], { section: s, which: "edit" })}
                          />
                        </div>
                      ))}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-4 rounded-card bg-accent-soft px-5 py-4">
                      <p className="m-0 text-[15px] text-ink">Checked every section and chosen your niche? Next, see what is missing.</p>
                      <PrimaryButton onClick={() => go("review")}>Continue to review</PrimaryButton>
                    </div>
                  </>
                )}
              </>
            ) : null}

            {step === "review" && view ? (
              <>
                <h2 ref={heading} tabIndex={-1} className={H2}>
                  Review
                </h2>
                {analysis ? (
                  <BentoGrid>
                    <BentoCell span={{ xl: 8 }}>
                      <ConfidenceCard analysis={analysis} />
                    </BentoCell>
                    <BentoCell span={{ xl: 4 }}>
                      <RequiredChecklist criteria={view.criteria} nothingMissing={!missingAsked} />
                    </BentoCell>
                    <BentoCell span={{ xl: 7 }}>
                      {missingAsked ? <MissingCard version={view} analysis={analysis} canEdit={canEdit} onSaved={(v) => void adopt(v, `Saved as version ${v.version}`)} /> : null}
                      <QualificationCard analysis={analysis} missing={blocked ?? null} />
                    </BentoCell>
                    <BentoCell span={{ xl: 5 }}>
                      <ValidationCard analysis={analysis} />
                      <IcpHistory versions={state.versions} currentVersion={current?.version ?? null} />
                    </BentoCell>
                  </BentoGrid>
                ) : (
                  <>
                    <Notice tone="info" title="This version has no review yet">
                      It was saved before the deeper ICP existed. Edit any section and save, or read your website again, to see the confidence, the missing information and the rules.
                    </Notice>
                    <BentoGrid>
                      <BentoCell span={{ xl: 4 }}>
                        <RequiredChecklist criteria={view.criteria} />
                      </BentoCell>
                      <BentoCell span={{ xl: 8 }}>
                        <IcpHistory versions={state.versions} currentVersion={current?.version ?? null} />
                      </BentoCell>
                    </BentoGrid>
                  </>
                )}
              </>
            ) : null}
          </div>
        </div>
      )}
    </FadeIn>
  );
}
