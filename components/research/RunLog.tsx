import type { RunLogEntryView } from "@/lib/contracts/run";
import { eventText, formatLogTime, hostAndPath, robotsText } from "@/lib/ui/research";

/**
 * The run log as a table (FR-LOG-2): time, event, page (host and path only), HTTP status, robots.txt decision.
 * It never shows page text: only the fields above are rendered, and the free-form `details` are left out on purpose (FR-LOG-5).
 */
export function RunLog({ log }: { log: RunLogEntryView[] }) {
  if (log.length === 0) {
    return <p className="text-sm text-muted-aa">Nothing has been logged yet. Lines appear here as the run reads the website.</p>;
  }
  const sorted = [...log].sort((a, b) => a.at.localeCompare(b.at) || a.id - b.id);
  return (
    <div tabIndex={0} role="region" aria-label="Run log" className="relative overflow-x-auto rounded-control border border-line">
      <table className="w-full min-w-[40rem] border-collapse text-left text-sm">
        <caption className="sr-only">What happened during this research run, one line per step</caption>
        <thead className="bg-background whitespace-nowrap text-ink">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">Time</th>
            <th scope="col" className="px-3 py-2 font-medium">What happened</th>
            <th scope="col" className="px-3 py-2 font-medium">Page</th>
            <th scope="col" className="px-3 py-2 font-medium">HTTP status</th>
            <th scope="col" className="px-3 py-2 font-medium">robots.txt</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((e) => {
            const page = hostAndPath(e.url);
            return (
              <tr key={e.id} className="border-t border-line align-top">
                <td className="px-3 py-2 whitespace-nowrap text-ink">
                  <time dateTime={e.at} title={new Date(e.at).toLocaleString("en-GB")}>
                    {formatLogTime(e.at)}
                  </time>
                </td>
                <th scope="row" className="px-3 py-2 font-medium text-ink">{eventText(e.event)}</th>
                <td className="px-3 py-2 whitespace-nowrap text-ink">
                  {page ? (
                    <>
                      <span>{page.host}</span>
                      <span className="text-muted-aa">{page.path}</span>
                    </>
                  ) : (
                    <span className="text-muted-aa">No page</span>
                  )}
                </td>
                <td className="px-3 py-2 whitespace-nowrap text-ink">{e.http_status ?? <span className="text-muted-aa">None</span>}</td>
                <td className="px-3 py-2 whitespace-nowrap text-ink">{e.robots_decision ? robotsText(e.robots_decision) : <span className="text-muted-aa">Not checked</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
