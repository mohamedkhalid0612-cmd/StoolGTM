import Link from "next/link";
import type { DraftHistoryItem } from "@/lib/contracts/draft";
import { shortDate } from "@/lib/ui/approvals";
import { releasedByAutopilot } from "@/lib/ui/autopilot";
import { AutopilotBadge } from "@/components/autopilot/parts";
import { Btn } from "@/components/companies/Btn";
import { ReplyTag } from "@/components/outreach/parts";
import { StatusBadge } from "@/components/ui/StatusBadge";

/**
 * The follow-up message of a company on the company page (CR-015 phase D): the newest version with a link to open it, then the earlier versions, newest first.
 * It only lists. A follow-up is written from the Outreach page (the sent first message is where the request starts), so there is no write button here.
 * `versions` is the follow-up chain (sequence 2), newest first, and is never empty. CR-018 F4: with `kind="reply"` the same list shows the answers to replies (sequence 3), each with the Reply tag.
 */
export function FollowUpChain({ versions, kind = "follow_up" }: { versions: readonly DraftHistoryItem[]; kind?: "follow_up" | "reply" }) {
  const [newest, ...earlier] = versions;
  if (!newest) return null;
  const reply = kind === "reply";
  return (
    <div className="flex flex-col gap-2.5">
      <h3 className="m-0 text-[13px] font-semibold text-ink-muted">{reply ? "Answers to replies" : "Follow-up message"}</h3>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <b className="text-sm font-semibold text-ink">Version {newest.version}</b>
        {reply ? <ReplyTag /> : null}
        <StatusBadge status={newest.state} />
        {releasedByAutopilot(newest) ? <AutopilotBadge /> : null}
        <span className="text-[13px] text-ink-muted">{shortDate(newest.created_at)}</span>
        <Btn variant="sec" size="sm" href={`/approvals/${encodeURIComponent(newest.id)}`} className="ml-auto">
          {reply ? "Open the answer" : "Open the follow-up draft"}
        </Btn>
      </div>
      {earlier.length > 0 ? (
        <ol aria-label={reply ? "Earlier answers, newest first" : "Earlier follow-up versions, newest first"} className="m-0 flex list-none flex-col gap-1.5 p-0">
          {earlier.map((v) => (
            <li key={v.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl px-3.5 py-1.5 shadow-[inset_0_0_0_1px_var(--p-line)]">
              <Link href={`/approvals/${encodeURIComponent(v.id)}`} className="inline-flex min-h-11 items-center text-sm font-semibold text-link underline underline-offset-[3px]">
                Version {v.version}
              </Link>
              {reply ? <ReplyTag /> : null}
              <StatusBadge status={v.state} />
              {releasedByAutopilot(v) ? <AutopilotBadge /> : null}
              <span className="ml-auto text-[13px] text-ink-muted">{shortDate(v.created_at)}</span>
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}
