import Link from "next/link";
import type { DraftHistoryItem } from "@/lib/contracts/draft";
import { shortDate } from "@/lib/ui/approvals";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { StatusBadge } from "@/components/ui/StatusBadge";

/**
 * The versions of this company's draft, newest first. Only the newest version can be approved, edited or copied; the others stay as history (m5-kickoff
 * decision 8). The one you are reading is marked, the others open it. CR-015 phase D: the list is the versions of ONE chain (the first message or its
 * follow-up, `chainOf`), and a follow-up says so in the description.
 */
export function Versions({ versions, currentId, followUp = false, reply = false }: { versions: readonly DraftHistoryItem[] | null; currentId: string; followUp?: boolean; reply?: boolean }) {
  return (
    <BentoCard title="Versions" description={followUp ? "Every version of this follow-up. Only the newest can be acted on." : reply ? "Every version of this answer. Only the newest can be acted on." : "Every version of this company's draft. Only the newest can be acted on."} bodyClassName="gap-2">
      {versions === null ? (
        <p role="status" className="m-0 text-sm text-ink-muted">
          Reading the versions…
        </p>
      ) : versions.length === 0 ? (
        <p className="m-0 text-sm text-ink-muted">No versions yet.</p>
      ) : (
        <ol aria-label="Versions, newest first" className="m-0 flex list-none flex-col gap-1.5 p-0">
          {versions.map((v, i) => {
            const here = v.id === currentId;
            return (
              <li key={v.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl px-3.5 py-2.5 shadow-[inset_0_0_0_1px_var(--p-line)]" aria-current={here ? "true" : undefined}>
                {here ? (
                  <b className="text-sm font-semibold text-ink">Version {v.version} (you are here)</b>
                ) : (
                  <Link href={`/approvals/${encodeURIComponent(v.id)}`} className="inline-flex min-h-11 items-center text-sm font-semibold text-link underline underline-offset-[3px]">
                    Version {v.version}
                  </Link>
                )}
                {i === 0 ? <span className="text-xs font-semibold text-ink-muted">Newest</span> : null}
                <StatusBadge status={v.state} />
                <span className="ml-auto text-[13px] text-ink-muted">{shortDate(v.created_at)}</span>
              </li>
            );
          })}
        </ol>
      )}
    </BentoCard>
  );
}
