"use client";

import { useId, useState } from "react";
import type { AuditRowView } from "@/lib/contracts/governance";
import { actionLabel, actionSentence, actorOf, ADMIN_ONLY_NOTE, AUDIT_EMPTY, AUDIT_FILTER_ACTIONS, AUDIT_INTRO, AUDIT_TITLE, auditTime, canSeeAudit, safeDetails, targetOf } from "@/lib/ui/governance";
import { Banner } from "@/components/companies/Banner";
import { Btn } from "@/components/companies/Btn";
import { FIELD_LABEL, INPUT, NOTE } from "@/components/linkedin/parts";
import { useSession } from "@/components/shell/SessionProvider";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { BentoSkeleton } from "@/components/ui/BentoSkeleton";
import { FadeIn, PageHeader } from "@/components/ui/Card";
import { ErrorBox } from "@/components/ui/ErrorBox";
import { NO_FILTERS, useAudit, type AuditFilters } from "./useAudit";

/**
 * The audit log page (FR-LOG-1, FR-LOG-4, FR-LOG-5): who did what and when, newest first, for an Admin only. A Reviewer or Researcher gets one plain note and no request is made. The
 * log holds ids, words and numbers only: `safeDetails` removes any key the contract's pattern refuses a second time, and no profile link, address or message text is ever drawn. Nothing
 * on the page edits or deletes an entry. Milestone 6.
 */

/** The filter row: one action, a start date and an end date. Every box has a visible label; a wrong range is said in words under the boxes. */
export function AuditFilterBar({ value, onChange, rangeError, disabled }: { value: AuditFilters; onChange: (next: AuditFilters) => void; rangeError: string | null; disabled?: boolean }) {
  const id = useId();
  const changed = value.action !== "" || value.from !== "" || value.to !== "";
  return (
    <form
      role="search"
      aria-label="Filter the audit log"
      onSubmit={(e) => e.preventDefault()}
      className="flex flex-wrap items-end gap-4"
    >
      <div className="flex min-w-[14rem] flex-1 flex-col gap-1.5">
        <label htmlFor={`${id}-action`} className={FIELD_LABEL}>
          What happened
        </label>
        <select id={`${id}-action`} value={value.action} disabled={disabled} onChange={(e) => onChange({ ...value, action: e.target.value })} className={INPUT}>
          <option value="">Everything</option>
          {AUDIT_FILTER_ACTIONS.map((a) => (
            <option key={a} value={a}>
              {actionLabel(a)}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-from`} className={FIELD_LABEL}>
          From
        </label>
        <input id={`${id}-from`} type="date" value={value.from} disabled={disabled} max={value.to || undefined} aria-invalid={rangeError ? true : undefined} aria-describedby={rangeError ? `${id}-range` : undefined} onChange={(e) => onChange({ ...value, from: e.target.value })} className={INPUT} />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-to`} className={FIELD_LABEL}>
          To
        </label>
        <input id={`${id}-to`} type="date" value={value.to} disabled={disabled} min={value.from || undefined} aria-invalid={rangeError ? true : undefined} aria-describedby={rangeError ? `${id}-range` : undefined} onChange={(e) => onChange({ ...value, to: e.target.value })} className={INPUT} />
      </div>
      <Btn variant="ghost" onClick={() => onChange(NO_FILTERS)} aria-disabled={!changed || undefined} disabled={!changed}>
        Clear filters
      </Btn>
      {rangeError ? (
        <p id={`${id}-range`} role="alert" className="m-0 basis-full text-[13px] leading-snug font-semibold text-danger">
          {rangeError}
        </p>
      ) : null}
    </form>
  );
}

/** One entry as a table row: when, who, what (a sentence and the action's name), the target and the safe details. */
export function AuditRow({ row }: { row: AuditRowView }) {
  const target = targetOf(row);
  const details = safeDetails(row.details);
  return (
    <tr className="align-top">
      <td className="px-3 py-3 text-[13.5px] whitespace-nowrap text-ink tabular-nums">
        <time dateTime={row.at}>{auditTime(row.at)}</time>
      </td>
      <td className="px-3 py-3 text-[13.5px] text-ink [overflow-wrap:anywhere]">{actorOf(row)}</td>
      <td className="px-3 py-3 text-[13.5px] text-ink">
        <b className="block font-semibold">{actionLabel(row.action)}</b>
        <span className="block text-ink-muted">{actionSentence(row.action)}</span>
      </td>
      <td className="px-3 py-3 text-[13.5px] text-ink [overflow-wrap:anywhere]">{target ?? <span className="text-ink-muted">None</span>}</td>
      <td className="px-3 py-3 text-[13.5px] text-ink [overflow-wrap:anywhere]">
        {details.length === 0 ? (
          <span className="text-ink-muted">None</span>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
            {details.map((d) => (
              <li key={d.key}>
                <span className="text-ink-muted">{d.key.replace(/_/g, " ")}:</span> {d.value}
              </li>
            ))}
          </ul>
        )}
      </td>
    </tr>
  );
}

/** The table of entries, or the plain line that nothing matches. The wide table scrolls in its own region, which the keyboard can reach. */
export function AuditTable({ rows }: { rows: readonly AuditRowView[] }) {
  if (rows.length === 0) return <p className="m-0 text-sm leading-[1.55] text-ink">{AUDIT_EMPTY}</p>;
  return (
    <div role="region" aria-label="Audit log entries" tabIndex={0} className="overflow-x-auto rounded-2xl shadow-[inset_0_0_0_1px_var(--p-line)]">
      <table className="w-full min-w-[44rem] border-collapse text-left">
        <caption className="sr-only">Audit log entries, newest first</caption>
        <thead>
          <tr className="border-b border-line bg-surface-sunken text-[13px] text-ink">
            <th scope="col" className="px-3 py-2.5 font-semibold">
              When
            </th>
            <th scope="col" className="px-3 py-2.5 font-semibold">
              Who
            </th>
            <th scope="col" className="px-3 py-2.5 font-semibold">
              What
            </th>
            <th scope="col" className="px-3 py-2.5 font-semibold">
              About
            </th>
            <th scope="col" className="px-3 py-2.5 font-semibold">
              Details
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((r) => (
            <AuditRow key={r.id} row={r} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** What an Admin sees: the intro, the filters and the entries with "Show older entries". */
export function AuditBody() {
  const [filters, setFilters] = useState<AuditFilters>(NO_FILTERS);
  const model = useAudit(filters, true);
  return (
    <div className="flex flex-col gap-4">
      <Banner tone="info">{AUDIT_INTRO}</Banner>
      <BentoCard title="Entries" description="Newest first. Times are in your own time zone." busy={model.loading}>
        <AuditFilterBar value={filters} onChange={setFilters} rangeError={model.rangeError} />
        {model.error && model.rows.length === 0 ? (
          <ErrorBox className="mx-auto" title="Could not load the log" message={model.error} onRetry={() => void model.reload()} />
        ) : model.loading ? (
          <BentoSkeleton variant="card" label="Loading the audit log…" chartHeight={120} />
        ) : (
          <>
            <AuditTable rows={model.rows} />
            {model.error ? (
              <p role="alert" className="m-0 text-[13px] leading-snug font-semibold text-danger">
                {model.error}
              </p>
            ) : null}
            <p role="status" className={NOTE}>
              {model.rows.length === 1 ? "1 entry shown." : `${model.rows.length} entries shown.`}
              {model.next === null && model.rows.length > 0 ? " That is the end of the log." : ""}
            </p>
            {model.next !== null ? (
              <div>
                <Btn variant="sec" onClick={() => void model.more()} loading={model.loadingMore}>
                  Show older entries
                </Btn>
              </div>
            ) : null}
          </>
        )}
      </BentoCard>
    </div>
  );
}

export function AuditPage() {
  const { me } = useSession();
  const admin = canSeeAudit(me?.roles);
  return (
    <FadeIn>
      <PageHeader title={AUDIT_TITLE} description="Who did what in your organization, and when." />
      {admin ? (
        <AuditBody />
      ) : (
        <Banner tone="info" title="Admins only">
          {ADMIN_ONLY_NOTE}
        </Banner>
      )}
    </FadeIn>
  );
}
