"use client";

import { useId, useState } from "react";
import { Scale } from "lucide-react";
import type { FindingView, ScoreResult } from "@/lib/contracts/evidence";
import { api } from "@/lib/ui/api";
import { fieldName, formatDate, type ConflictGroup } from "@/lib/ui/evidence";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Alert } from "@/components/ui/States";
import { safeHttpUrl } from "@/components/ui/ProvenanceBadge";

function FactDetails({ finding, id }: { finding: FindingView; id: string }) {
  const href = safeHttpUrl(finding.source_url);
  return (
    <div id={id} className="mt-2 space-y-1.5 pl-7 text-sm">
      {finding.snippet ? <blockquote className="border-l-2 border-line pl-3 text-ink">“{finding.snippet}”</blockquote> : null}
      <p className="text-xs text-muted-aa">
        {href ? (
          <a href={href} target="_blank" rel="noopener noreferrer" className="font-medium break-all">
            View source on {new URL(href).host}
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        ) : (
          "No source address"
        )}
        {finding.published_on ? ` · Published ${formatDate(finding.published_on)}` : ""}
      </p>
    </div>
  );
}

function Group({ group, canChoose, busy, onChoose }: { group: ConflictGroup; canChoose: boolean; busy: boolean; onChoose: (id: string) => void }) {
  const [picked, setPicked] = useState<string | null>(null);
  const base = useId();
  const name = fieldName(group.field);
  return (
    <fieldset disabled={busy} className="space-y-3">
      <legend className="text-sm font-medium text-ink">Two pages disagree on the {name}. Which one is right?</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        {group.findings.map((f) => {
          const detailsId = `${base}-${f.id}`;
          return (
            <div key={f.id} className={`rounded-control border p-4 ${picked === f.id ? "border-secondary bg-secondary/5" : "border-line"}`}>
              {canChoose ? (
                <label className="flex min-h-11 cursor-pointer items-start gap-3 text-sm font-medium text-ink">
                  <input type="radio" name={`${base}-choice`} value={f.id} checked={picked === f.id} onChange={() => setPicked(f.id)} aria-describedby={detailsId} className="mt-0.5 size-5 shrink-0 accent-secondary" />
                  <span>{f.claim}</span>
                </label>
              ) : (
                <p className="pl-0.5 text-sm font-medium text-ink">{f.claim}</p>
              )}
              <FactDetails finding={f} id={detailsId} />
            </div>
          );
        })}
      </div>
      {canChoose ? (
        <Button disabled={!picked} onClick={() => picked && onChoose(picked)}>
          Use the chosen fact
        </Button>
      ) : null}
    </fieldset>
  );
}

/**
 * Conflict resolution (AC17, AC18): the two facts side by side with their sources. An admin or reviewer picks the one that is right
 * and confirms; the server marks the other rejected and scores the company again. A researcher sees the same facts read-only.
 */
export function ConflictResolution({ companyId, groups, canChoose, onResolved }: { companyId: string; groups: ConflictGroup[]; canChoose: boolean; onResolved: (r: ScoreResult) => void }) {
  const [pending, setPending] = useState<{ id: string; claim: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    if (!pending) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api.resolveConflict(companyId, { finding_id: pending.id });
      setPending(null);
      onResolved(result);
    } catch (e) {
      setPending(null);
      setError(e instanceof Error ? e.message : "That did not work. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  if (groups.length === 0) return null;
  return (
    <div className="space-y-4 rounded-control border border-warning/40 bg-warning-soft p-4" aria-labelledby="conflict-heading" role="group">
      <div className="flex items-center gap-2">
        <Scale aria-hidden className="size-5 text-warning" />
        <h3 id="conflict-heading" className="text-base font-medium text-ink">
          A person needs to choose
        </h3>
      </div>
      <p className="text-sm text-ink">
        {canChoose
          ? "Neither fact is used until you choose. The one you pick becomes citable, the other is rejected, and the company is scored again."
          : "Neither fact is used until a reviewer or admin chooses. You can read both here, but only they can decide."}
      </p>
      {error ? (
        <Alert tone="danger" title="Not changed">
          {error}
        </Alert>
      ) : null}
      {groups.map((g) => (
        <Group key={g.field} group={g} canChoose={canChoose} busy={busy} onChoose={(id) => setPending({ id, claim: g.findings.find((f) => f.id === id)?.claim ?? "" })} />
      ))}
      <ConfirmDialog open={pending !== null} title="Use this fact?" confirmLabel="Yes, use this fact" busy={busy} onConfirm={() => void confirm()} onCancel={() => setPending(null)}>
        You are saying “{pending?.claim}” is right. The other fact will be rejected and the score is calculated again. This is recorded with your name.
      </ConfirmDialog>
    </div>
  );
}
