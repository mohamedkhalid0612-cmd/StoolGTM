"use client";

import Link from "next/link";
import { CircleCheck, Hourglass, TriangleAlert, type LucideIcon } from "lucide-react";
import type { CapState, UsageLine, UsageView } from "@/lib/contracts/governance";
import { CAP_STATE_WORDS, explanationOf, METRIC_WORDS, orderedLines, periodLabel, usageNumbers, usagePercent, USAGE_RESET_NOTE, USAGE_RUNNING_NOTE, WARNING_PERCENT } from "@/lib/ui/governance";
import { Banner } from "@/components/companies/Banner";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { BentoCell, BentoGrid } from "@/components/ui/bento/BentoGrid";
import { BentoSkeleton } from "@/components/ui/BentoSkeleton";
import { FadeIn, PageHeader } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import { ProgressBar } from "@/components/ui/charts/ProgressBar";
import { ErrorBox } from "@/components/ui/ErrorBox";
import { useUsage } from "./useUsage";

/**
 * The usage page (FR-CAP-1..3, US15): one card for each limit of the organization with how much is used, a bar, the state in words and one sentence about what the number means. Every
 * role may open it; it shows numbers only. The state is an icon and words, never colour alone (NFR-A11Y-3). Milestone 6.
 */
const STATE_ICON: Record<CapState, LucideIcon> = { OK: CircleCheck, WARNING: TriangleAlert, REACHED: Hourglass };
const STATE_TONE = { success: "success", warning: "warning", danger: "danger" } as const;

export function CapStateChip({ state }: { state: CapState }) {
  const w = CAP_STATE_WORDS[state];
  return <Chip tone={STATE_TONE[w.tone]} icon={STATE_ICON[state]} label={w.label} description={w.description} />;
}

/** One limit: the numbers, the bar and the sentence. The bar is amber from the warning on; the words say it too. */
export function UsageLineCard({ line }: { line: UsageLine }) {
  const words = METRIC_WORDS[line.metric];
  const percent = usagePercent(line);
  return (
    <BentoCard title={words.title} titleAs="h3" description={words.unit} actions={<CapStateChip state={line.state} />}>
      <p className="m-0 text-[2rem] leading-none font-medium tracking-[-0.02em] text-ink tabular-nums">
        {line.used.toLocaleString("en-GB")}
        <span className="text-base font-normal text-ink-muted"> of {line.limit.toLocaleString("en-GB")}</span>
      </p>
      <ProgressBar value={line.used} max={Math.max(line.limit, 1)} tone={line.state === "OK" ? "default" : "warning"} ariaLabel={`${words.title}: ${usageNumbers(line)} used, ${percent}%. ${CAP_STATE_WORDS[line.state].label}.`} />
      <p className="m-0 text-[13.5px] leading-snug text-ink-muted">{explanationOf(line)}</p>
    </BentoCard>
  );
}

/** The cards and the two notes under them. Pure of requests, so it is tested with the markup alone. */
export function UsageBody({ view }: { view: UsageView }) {
  const lines = orderedLines(view);
  const attention = lines.filter((l) => l.state !== "OK");
  return (
    <div className="flex flex-col gap-4">
      {attention.length > 0 ? (
        <Banner tone={attention.some((l) => l.state === "REACHED") ? "danger" : "warn"} title={attention.some((l) => l.state === "REACHED") ? "A limit is full" : `You have used ${WARNING_PERCENT}% or more of a limit`}>
          {attention.map((l) => METRIC_WORDS[l.metric].title).join(", ")}. {USAGE_RUNNING_NOTE}
        </Banner>
      ) : null}
      <BentoGrid>
        {lines.map((l) => (
          <BentoCell key={l.metric} span={{ md: 3, xl: 4 }}>
            <UsageLineCard line={l} />
          </BentoCell>
        ))}
      </BentoGrid>
      <p className="m-0 text-[13px] leading-snug text-ink-muted">{USAGE_RESET_NOTE}</p>
    </div>
  );
}

export function UsagePage() {
  const model = useUsage();
  return (
    <FadeIn>
      <PageHeader
        title="Usage and limits"
        description={model.usage ? `What your organization has used in ${periodLabel(model.usage.period)}, and the limits. You are warned at ${WARNING_PERCENT}% and new work is refused at 100%.` : `What your organization has used this month, and the limits. You are warned at ${WARNING_PERCENT}% and new work is refused at 100%.`}
        action={
          <Link href="/dashboard" className="inline-flex min-h-11 items-center text-sm font-semibold text-link underline underline-offset-[3px]">
            Back to Home
          </Link>
        }
      />
      {model.error && !model.usage ? (
        <ErrorBox className="mx-auto" title="Could not load the usage" message={model.error} onRetry={() => void model.reload()} />
      ) : model.usage ? (
        <UsageBody view={model.usage} />
      ) : (
        <BentoSkeleton label="Loading the usage…" />
      )}
    </FadeIn>
  );
}
