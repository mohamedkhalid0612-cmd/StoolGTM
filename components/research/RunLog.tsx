import type { RunLogEntryView } from "@/lib/contracts/run";
import { eventText, formatLogTime, hostAndPath, robotsText } from "@/lib/ui/research";

const CAPTION = "What happened during this research run, one line per step";

/**
 * The run log (FR-LOG-2): time, what happened, page (host and path only), HTTP status, robots.txt decision. A table from 768 px;
 * on phones each line is a small card with the words and the time side by side, then the details with their labels (Company
 * choice U1). It never shows page text: only the fields above are rendered, and the free-form `details` are left out on purpose
 * (FR-LOG-5).
 */
export function RunLog({ log }: { log: RunLogEntryView[] }) {
  if (log.length === 0) {
    return <p className="m-0 text-sm text-ink-muted">Nothing has been logged yet. Lines appear here as the run reads the website.</p>;
  }
  const sorted = [...log].sort((a, b) => a.at.localeCompare(b.at) || a.id - b.id);
  return (
    <>
      <div tabIndex={0} role="region" aria-label="Run log" className="relative overflow-x-auto rounded-2xl shadow-[inset_0_0_0_1px_var(--p-line)] max-md:hidden">
        <table className="w-full min-w-[40rem] border-collapse text-[13.5px]">
          <caption className="sr-only">{CAPTION}</caption>
          <thead>
            <tr className="bg-surface-sunken text-xs font-semibold whitespace-nowrap text-ink-muted">
              <th scope="col" className="px-3.5 py-3 text-left font-semibold">Time</th>
              <th scope="col" className="px-3.5 py-3 text-left font-semibold">What happened</th>
              <th scope="col" className="px-3.5 py-3 text-left font-semibold">Page</th>
              <th scope="col" className="px-3.5 py-3 text-right font-semibold">HTTP status</th>
              <th scope="col" className="px-3.5 py-3 text-left font-semibold">robots.txt</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((e) => {
              const page = hostAndPath(e.url);
              return (
                <tr key={e.id} className="border-t border-line align-top">
                  <td className="px-3.5 py-3 whitespace-nowrap tabular-nums">
                    <time dateTime={e.at} title={new Date(e.at).toLocaleString("en-GB")}>
                      {formatLogTime(e.at)}
                    </time>
                  </td>
                  <th scope="row" className="px-3.5 py-3 text-left font-normal whitespace-nowrap">{eventText(e.event)}</th>
                  <td className="px-3.5 py-3 whitespace-nowrap">
                    {page ? (
                      <>
                        <span>{page.host}</span>
                        <wbr />
                        <span className="text-ink-muted">{page.path}</span>
                      </>
                    ) : (
                      <span className="text-ink-muted">No page</span>
                    )}
                  </td>
                  <td className="px-3.5 py-3 text-right whitespace-nowrap tabular-nums">{e.http_status ?? "None"}</td>
                  <td className="px-3.5 py-3 whitespace-nowrap">{e.robots_decision ? robotsText(e.robots_decision) : "Not checked"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <ul aria-label={CAPTION} className="m-0 flex list-none flex-col gap-2 p-0 md:hidden">
        {sorted.map((e) => {
          const page = hostAndPath(e.url);
          return (
            <li key={e.id} className="flex flex-col gap-1.5 rounded-[14px] bg-surface-sunken px-3 py-2.5">
              <div className="flex items-baseline justify-between gap-2.5 text-sm">
                <b className="font-semibold">{eventText(e.event)}</b>
                <time dateTime={e.at} title={new Date(e.at).toLocaleString("en-GB")} className="text-[13px] text-ink-muted tabular-nums">
                  {formatLogTime(e.at)}
                </time>
              </div>
              <dl className="m-0 grid grid-cols-1 gap-0.5 text-[12.5px]">
                <div className="flex gap-2">
                  <dt className="min-w-[84px] text-ink-muted">Page</dt>
                  <dd className="m-0 min-w-0 [overflow-wrap:anywhere]">
                    {page ? (
                      <>
                        {page.host}
                        <span className="text-ink-muted">{page.path}</span>
                      </>
                    ) : (
                      <span className="text-ink-muted">No page</span>
                    )}
                  </dd>
                </div>
                <div className="flex gap-2">
                  <dt className="min-w-[84px] text-ink-muted">HTTP status</dt>
                  <dd className="m-0">{e.http_status ?? "None"}</dd>
                </div>
                <div className="flex gap-2">
                  <dt className="min-w-[84px] text-ink-muted">robots.txt</dt>
                  <dd className="m-0">{e.robots_decision ? robotsText(e.robots_decision) : "Not checked"}</dd>
                </div>
              </dl>
            </li>
          );
        })}
      </ul>
    </>
  );
}
