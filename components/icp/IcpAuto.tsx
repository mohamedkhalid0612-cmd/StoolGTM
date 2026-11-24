"use client";

import { useEffect, useState } from "react";
import { CircleCheck, Globe, Lightbulb, RefreshCw } from "lucide-react";
import type { IcpEvidence, IcpVersion } from "@/lib/contracts/icp";
import { ApiClientError } from "@/lib/ui/api";
import { generateIcpAndWait, type WaitingInfo } from "@/lib/ui/icp-generate";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { TextField } from "@/components/ui/Field";
import { Alert } from "@/components/ui/States";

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

const FIELD_LABEL: Record<IcpEvidence["field"], string> = {
  industries: "Industries",
  countries: "Countries",
  employees: "Company size",
  signals: "Signals",
  exclusions: "Exclusions",
};

function valueOf(v: IcpVersion, field: IcpEvidence["field"]): string {
  const c = v.criteria;
  switch (field) {
    case "industries":
      return c.industries.join(", ");
    case "countries":
      return c.countries.join(", ");
    case "employees":
      return `${c.employees_min} to ${c.employees_max} employees`;
    case "signals":
      return c.signals.length ? c.signals.join(", ") : "None";
    case "exclusions":
      return c.exclusions.length ? c.exclusions.join(", ") : "None";
  }
}

/** The current ICP with, for each answer, what backs it: a verified quote from the client's site, or an AI guess. */
export function IcpSummaryCard({ version }: { version: IcpVersion }) {
  const fromWebsite = version.source === "website";
  const fields = Object.keys(FIELD_LABEL) as IcpEvidence["field"][];
  return (
    <Card aria-labelledby="icp-summary-heading">
      <div className="mb-1 flex flex-wrap items-center gap-3">
        <h2 id="icp-summary-heading" className="text-lg">
          Your ideal customer
        </h2>
        <Badge tone="success" icon={CircleCheck} label={`Version ${version.version}`} description="Research and scoring use this version." />
      </div>
      <p className="mb-4 text-sm text-muted-aa">
        {fromWebsite
          ? "Created automatically from your website. Research already uses it. Check it and adjust only what looks wrong."
          : "Entered by hand. Research uses it."}
      </p>
      <dl className="space-y-4">
        {fields.map((f) => {
          const ev = version.evidence.find((e) => e.field === f);
          return (
            <div key={f} className="rounded-control border border-line bg-background p-3">
              <dt className="flex flex-wrap items-center gap-2 text-sm text-muted-aa">
                {FIELD_LABEL[f]}
                {fromWebsite && ev ? (
                  ev.basis === "stated" ? (
                    <Badge tone="success" icon={Globe} label="From your website" description="A quote on your website supports this." />
                  ) : (
                    <Badge tone="warning" icon={Lightbulb} label="AI guess, not verified" description="No quote on your website says this. Check it." />
                  )
                ) : null}
              </dt>
              <dd className="mt-1 text-base text-ink">{valueOf(version, f)}</dd>
              {ev?.basis === "stated" && ev.snippet ? (
                <blockquote className="mt-2 border-l-4 border-line pl-3 text-sm text-muted-aa">
                  &ldquo;{ev.snippet}&rdquo;
                  {ev.source_url ? (
                    <>
                      {" "}
                      <a href={ev.source_url} target="_blank" rel="noopener noreferrer">
                        View source<span className="sr-only"> (opens in a new tab)</span>
                      </a>
                    </>
                  ) : null}
                </blockquote>
              ) : null}
              {ev?.basis === "inferred" && ev.note ? <p className="mt-2 text-sm text-muted-aa">{ev.note}</p> : null}
            </div>
          );
        })}
      </dl>
    </Card>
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

  async function run() {
    setError(null);
    setBusy(true);
    try {
      const res = await generateIcpAndWait(website.trim() ? { website_url: website.trim() } : {}, setWaiting);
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
        {hasIcp ? "Read your website again" : "Create your ICP from your website"}
      </h2>
      <p className="mb-4 text-sm text-muted-aa">
        We read the public pages of your website and work out who you sell to. No form to fill in. {hasIcp ? "This adds a new version and keeps the old ones." : ""}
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
          <Button type="submit">
            <RefreshCw aria-hidden className="size-4" />
            {hasIcp ? "Read my website again" : "Create my ICP"}
          </Button>
        </form>
      )}
    </Card>
  );
}
