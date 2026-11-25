import { History } from "lucide-react";
import type { IcpVersion } from "@/lib/contracts/icp";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/States";
import { CircleCheck } from "lucide-react";

const DATE = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });

function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : DATE.format(d);
}

function Summary({ v }: { v: IcpVersion }) {
  const c = v.criteria;
  const rows: [string, string][] = [
    ["Industries", c.industries.join(", ")],
    ["Countries", c.countries.join(", ")],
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
export function IcpHistory({ versions, canEdit, onUse }: { versions: IcpVersion[]; canEdit: boolean; onUse: (v: IcpVersion) => void }) {
  if (versions.length === 0) {
    return (
      <EmptyState icon={History} title="No versions yet">
        When an admin saves the ICP, version 1 appears here. Every later save adds a new version.
      </EmptyState>
    );
  }
  const latest = Math.max(...versions.map((v) => v.version));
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
                <span className="text-sm text-muted-aa">{v.source === "website" ? "From your website" : "Edited by hand"}</span>
                {v.version === latest ? (
                  <Badge tone="success" icon={CircleCheck} label="Current" description="Research and scoring use this version until a newer one is saved." />
                ) : null}
                <span className="text-sm text-muted-aa">
                  {formatDate(v.created_at)}
                  {v.created_by ? ` · ${v.created_by}` : ""}
                </span>
              </summary>
              <Summary v={v} />
              {canEdit ? (
                <Button variant="secondary" className="mt-3" onClick={() => onUse(v)}>
                  Start a new version from this one
                </Button>
              ) : null}
            </details>
          </li>
        ))}
      </ol>
    </Card>
  );
}
