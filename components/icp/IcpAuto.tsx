"use client";

import { useEffect, useState } from "react";
import { CircleCheck, RefreshCw } from "lucide-react";
import type { IcpVersion } from "@/lib/contracts/icp";
import { EMPTY_BUSINESS_INFO, toBusinessInfo } from "@/lib/ui/icp-sections";
import { ApiClientError } from "@/lib/ui/api";
import { generateIcpAndWait, type WaitingInfo } from "@/lib/ui/icp-generate";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { TextField } from "@/components/ui/Field";
import { Alert } from "@/components/ui/States";
import { BusinessInfoForm } from "./BusinessInfoForm";

const STEPS = [
  "Checking that your website allows reading",
  "Reading your main pages",
  "Working out who your best customers are",
  "Checking every quote against your pages",
];

/** Shown while the server reads the website (about 20 to 60 seconds). The steps are a guide; the real work happens in one request. */
export function ReadingProgress() {
  const [i, setI] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setI((n) => Math.min(n + 1, STEPS.length - 1)), 8000);
    return () => clearInterval(t);
  }, []);
  return (
    <div role="status" aria-live="polite" className="space-y-4">
      <p className="text-base font-medium text-ink">Reading your website. This takes up to a minute.</p>
      <ol className="space-y-2 text-sm">
        {STEPS.map((s, n) => (
          <li key={s} className={n <= i ? "flex items-center gap-2 text-ink" : "flex items-center gap-2 text-muted-aa"}>
            <CircleCheck aria-hidden className={n < i ? "size-5 text-primary" : "size-5 text-muted"} />
            <span>
              {s}
              {n === i ? "…" : ""}
              <span className="sr-only">{n < i ? " (done)" : n === i ? " (in progress)" : " (waiting)"}</span>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/**
 * Development only (CR-004): the AI step is a task for Claude Code in the IDE. The page keeps polling and shows what to do.
 * In production the request answers in one go and this is never shown.
 */
export function WaitingForAi({ info }: { info: WaitingInfo }) {
  return (
    <div role="status" aria-live="polite" className="space-y-3">
      <p className="text-base font-medium text-ink">Your website has been read. Waiting for the AI step.</p>
      <p className="text-sm text-muted-aa">
        Development mode: the AI step is handled by Claude Code in your IDE. Tell Claude Code: <code>process the pending AI tasks</code>. This page updates by itself when the answer is saved.
      </p>
      <p className="text-sm text-muted-aa">
        Task <code>{info.taskId}</code>
      </p>
      {info.lastError ? <Alert tone="warning" title="The last answer was rejected">{info.lastError}</Alert> : null}
    </div>
  );
}

const MESSAGE_FOR: Partial<Record<string, string>> = {
  AI_NOT_CONFIGURED: "Automatic ICP creation is not set up on this server yet. Ask your administrator to add the AI and website reader keys, or enter the ICP by hand below.",
};

/** Website field plus the button that reads the site and saves a new ICP version. Admin only. */
export function GenerateIcpPanel({
  hasIcp,
  onGenerated,
}: {
  hasIcp: boolean;
  onGenerated: (version: IcpVersion, warnings: string[]) => void;
}) {
  const [website, setWebsite] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);
  const [waiting, setWaiting] = useState<WaitingInfo | null>(null);
  const [info, setInfo] = useState(EMPTY_BUSINESS_INFO);

  async function run() {
    setError(null);
    setBusy(true);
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
    }
  }

  return (
    <Card aria-labelledby="gen-heading">
      <h2 id="gen-heading" className="mb-1 text-lg">
        {hasIcp ? "Start again from your website" : "Create your ICP"}
      </h2>
      <p className="mb-4 text-sm text-muted-aa">
        We read the public pages of your website and keep only what a quote on those pages backs. Everything else is shown as Not known, and you can fill it in. The extra information below is optional. {hasIcp ? "This adds a new version and keeps the old ones." : ""}
      </p>
      {busy ? (
        waiting ? <WaitingForAi info={waiting} /> : <ReadingProgress />
      ) : (
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void run();
          }}
          className="space-y-4"
        >
          {error ? <Alert tone="danger" title="We could not create your ICP">{error.message}</Alert> : null}
          <TextField
            label="Website address"
            name="website_url"
            value={website}
            onChange={(e) => setWebsite(e.target.value)}
            placeholder="yourcompany.com"
            autoComplete="url"
            hint={hasIcp ? "Leave empty to use the website you gave when you signed up." : "Your own website, for example yourcompany.com."}
            error={error?.field}
          />
          <BusinessInfoForm values={info} onChange={setInfo} />
          <Button type="submit">
            <RefreshCw aria-hidden className="size-4" />
            {hasIcp ? "Read my website again" : "Create my ICP"}
          </Button>
        </form>
      )}
    </Card>
  );
}
