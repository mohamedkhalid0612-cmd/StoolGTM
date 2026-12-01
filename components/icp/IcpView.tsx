"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { FileQuestion } from "lucide-react";
import type { IcpSection, IcpState, IcpVersion } from "@/lib/contracts/icp";
import { isIcpComplete } from "@/lib/contracts/icp";
import { api } from "@/lib/ui/api";
import { generateIcpAndWait, type WaitingInfo } from "@/lib/ui/icp-generate";
import { SECTION_META, sectionsFor } from "@/lib/ui/icp-sections";
import { Button } from "@/components/ui/Button";
import { FadeIn, PageHeader } from "@/components/ui/Card";
import { Alert, EmptyState, ErrorState, Skeleton } from "@/components/ui/States";
import { useSession } from "@/components/shell/SessionProvider";
import { GenerateIcpPanel, ReadingProgress, WaitingForAi } from "./IcpAuto";
import { IcpHistory } from "./IcpHistory";
import { NicheCard } from "./NicheCard";
import { offersBlockedReason } from "@/lib/ui/niche";
import { RequiredChecklist, ConfidenceCard, MissingCard, QualificationCard, ValidationCard } from "./IcpReview";
import { IcpSectionCard } from "./IcpSectionCard";
import { IcpStepper, type IcpStep } from "./IcpStepper";

/**
 * ICP page (CR-003, CR-007). Three steps: Business information, ICP, Review. Every value is "Verified on your website" (with its quote),
 * "From you", or "Not known". The ICP is a draft until it has a customer industry and a country; research uses the latest complete version.
 */
export function IcpView() {
  const { isAdmin } = useSession();
  const [state, setState] = useState<IcpState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState<IcpStep | null>(null);
  const [notice, setNotice] = useState<{ title: string; lines: string[] } | null>(null);
  const [regen, setRegen] = useState<{ section: IcpSection; waiting: WaitingInfo | null } | null>(null);
  const [regenError, setRegenError] = useState<string | null>(null);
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

  async function adopt(saved: IcpVersion, title: string, extra: string[] = []) {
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
  }

  async function regenerate(section: IcpSection) {
    if (!view) return;
    setRegenError(null);
    setNotice(null);
    setRegen({ section, waiting: null });
    try {
      const res = await generateIcpAndWait({ sections: [section], base_version: view.version }, (w) => setRegen({ section, waiting: w }));
      await adopt(res.icp, `${SECTION_META[section].title} was read again as version ${res.icp.version}`, res.warnings);
    } catch (e) {
      setRegenError(e instanceof Error ? e.message : "We could not read your website again. Please try again.");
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

  return (
    <FadeIn>
      <PageHeader
        title="Ideal customer profile"
        description="We read your website and keep only what a quote on your pages backs. What you tell us is marked From you. Anything else is shown as Not known, with a question."
      />
      {error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : !state || !step ? (
        <div role="status" aria-label="Loading ICP" className="space-y-4">
          <Skeleton className="h-12" />
          <Skeleton className="h-48" />
          <Skeleton className="h-48" />
        </div>
      ) : (
        <>
          <IcpStepper step={step} onStep={go} reviewEnabled={view !== null} missing={view ? offersBlockedReason(view.criteria) : undefined} />
          <div className="space-y-6">
            {notice ? (
              <Alert tone={view && isIcpComplete(view) ? "success" : "warning"} title={notice.title}>
                {notice.lines.map((l) => (
                  <span key={l} className="block">
                    {l}
                  </span>
                ))}
              </Alert>
            ) : null}

            {current === null ? (
              <Alert tone="warning" title="Research is off">
                Research cannot start until an ICP has at least one customer industry and one country. {canEdit ? "Create it below." : "Ask an admin to create it."}
              </Alert>
            ) : draft ? (
              <Alert tone="warning" title="A newer draft is not complete yet">
                Research keeps using version {current.version} until the draft has a customer industry and a country.
              </Alert>
            ) : null}

            {step === "info" ? (
              <>
                <h2 ref={heading} tabIndex={-1} className="text-[1.375rem] font-semibold tracking-[-0.02em] outline-none">
                  Business information
                </h2>
                {canEdit ? (
                  <GenerateIcpPanel
                    hasIcp={view !== null}
                    onGenerated={(v, w) => {
                      void adopt(v, `Created as version ${v.version}`, w).then(() => go("icp"));
                    }}
                  />
                ) : (
                  <Alert tone="info" title="View only">
                    Only an admin can create or change the ICP.
                  </Alert>
                )}
              </>
            ) : null}

            {step === "icp" ? (
              <>
                <h2 ref={heading} tabIndex={-1} className="text-[1.375rem] font-semibold tracking-[-0.02em] outline-none">
                  Your ideal customer
                  {view ? (
                    <span className="font-medium text-muted-aa">
                      {" "}
                      · version {view.version}
                      {isIcpComplete(view) ? "" : ", draft"}
                    </span>
                  ) : null}
                </h2>
                {!view ? (
                  <EmptyState
                    icon={FileQuestion}
                    title="No ICP yet"
                    action={
                      canEdit ? (
                        <Button onClick={() => go("info")}>Start with your website</Button>
                      ) : undefined
                    }
                  >
                    Once your website has been read, each part of your ideal customer appears here as a card.
                  </EmptyState>
                ) : (
                  <>
                    {!isIcpComplete(view) && analysis ? (
                      <>
                        <Alert tone="warning" title="Your ICP is a draft">
                          Your website does not say everything we need to find your customers. Answer the questions below. Until a customer industry and a country are filled in, research stays off.
                        </Alert>
                        <MissingCard version={view} analysis={{ ...analysis, missing: analysis.missing.filter((m) => m.critical) }} canEdit={canEdit} onSaved={(v) => void adopt(v, `Saved as version ${v.version}`)} />
                      </>
                    ) : null}
                    {regen ? (
                      <div className="rounded-card border border-line bg-card p-5">{regen.waiting ? <WaitingForAi info={regen.waiting} /> : <ReadingProgress />}</div>
                    ) : null}
                    {regenError ? (
                      <Alert tone="danger" title="We could not read your website again">
                        {regenError}
                      </Alert>
                    ) : null}
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[15px] text-ink">
                      <span className="text-muted-aa">Niche:</span>
                      {view.criteria.niche ? (
                        <>
                          <span className="font-semibold break-words">{view.criteria.niche}</span>
                          <span className="rounded-full border border-secondary/30 bg-secondary/10 px-2.5 py-0.5 text-xs font-semibold text-secondary">From you</span>
                        </>
                      ) : (
                        <span className="text-muted-aa">not chosen yet. Choose it on the Review step. Offers need it.</span>
                      )}
                    </p>
                    <div className="grid items-start gap-4 lg:grid-cols-2">
                      {sectionsFor(view).map((s) => (
                        <IcpSectionCard
                          key={`${view.version}-${s}`}
                          version={view}
                          section={s}
                          canEdit={canEdit}
                          question={missingBySection.get(s)}
                          regenerating={regen?.section === s}
                          regenerateDisabled={regen !== null}
                          onRegenerate={(sec) => void regenerate(sec)}
                          onSaved={(v) => void adopt(v, `Saved as version ${v.version}`)}
                        />
                      ))}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-4 rounded-panel bg-tint px-5 py-4">
                      <p className="text-[15px] text-ink">Checked every section? Next, choose your niche and see what is missing.</p>
                      <Button onClick={() => go("review")}>Continue to review</Button>
                    </div>
                  </>
                )}
              </>
            ) : null}

            {step === "review" && view ? (
              <>
                <h2 ref={heading} tabIndex={-1} className="text-[1.375rem] font-semibold tracking-[-0.02em] outline-none">
                  Review
                </h2>
                <RequiredChecklist criteria={view.criteria} />
                <NicheCard version={view} canEdit={canEdit} onSaved={(v) => void adopt(v, `Niche saved as version ${v.version}`, ["Offers have to be made again for this version."])} />
                {analysis ? (
                  <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
                    <ConfidenceCard analysis={analysis} />
                    <div className="space-y-4">
                      <MissingCard version={view} analysis={analysis} canEdit={canEdit} onSaved={(v) => void adopt(v, `Saved as version ${v.version}`)} />
                    </div>
                    <QualificationCard analysis={analysis} missing={offersBlockedReason(view.criteria)} />
                    <ValidationCard analysis={analysis} />
                  </div>
                ) : (
                  <Alert tone="info" title="This version has no review yet">
                    It was saved before the deeper ICP existed. Edit any section and save, or read your website again, to see the confidence, the missing information and the rules.
                  </Alert>
                )}
                <IcpHistory versions={state.versions} currentVersion={current?.version ?? null} />
              </>
            ) : null}
          </div>
        </>
      )}
    </FadeIn>
  );
}
