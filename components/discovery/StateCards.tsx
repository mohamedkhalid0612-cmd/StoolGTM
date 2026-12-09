import { Building2, CircleAlert, Clock, SearchX, Target, TriangleAlert, type LucideIcon } from "lucide-react";
import { ActionButton } from "./ActionButton";
import { Banner } from "./Banner";
import { DCard, CardTitle } from "./DCard";

/**
 * The cards that say what state the search is in (Find companies board): searching, searching for a long time, failed, out of date, found no companies, and
 * the two "not ready" cards. Each takes the left 8 of 12 columns beside the Searches card from 1,280 px, and is one full-width card below that.
 */

/** "Searching the web for companies like your customers…" with a spinner, "Started at 08:55" (choice E1) and, after 3 minutes, the amber "taking longer" message. */
export function SearchingCard({ startedAt, takesLong }: { startedAt: string; takesLong: boolean }) {
  return (
    <DCard as="div" className="items-center justify-center gap-2.5 text-center">
      <span aria-hidden className="mb-1 inline-block size-10 shrink-0 animate-spin rounded-full border-4 border-brand/20 border-t-brand" />
      <p className="m-0 text-[17px] font-medium text-pretty">Searching the web for companies like your customers…</p>
      <p className="m-0 max-w-[640px] text-sm text-pretty text-ink-muted">You can leave this page and come back. The search keeps running and the shortlist will be here.</p>
      {startedAt ? (
        <p className="m-0 inline-flex items-center gap-1.5 text-[13.5px] text-ink-muted">
          <Clock aria-hidden className="size-3.5" />
          Started at {startedAt}
        </p>
      ) : null}
      {takesLong ? (
        <Banner tone="warning" title="This is taking longer than usual" className="mt-1.5 self-stretch text-left">
          Keep this page open or come back later. If nothing changes, reload the page.
        </Banner>
      ) : null}
    </DCard>
  );
}

function IconCircle({ icon: Icon, tone }: { icon: LucideIcon; tone: "danger" | "warning" }) {
  return (
    <span aria-hidden className={`inline-flex size-[52px] shrink-0 items-center justify-center rounded-full ${tone === "danger" ? "bg-danger-soft text-danger" : "bg-warning-soft text-warning"}`}>
      <Icon className="size-6" strokeWidth={1.8} />
    </span>
  );
}

/** "The search did not finish" with the server's own reason. Read out at once, like today's red alert. */
export function FailedCard({ message }: { message: string }) {
  return (
    <DCard as="div" role="alert" className="items-center justify-center gap-2.5 text-center">
      <IconCircle icon={CircleAlert} tone="danger" />
      <CardTitle>The search did not finish</CardTitle>
      <p className="m-0 max-w-[640px] text-[14.5px] leading-relaxed text-pretty">{message}</p>
    </DCard>
  );
}

/** "This shortlist is out of date": the ICP or the selected offer changed after the search. A polite status, as today. */
export function StaleCard() {
  return (
    <DCard as="div" role="status" className="items-center justify-center gap-2.5 text-center">
      <IconCircle icon={TriangleAlert} tone="warning" />
      <CardTitle>This shortlist is out of date</CardTitle>
      <p className="m-0 max-w-[640px] text-[14.5px] leading-relaxed text-pretty">
        Your ICP or your selected offer changed after this search. You cannot confirm it. Find companies again to get a new shortlist.
      </p>
    </DCard>
  );
}

/** The dashed message box: an icon, a short title, a muted line and one action. */
export function DashedState({ icon: Icon, title, children, action }: { icon: LucideIcon; title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 rounded-[18px] border-[1.5px] border-dashed border-line-strong px-4 py-7 text-center">
      <Icon aria-hidden className="size-6 text-brand" strokeWidth={1.8} />
      <h2 className="m-0 text-base leading-snug font-bold">{title}</h2>
      {children ? <p className="m-0 max-w-[640px] text-[13px] text-pretty text-ink-muted">{children}</p> : null}
      {action ? <div className="mt-1.5 flex flex-wrap justify-center gap-3">{action}</div> : null}
    </div>
  );
}

/** "No companies found": the message, what the homepage check did and the advice, then a link back to the ICP. Searching again is in the Searches card. */
export function EmptyResultCard({ children }: { children: React.ReactNode }) {
  return (
    <DCard as="div">
      <DashedState icon={SearchX} title="No companies found" action={<ActionButton variant="secondary" href="/icp" icon={Target}>Review your ICP</ActionButton>}>
        {children}
      </DashedState>
    </DCard>
  );
}

/** "Choose an offer first" or the ICP's own gate ("Choose your niche first"), with a link to the page that fixes it. No Searches card: no search can start. */
export function NotReadyCard({ title, href, linkLabel, children }: { title: string; href: string; linkLabel: string; children: React.ReactNode }) {
  return (
    <DCard as="div">
      <DashedState icon={Building2} title={title} action={<ActionButton href={href}>{linkLabel}</ActionButton>}>
        {children}
      </DashedState>
    </DCard>
  );
}
