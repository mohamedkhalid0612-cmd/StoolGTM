"use client";

import { useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import type { IcpVersion } from "@/lib/contracts/icp";
import { EMPTY_BUSINESS_INFO, toBusinessInfo } from "@/lib/ui/icp-sections";
import { ApiClientError } from "@/lib/ui/api";
import { generateIcpAndWait, type WaitingInfo } from "@/lib/ui/icp-generate";
import { readAgainConfirmLines, readsLine, usageFigure, type Usage } from "@/lib/ui/api-cr012-icp";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { ProgressBar } from "@/components/ui/charts/ProgressBar";
import { TextField } from "@/components/ui/Field";
import { BusinessInfoForm } from "./BusinessInfoForm";
import { DevQueueBox, Notice, PrimaryButton, WorkingLine } from "./parts";

/** The four lines under "What happens while we read:" (ICP choice R2: the same four lines, without ticks, and one spinner for the whole read). */
const STEPS = ["Checking that your website allows reading", "Reading your main pages", "Working out who your best customers are", "Checking every quote against your pages"];

/** Shown while the server reads the website (about 20 to 60 seconds). The lines are a guide; the real work happens in one request. */
export function ReadingProgress() {
  return (
    <div role="status" aria-live="polite" className="flex flex-col gap-3.5">
      <WorkingLine strong>Reading your website. This takes up to a minute.</WorkingLine>
      <div>
        <p className="m-0 mb-2 text-sm font-medium text-ink-muted">What happens while we read:</p>
        <ul className="m-0 flex list-disc flex-col gap-1.5 pl-5 text-sm text-ink marker:text-ink-muted">
          {STEPS.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/**
 * Development only (CR-004): the AI step is a task for Claude Code in the IDE. The page keeps polling and shows what to do, in a small grey box (Offers choice W1).
 * In production the request answers in one go and this is never shown.
 */
export function WaitingForAi({ info }: { info: WaitingInfo }) {
  return (
    <div role="status" aria-live="polite" className="flex flex-col gap-3">
      <WorkingLine strong>Your website has been read. Waiting for the AI step.</WorkingLine>
      <DevQueueBox taskId={info.taskId} lastError={info.lastError} />
    </div>
  );
}

/** "Website reads used in the last 24 hours  0 of 5" with a hatched bar (Create / Read again button row). Admins only: the caller passes null otherwise. */
export function ReadsBar({ usage, className }: { usage: Usage; className?: string }) {
  return <ProgressBar className={className} label="Website reads used in the last 24 hours" valueText={usageFigure(usage)} value={usage.used} max={usage.limit} ariaLabel={`${readsLine(usage)}.`} />;
}

/** "0 of 5 website reads used in the last 24 hours" beside the ICP step heading: a short hatched bar and one line of words. Admins only. */
export function ReadsInline({ usage }: { usage: Usage }) {
  const pct = Math.min(100, (usage.used / usage.limit) * 100);
  return (
    // Phones: the words, then the bar across the full width (board). From sm: the bar to the left of the words, on one line.
    <p className="m-0 flex w-full flex-col gap-1.5 text-[13.5px] text-ink-muted sm:w-auto sm:flex-row-reverse sm:items-center sm:gap-2.5">
      <span>
        {usage.used} of {usage.limit} website reads used in the last 24 hours
      </span>
      <span aria-hidden className="h-3 w-full shrink-0 overflow-hidden rounded-full bg-surface p-0.5 shadow-[inset_0_0_0_1px_var(--p-line)] sm:w-24">
        <span className="block h-full rounded-full hatch" style={{ width: pct > 0 ? `max(${pct}%, 6px)` : "0%" }} />
      </span>
    </p>
  );
}

const MESSAGE_FOR: Partial<Record<string, string>> = {
  AI_NOT_CONFIGURED: "Automatic ICP creation is not set up on this server yet. Ask your administrator to add the AI and website reader keys.",
};

/** Website field plus the button that reads the site and saves a new ICP version. Admin only. */
export function GenerateIcpPanel({
  hasIcp,
  onGenerated,
  reads = null,
  nextVersion,
  shownVersion = null,
  onStart,
  onSettled,
}: {
  hasIcp: boolean;
  onGenerated: (version: IcpVersion, warnings: string[]) => void;
  /** Website reads used in the last 24 hours (admins only; null or absent hides the bar and the "n are used so far" sentence). */
  reads?: Usage | null;
  /** The number the new version will get, for the confirm step. Leave out when unknown. */
  nextVersion?: number;
  /** The version the page shows now, which a new read does not carry anything over from. */
  shownVersion?: number | null;
  /** The read has started and the form was replaced by the reading message: the page moves the keyboard to its heading. */
  onStart?: () => void;
  /** The read ended, well or badly (a failed read still counts against the limit): the page asks for the reads count again. */
  onSettled?: () => void;
}) {
  const [website, setWebsite] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);
  const [waiting, setWaiting] = useState<WaitingInfo | null>(null);
  const [info, setInfo] = useState(EMPTY_BUSINESS_INFO);
  const submitBtn = useRef<HTMLButtonElement>(null);

  async function run() {
    setError(null);
    setBusy(true);
    onStart?.();
    try {
      const res = await generateIcpAndWait({ ...(website.trim() ? { website_url: website.trim() } : {}), ...(toBusinessInfo(info) ? { business_info: toBusinessInfo(info) } : {}) }, setWaiting);
      onGenerated(res.icp, res.warnings);
      setWaiting(null);
      setBusy(false);
    } catch (e) {
      const err = e instanceof ApiClientError ? e : null;
      setError({ message: MESSAGE_FOR[err?.code ?? ""] ?? (e instanceof Error ? e.message : "We could not read your website. Please try again."), field: err?.fields.website_url });
      setWaiting(null);
      setBusy(false);
    } finally {
      onSettled?.();
    }
  }

  const [what, cost] = readAgainConfirmLines({ newVersion: nextVersion ?? (shownVersion ?? 0) + 1, shownVersion, usage: reads });

  return (
    <>
      <BentoCard title={hasIcp ? "Start again from your website" : "Create your ICP"} titleAs="h3" bodyClassName="gap-5">
        <p className="m-0 -mt-1.5 max-w-5xl text-sm leading-[1.55] text-ink-muted">
          We read the public pages of your website and keep only what a quote on those pages backs. Everything else is shown as Not known, and you can fill it in. The extra information below is optional. {hasIcp ? "This adds a new version and keeps the old ones." : ""}
        </p>
        {busy ? (
          waiting ? (
            <WaitingForAi info={waiting} />
          ) : (
            <ReadingProgress />
          )
        ) : (
          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              if (hasIcp) setConfirming(true);
              else void run();
            }}
            className="flex flex-col gap-5"
          >
            {error ? (
              <Notice tone="danger" title="We could not create your ICP">
                {error.message}
              </Notice>
            ) : null}
            <TextField
              className="max-w-[620px]"
              label="Website address"
              name="website_url"
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
              placeholder="yourcompany.com"
              autoComplete="url"
              hint={hasIcp ? "Leave empty to use the website you gave when you signed up." : "Your own website, for example yourcompany.com."}
              error={error?.field}
            />
            <div className="border-t border-line pt-5">
              <BusinessInfoForm values={info} onChange={setInfo} />
            </div>
            <div className="flex flex-wrap items-center gap-x-8 gap-y-4 border-t border-line pt-5">
              <PrimaryButton ref={submitBtn} type="submit" icon={RefreshCw}>
                {hasIcp ? "Read my website again" : "Create my ICP"}
              </PrimaryButton>
              {reads ? <ReadsBar usage={reads} className="min-w-[220px] flex-1 sm:ml-auto sm:max-w-[340px]" /> : null}
            </div>
          </form>
        )}
      </BentoCard>
      <ConfirmDialog
        open={confirming}
        title="Read your website again?"
        confirmLabel="Yes, read again"
        confirmVariant="primary"
        onCancel={() => {
          setConfirming(false);
          requestAnimationFrame(() => submitBtn.current?.focus());
        }}
        onConfirm={() => {
          setConfirming(false);
          void run();
        }}
      >
        <span className="block">{what}</span>
        <span className="mt-2 block">{cost}</span>
      </ConfirmDialog>
    </>
  );
}
