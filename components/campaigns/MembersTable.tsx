"use client";

import Link from "next/link";
import { UserMinus } from "lucide-react";
import type { CampaignCompanyRow } from "@/lib/contracts/campaign";
import { Btn } from "@/components/companies/Btn";
import { OutcomeChip } from "@/components/outreach/parts";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { CAMPAIGN_NAME_LINK } from "./parts";

const companyHref = (r: CampaignCompanyRow) => `/companies/${encodeURIComponent(r.company_id)}`;

/** The draft state of a member in words and an icon, or a muted "No draft yet". */
function DraftState({ row }: { row: CampaignCompanyRow }) {
  return row.draft_state ? <StatusBadge status={row.draft_state} /> : <span className="text-ink-muted">No draft yet</span>;
}

/** Where the message sent in this campaign stands: the outcome chip, or "No message sent" when nothing was marked as sent while the company was in it. */
function Outcome({ row }: { row: CampaignCompanyRow }) {
  return row.sent ? <OutcomeChip outcome={row.outcome} /> : <span className="text-ink-muted">No message sent</span>;
}

function RemoveButton({ row, onRemove, removing }: { row: CampaignCompanyRow; onRemove: (r: CampaignCompanyRow) => void; removing: string | null }) {
  return (
    <Btn size="sm" variant="sec" loading={removing === row.company_id} disabled={removing !== null && removing !== row.company_id} onClick={() => onRemove(row)} aria-label={`Remove ${row.name} from this campaign`}>
      <UserMinus aria-hidden className="size-4" />
      Remove
    </Btn>
  );
}

/**
 * The member companies as a table from 768 px up: the company (a link to its page), domain, country, status, the state of its newest draft, whether a message was
 * sent in this campaign and its outcome. `onRemove` is given only to a person who may change an ACTIVE campaign (the server's `can_manage`): then each row has a
 * Remove button named for its company.
 */
export function MembersTable({ rows, onRemove, removing }: { rows: readonly CampaignCompanyRow[]; onRemove: ((r: CampaignCompanyRow) => void) | null; removing: string | null }) {
  return (
    <div role="region" aria-label="Companies in this campaign" tabIndex={0} className="relative overflow-x-auto rounded-2xl shadow-[inset_0_0_0_1px_var(--p-line)] max-md:hidden">
      <table className="w-full min-w-[60rem] border-collapse text-[13.5px]">
        <caption className="sr-only">Companies in this campaign, newest added first, with their status, their draft, whether a message was sent and its outcome</caption>
        <thead>
          <tr className="bg-surface-sunken text-xs font-semibold whitespace-nowrap text-ink-muted">
            <th scope="col" className="px-3.5 py-3 text-left font-semibold">Company</th>
            <th scope="col" className="px-3 py-3 text-left font-semibold">Domain</th>
            <th scope="col" className="px-3 py-3 text-left font-semibold">Country</th>
            <th scope="col" className="px-3 py-3 text-left font-semibold">Status</th>
            <th scope="col" className="px-3 py-3 text-left font-semibold">Draft</th>
            <th scope="col" className="px-3 py-3 text-left font-semibold">Sent</th>
            <th scope="col" className="px-3 py-3 text-left font-semibold">Outcome</th>
            {onRemove ? (
              <th scope="col" className="px-3 py-3 text-right font-semibold">
                <span className="sr-only">Remove</span>
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.company_id} className="border-t border-line align-top leading-6">
              <th scope="row" className="min-w-[180px] px-3.5 py-3 text-left font-normal text-ink">
                <Link href={companyHref(r)} className={CAMPAIGN_NAME_LINK}>
                  {r.name}
                </Link>
              </th>
              <td className="px-3 py-3 [overflow-wrap:anywhere]">{r.domain}</td>
              <td className="px-3 py-3">{r.country}</td>
              <td className="px-3 py-3">
                <StatusBadge status={r.status} />
              </td>
              <td className="px-3 py-3">
                <DraftState row={r} />
              </td>
              <td className="px-3 py-3 whitespace-nowrap">{r.sent ? "Yes" : "No"}</td>
              <td className="px-3 py-3">
                <Outcome row={r} />
              </td>
              {onRemove ? (
                <td className="px-3 py-2 text-right">
                  <RemoveButton row={r} onRemove={onRemove} removing={removing} />
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The same companies as cards on a phone. */
export function MembersCards({ rows, onRemove, removing }: { rows: readonly CampaignCompanyRow[]; onRemove: ((r: CampaignCompanyRow) => void) | null; removing: string | null }) {
  return (
    <ul aria-label="Companies in this campaign" className="m-0 flex list-none flex-col gap-3 p-0 md:hidden">
      {rows.map((r) => (
        <li key={r.company_id}>
          <article className="flex flex-col gap-1.5 rounded-2xl p-4 shadow-[inset_0_0_0_1px_var(--p-line)]">
            <Link href={companyHref(r)} className="inline-flex min-h-11 items-center self-start text-[15.5px] font-semibold text-link underline underline-offset-[3px] [overflow-wrap:anywhere]">
              {r.name}
            </Link>
            <span className="-mt-1 block text-[13.5px] text-ink-muted [overflow-wrap:anywhere]">
              {r.domain} · {r.country}
            </span>
            <dl className="m-0 mt-1 grid grid-cols-2 gap-x-4 gap-y-3">
              <div className="flex min-w-0 flex-col gap-1">
                <dt className="text-[12.5px] text-ink-muted">Status</dt>
                <dd className="m-0 text-sm font-medium">
                  <StatusBadge status={r.status} />
                </dd>
              </div>
              <div className="flex min-w-0 flex-col gap-1">
                <dt className="text-[12.5px] text-ink-muted">Draft</dt>
                <dd className="m-0 text-sm font-medium">
                  <DraftState row={r} />
                </dd>
              </div>
              <div className="flex min-w-0 flex-col gap-0.5">
                <dt className="text-[12.5px] text-ink-muted">Sent</dt>
                <dd className="m-0 text-sm font-medium">{r.sent ? "Yes" : "No"}</dd>
              </div>
              <div className="flex min-w-0 flex-col gap-1">
                <dt className="text-[12.5px] text-ink-muted">Outcome</dt>
                <dd className="m-0 text-sm font-medium">
                  <Outcome row={r} />
                </dd>
              </div>
            </dl>
            {onRemove ? (
              <div className="mt-1">
                <RemoveButton row={r} onRemove={onRemove} removing={removing} />
              </div>
            ) : null}
          </article>
        </li>
      ))}
    </ul>
  );
}
