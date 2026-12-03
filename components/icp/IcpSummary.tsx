import type { IcpVersion } from "@/lib/contracts/icp";
import { icpSourceCounts } from "@/lib/ui/icp-sections";
import { StackedBar, StatGrid, StatTile, type StatPart } from "@/components/ui/Stats";

/**
 * Summary strip above the ICP cards (approved preview 2026-12-03): where the values come from as a bar, then the required fields,
 * the detail sections and the confidence score. Every number is computed by code from this version; nothing is estimated.
 */
export function IcpSummary({ version }: { version: IcpVersion }) {
  const c = icpSourceCounts(version);
  const parts: StatPart[] = [
    { key: "verified", label: "verified on your website", count: c.verified, swatch: "bg-primary" },
    { key: "you", label: "from you", count: c.fromYou, swatch: "bg-secondary/55" },
    { key: "earlier", label: "from an earlier version, not verified", count: c.earlier, swatch: "bg-[#f3d9a4]" },
  ];
  const confidence = version.analysis?.confidence;
  const part = (key: "required" | "details") => confidence?.breakdown?.parts.find((p) => p.key === key);
  const required = part("required");
  const details = part("details");
  return (
    <section aria-label="ICP summary" className="grid gap-5 rounded-card border border-line bg-card p-5 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] lg:items-center">
      <div className="min-w-0 space-y-2.5">
        <p className="text-xs font-semibold tracking-[0.06em] text-muted-aa uppercase">Where your ICP comes from</p>
        <StackedBar parts={parts} label="Values in this ICP" />
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-ink">
          {parts
            .filter((p) => p.count > 0 || p.key !== "earlier")
            .map((p) => (
              <li key={p.key} className="inline-flex items-center gap-1.5">
                <span aria-hidden className={`size-2.5 rounded-[3px] ${p.swatch}`} />
                <b>{p.count}</b> {p.label}
              </li>
            ))}
          <li className="inline-flex items-center gap-1.5">
            <span aria-hidden className="size-2.5 rounded-[3px] border border-dashed border-muted" />
            <b>{c.notKnown}</b> {c.notKnown === 1 ? "section" : "sections"} not known
          </li>
        </ul>
      </div>
      {confidence ? (
        <StatGrid className="lg:grid-cols-3!">
          {required && details ? (
            <>
              <StatTile part={{ key: "req", label: "required fields", count: required.filled }} value={`${required.filled}/${required.of}`} />
              <StatTile part={{ key: "det", label: "detail sections", count: details.filled }} value={`${details.filled}/${details.of}`} />
            </>
          ) : (
            // Versions saved before the points breakdown existed still have these counts.
            <>
              <StatTile part={{ key: "sec", label: "sections with a value", count: confidence.inputs.sections_total - confidence.inputs.sections_missing }} value={`${confidence.inputs.sections_total - confidence.inputs.sections_missing}/${confidence.inputs.sections_total}`} />
              <StatTile part={{ key: "ver", label: "sections verified on your website", count: confidence.inputs.sections_verified }} />
            </>
          )}
          <StatTile part={{ key: "score", label: "confidence out of 100", count: confidence.score, highlight: true }} />
        </StatGrid>
      ) : null}
    </section>
  );
}
