import { CircleCheck, History, PencilLine } from "lucide-react";
import { isIcpComplete, type IcpVersion } from "@/lib/contracts/icp";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/States";

const DATE = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });

function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : DATE.format(d);
}

function Summary({ v }: { v: IcpVersion }) {
  const c = v.criteria;
  const rows: [string, string][] = [
    ["Industries", c.industries.length ? c.industries.join(", ") : "Not known"],
    ["Countries", c.countries.length ? c.countries.join(", ") : "Not known"],
    ["Employees", c.employees_min !== undefined && c.employees_max !== undefined ? `${c.employees_min} to ${c.employees_max}` : "Not stated"],
    ["Signals", c.signals.length ? c.signals.join(", ") : "None"],
    ["Exclusions", c.exclusions.length ? c.exclusions.join(", ") : "None"],
    ["Freshness", `${c.freshness_months} months`],
  ];
  return (
    <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
      {rows.map(([k, val]) => (
        <div key={k} className="contents">
          <dt className="text-muted-aa">{k}</dt>
          <dd className="text-ink">{val}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Version history, newest first. Each saved version stays readable; admins can start a new version from an old one. */
export function IcpHistory({ versions, currentVersion }: { versions: IcpVersion[]; currentVersion: number | null }) {
  if (versions.length === 0) {
    return (
      <EmptyState icon={History} title="No versions yet">
        When your ICP is created or edited, version 1 appears here. Every later save adds a new version.
      </EmptyState>
    );
  }
  return (
    <Card aria-labelledby="history-heading">
      <h2 id="history-heading" className="mb-3 text-lg">
        Version history
      </h2>
      <ol className="space-y-3">
        {versions.map((v) => (
          <li key={v.id} className="rounded-control border border-line bg-background p-3">
            <details>
              <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-medium text-ink">Version {v.version}</span>
                <span className="text-sm text-muted-aa">{v.source === "website" ? "Read from your website" : "Edited by you"}</span>
                {v.version === currentVersion ? (
                  <Badge tone="success" icon={CircleCheck} label="Current" description="Research and scoring use this version until a newer one is saved." />
                ) : !isIcpComplete(v) ? (
                  <Badge tone="warning" icon={PencilLine} label="Draft" description="Incomplete: a customer industry or a country was still missing. Research does not use it." />
                ) : null}
                <span className="text-sm text-muted-aa">
                  {formatDate(v.created_at)}
                  {v.created_by ? ` · ${v.created_by}` : ""}
                </span>
              </summary>
              <Summary v={v} />
            </details>
          </li>
        ))}
      </ol>
    </Card>
  );
}
