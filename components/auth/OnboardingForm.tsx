"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CreateOrgInput } from "@/lib/contracts/org";
import { api, ApiClientError } from "@/lib/ui/api";
import { WaitingForAi } from "@/components/icp/IcpAuto";
import { generateIcpAndWait, type WaitingInfo } from "@/lib/ui/icp-generate";
import { useSession } from "@/components/shell/SessionProvider";
import { Wordmark } from "@/components/shell/Wordmark";
import { AuthButton, AuthNotice, AuthTextField } from "./ui";
import { StepBar } from "./StepBar";

type Stage = "form" | "reading" | "failed";

/** The wording while the website is read (ICP choice R2, also used on the ICP page): four lines without ticks and one spinner for the whole read. */
const READING_LINES = [
  "Checking that your website allows reading",
  "Reading your main pages",
  "Working out who your best customers are",
  "Checking every quote against your pages",
];

export function ReadingBlock() {
  return (
    <div role="status" aria-live="polite" className="flex flex-col gap-3">
      <div className="flex items-center gap-3 text-base">
        <i aria-hidden className="inline-block size-[22px] shrink-0 animate-spin rounded-full border-[2.5px] border-line border-t-brand" />
        <b className="leading-[1.4] font-semibold text-balance">Reading your website. This takes up to a minute.</b>
      </div>
      <p className="m-0 text-sm text-ink-muted">What happens while we read:</p>
      <ul className="m-0 flex list-disc flex-col gap-1.5 pl-5 text-sm leading-[1.45] marker:text-ink-muted">
        {READING_LINES.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
    </div>
  );
}

const HEADING = "m-0 text-2xl leading-[1.15] font-medium tracking-[-0.02em] text-ink sm:text-[1.75rem]";
const INTRO = "m-0 text-[14.5px] leading-[1.55] text-ink-muted text-pretty";
const NO_WEBSITE = "Enter your website address, like yourcompany.com";

/**
 * First-time setup (FR-ORG-1 and CR-003): two answers only, the organization name and the website.
 * The organization is created, then the website is read and the ICP is created automatically: no ICP form.
 */
export function OnboardingForm() {
  const router = useRouter();
  const { state, refresh } = useSession();
  const nameRef = useRef<HTMLInputElement>(null);
  const siteRef = useRef<HTMLInputElement>(null);
  const started = useRef(false);
  const [stage, setStage] = useState<Stage>("form");
  const [name, setName] = useState("");
  const [website, setWebsite] = useState("");
  const [errors, setErrors] = useState<{ name?: string; website?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [formErrorCode, setFormErrorCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState<WaitingInfo | null>(null);

  // Someone who already has an organization has nothing to set up here (unless this form is mid-way through its own setup).
  useEffect(() => {
    if (state.status === "ready" && !started.current) router.replace("/dashboard");
  }, [state.status, router]);

  async function finish(to: string) {
    await refresh();
    router.replace(to);
  }

  async function readWebsite(site?: string) {
    setStage("reading");
    setWaiting(null);
    try {
      await generateIcpAndWait(site ? { website_url: site } : {}, setWaiting);
      await finish("/icp");
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "We could not read your website. Please try again.");
      setFormErrorCode(err instanceof ApiClientError ? err.code : null);
      if (err instanceof ApiClientError && err.fields.website_url) setErrors({ website: err.fields.website_url });
      setStage("failed");
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    const parsed = CreateOrgInput.safeParse({ name, website_url: website });
    if (!parsed.success || website.trim().length < 3) {
      const found: { name?: string; website?: string } = {};
      if (!name.trim()) found.name = "Enter your organization name";
      // A website shorter than 3 characters is refused by the contract; say so under the box (setup choice V1) instead of doing nothing.
      if (website.trim().length < 3) found.website = NO_WEBSITE;
      setErrors(found);
      (found.name ? nameRef : siteRef).current?.focus();
      return;
    }
    setErrors({});
    setBusy(true);
    started.current = true;
    try {
      await api.createOrg(parsed.data);
    } catch (err) {
      started.current = false;
      if (err instanceof ApiClientError && (err.fields.name || err.fields.website_url)) {
        setErrors({ name: err.fields.name, website: err.fields.website_url });
      } else {
        setFormError(err instanceof Error ? err.message : "We could not create your organization. Please try again.");
      }
      setBusy(false);
      return;
    }
    setBusy(false);
    await readWebsite();
  }

  const steps = [
    { label: "Name and website", state: stage === "form" ? ("current" as const) : ("done" as const) },
    { label: "Your ICP", state: stage === "form" ? ("todo" as const) : ("current" as const) },
  ];

  return (
    <div className="flex min-h-screen flex-col items-stretch gap-6 px-4 py-10 sm:items-center sm:justify-center sm:px-6">
      <header className="flex justify-center">
        <Wordmark href="/onboarding" className="min-h-11 text-2xl" />
      </header>
      <main id="main" className="flex w-full justify-center">
        <div className="flex w-full max-w-[448px] flex-col gap-5 rounded-card bg-surface p-[18px] text-ink shadow-card sm:p-6">
          <StepBar label="Setup steps" steps={steps} />
          {stage === "reading" ? (
            <>
              <h1 className={HEADING}>Setting up your ICP</h1>
              {waiting ? <WaitingForAi info={waiting} /> : <ReadingBlock />}
            </>
          ) : stage === "failed" ? (
            <>
              <div className="flex flex-col gap-2">
                <h1 className={HEADING}>Your organization is ready</h1>
                <p className={INTRO}>We could not create your ICP yet. You can try again or continue and do it later from the ICP page.</p>
              </div>
              <div className="flex flex-col gap-5">
                {formError ? (
                  <AuthNotice tone="warning" title={formErrorCode === "AI_NOT_CONFIGURED" ? "We could not create your ICP" : "We could not read your website"}>
                    {formError}
                  </AuthNotice>
                ) : null}
                <AuthTextField
                  ref={siteRef}
                  label="Website address"
                  name="website"
                  value={website}
                  onChange={(e) => setWebsite(e.target.value)}
                  autoComplete="url"
                  error={errors.website}
                />
                <div className="flex flex-wrap gap-3">
                  <AuthButton onClick={() => void readWebsite(website.trim() || undefined)}>Try again</AuthButton>
                  <AuthButton variant="secondary" onClick={() => void finish("/dashboard")}>
                    Continue without it
                  </AuthButton>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="flex flex-col gap-2">
                <h1 className={HEADING}>Set up your organization</h1>
                <p className={INTRO}>
                  Tell us your name and website. We read your site and work out who your best customers are, so you do not fill in an ICP form. You will be the admin and can invite teammates next.
                </p>
              </div>
              <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
                {formError ? (
                  <AuthNotice tone="danger" title="We could not create your organization">
                    {formError}
                  </AuthNotice>
                ) : null}
                <AuthTextField
                  ref={nameRef}
                  label="Organization name"
                  name="name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoComplete="organization"
                  hint="Your agency or company name."
                  error={errors.name}
                  maxLength={200}
                />
                <AuthTextField
                  ref={siteRef}
                  label="Your website"
                  name="website"
                  value={website}
                  onChange={(e) => setWebsite(e.target.value)}
                  placeholder="yourcompany.com"
                  autoComplete="url"
                  hint="We read only the public pages of this site, and only if its robots.txt allows it."
                  error={errors.website}
                  maxLength={300}
                />
                <AuthButton type="submit" className="w-full" loading={busy}>
                  Create organization and ICP
                </AuthButton>
              </form>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
