import { ChevronDown, CircleCheck, History, PencilLine } from "lucide-react";
import { isIcpComplete, type IcpVersion } from "@/lib/contracts/icp";
import { savedBy } from "@/lib/ui/api-cr012-icp";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { TipChip } from "./parts";

const DATE = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });

function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : DATE.format(d);
}

function Summary({ v }: { v: IcpVersion }) {
  const c = v.criteria;
  const rows: [string, string][] = [
    ["Industries", c.industries.length ? c.industries.join(", ") : "Not known"],
    ...(c.company_stage === "startup" ? [["Company stage", "Startup"] as [string, string]] : []),
    ["Countries", c.countries.length ? c.countries.join(", ") : "Not known"],
    ["Employees", c.employee_size_mode === "role_selection" ? "Used for contact selection" : c.employees_min !== undefined && c.employees_max !== undefined ? `${c.employees_min} to ${c.employees_max}` : "Not stated"],
    ["Signals", c.signals.length ? c.signals.join(", ") : "None"],
    ["Exclusions", c.exclusions.length ? c.exclusions.join(", ") : "None"],
    ["Freshness", `${c.freshness_months} months`],
  ];
  return (
    <dl className="m-0 mb-3.5 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[13.5px]">
      {rows.map(([k, val]) => (
        <div key={k} className="contents">
          <dt className="text-ink-muted">{k}</dt>
          <dd className="m-0 text-ink">{val}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Version history, newest first (ICP choices H1 and Restore). Each saved version stays readable and the list stays read-only: no restore, compare or delete.
 * Each row says how the version was made ("Read from your website" or "Changed on this page", never "Edited by you": another admin may have saved it),
 * when, and by whom as an email when the server sends one (`created_by_email`); the internal user id is never shown.
 */
export function IcpHistory({ versions, currentVersion }: { versions: IcpVersion[]; currentVersion: number | null }) {
  return (
    <BentoCard
      title={
        <span className="flex items-center gap-2.5">
          <History aria-hidden className="size-5 shrink-0 text-link" />
          Version history
        </span>
      }
      titleAs="h3"
    >
      {versions.length === 0 ? (
        <p className="m-0 text-sm text-ink-muted">When your ICP is created or edited, version 1 appears here. Every later save adds a new version.</p>
      ) : (
        <ol className="m-0 flex list-none flex-col gap-2 p-0">
          {versions.map((v) => {
            const who = savedBy(v);
            return (
              <li key={v.id} className="rounded-[14px] bg-surface-sunken px-3.5">
                <details className="group">
                  <summary className="relative flex min-h-12 cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-0.5 py-1.5 pr-8 [&::-webkit-details-marker]:hidden">
                    <b className="text-[14.5px] font-semibold text-ink">Version {v.version}</b>
                    <span className="text-[13px] text-ink-muted">{who.how}</span>
                    {v.version === currentVersion ? (
                      <TipChip tone="ok" icon={CircleCheck} label="Current" description="Research and scoring use this version until a newer one is saved." />
                    ) : !isIcpComplete(v) ? (
                      <TipChip tone="warn" icon={PencilLine} label="Draft" description="Incomplete: a customer industry or a country was still missing. Research does not use it." />
                    ) : null}
                    <span className="text-[13px] text-ink-muted">
                      {formatDate(v.created_at)}
                      {who.email ? ` · ${who.email}` : ""}
                    </span>
                    <ChevronDown aria-hidden className="absolute top-1/2 right-0 size-4 -translate-y-1/2 text-ink-muted transition-transform group-open:rotate-180" />
                  </summary>
                  <Summary v={v} />
                </details>
              </li>
            );
          })}
        </ol>
      )}
    </BentoCard>
  );
}
