"use client";

import { useId, useState } from "react";
import { Scale } from "lucide-react";
import type { FindingView, ScoreResult } from "@/lib/contracts/evidence";
import { api } from "@/lib/ui/api";
import { fieldName, formatDate, type ConflictGroup } from "@/lib/ui/evidence";
import { cx } from "@/lib/ui/cx";
import { Banner } from "@/components/companies/Banner";
import { Btn } from "@/components/companies/Btn";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { safeHttpUrl } from "@/components/ui/ProvenanceBadge";

function FactDetails({ finding, id }: { finding: FindingView; id: string }) {
  const href = safeHttpUrl(finding.source_url);
  return (
    <div id={id} className="mt-1 flex flex-col gap-1.5 text-sm">
      {finding.snippet ? <blockquote className="m-0 border-l-2 border-line-strong pl-3 text-[13.5px] leading-normal text-pretty text-ink">“{finding.snippet}”</blockquote> : null}
      <p className="m-0 text-[12.5px] text-ink-muted">
        {href ? (
          <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center font-semibold break-all text-link underline underline-offset-[3px]">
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
    <fieldset disabled={busy} className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
      <legend className="mb-2.5 p-0 text-sm font-semibold text-ink">Two pages disagree on the {name}. Which one is right?</legend>
      <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
        {group.findings.map((f) => {
          const detailsId = `${base}-${f.id}`;
          return (
            <div key={f.id} className={cx("flex min-w-0 flex-col gap-1.5 rounded-[14px] bg-surface px-3.5 pt-1.5 pb-2.5", picked === f.id ? "shadow-[inset_0_0_0_2px_var(--p-brand)]" : "shadow-[inset_0_0_0_1px_var(--p-line-strong)]")}>
              {canChoose ? (
                <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm text-ink">
                  <input type="radio" name={`${base}-choice`} value={f.id} checked={picked === f.id} onChange={() => setPicked(f.id)} aria-describedby={detailsId} className="size-[18px] shrink-0 accent-brand" />
                  <b className="font-semibold">{f.claim}</b>
                </label>
              ) : (
                <b className="block py-2.5 text-sm font-semibold text-ink">{f.claim}</b>
              )}
              <FactDetails finding={f} id={detailsId} />
            </div>
          );
        })}
      </div>
      {canChoose ? (
        <Btn variant="pri" className="self-start" disabled={!picked} onClick={() => picked && onChoose(picked)}>
          Use the chosen fact
        </Btn>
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
    <div className="flex flex-col gap-3 rounded-[18px] bg-warning-soft p-4 shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--p-warning)_30%,transparent)]" aria-labelledby="conflict-heading" role="group">
      <div className="flex items-center gap-2 text-warning">
        <Scale aria-hidden className="size-5" />
        <h3 id="conflict-heading" className="m-0 text-base font-semibold text-ink">
          A person needs to choose
        </h3>
      </div>
      <p className="m-0 text-sm leading-[1.55] text-ink">
        {canChoose
          ? "Neither fact is used until you choose. The one you pick becomes citable, the other is rejected, and the company is scored again."
          : "Neither fact is used until a reviewer or admin chooses. You can read both here, but only they can decide."}
      </p>
      {error ? (
        <Banner tone="danger" title="Not changed">
          {error}
        </Banner>
      ) : null}
      {groups.map((g) => (
        <Group key={g.field} group={g} canChoose={canChoose} busy={busy} onChoose={(id) => setPending({ id, claim: g.findings.find((f) => f.id === id)?.claim ?? "" })} />
      ))}
      <ConfirmDialog open={pending !== null} title="Use this fact?" confirmLabel="Yes, use this fact" confirmVariant="primary" busy={busy} onConfirm={() => void confirm()} onCancel={() => setPending(null)}>
        You are saying “{pending?.claim}” is right. The other fact will be rejected and the score is calculated again. This is recorded with your name.
      </ConfirmDialog>
    </div>
  );
}
