import type { IcpVersion } from "@/lib/contracts/icp";
import { icpSourceCounts } from "@/lib/ui/icp-sections";
import { cx } from "@/lib/ui/cx";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { BentoCell, BentoGrid } from "@/components/ui/bento/BentoGrid";
import { ChartTable } from "@/components/ui/charts/ChartTable";
import { KpiLine, KpiValue } from "@/components/ui/Kpi";
import { SwatchBar } from "./parts";

/** Source bars (ICP choice A): hatched dark teal for verified, hatched jade for From you, dotted amber for "from an earlier version, not verified". */
const SOURCE_SWATCH = {
  verified: "hatch",
  you: "hatch-soft",
  earlier: "pat-dots [--sw:var(--p-warning)]",
} as const;

function Tile({ value, label, highlight }: { value: React.ReactNode; label: string; highlight?: boolean }) {
  return (
    <div className={cx("flex min-w-0 flex-col gap-0.5 rounded-[16px] p-3 xl:p-3.5", highlight ? "bg-brand text-on-brand" : "bg-surface-sunken text-ink")}>
      <b className="text-2xl leading-[1.1] font-medium tracking-[-0.02em] tabular-nums xl:text-[1.75rem]">{value}</b>
      <span className={cx("text-xs leading-snug font-medium xl:text-[12.5px]", highlight ? "text-on-brand/85" : "text-ink-muted")}>{label}</span>
    </div>
  );
}

/**
 * Summary pair above the ICP cards (G3 board "ICP step"): "Where your ICP comes from" (8 of 12) with the number of values and one hatched
 * bar per source, and the three scores (4 of 12). A version with no review has no scores, so the first card spans all 12 columns.
 * Every number is computed by code from this version; nothing is estimated.
 */
export function IcpSummary({ version }: { version: IcpVersion }) {
  const c = icpSourceCounts(version);
  const total = c.verified + c.fromYou + c.earlier;
  const rows = [
    { key: "verified", label: "Verified on your website", count: c.verified, swatch: SOURCE_SWATCH.verified, words: "verified on your website" },
    { key: "you", label: "From you", count: c.fromYou, swatch: SOURCE_SWATCH.you, words: "from you" },
    ...(c.earlier > 0 ? [{ key: "earlier", label: "From an earlier version, not verified", count: c.earlier, swatch: SOURCE_SWATCH.earlier, words: "from an earlier version, not verified" }] : []),
  ];
  const spoken = total === 0 ? "Values in this ICP: none yet." : `Values in this ICP: ${rows.filter((r) => r.count > 0).map((r) => `${r.count} ${r.words}`).join(", ")}.`;

  const confidence = version.analysis?.confidence;
  const part = (key: "required" | "details") => confidence?.breakdown?.parts.find((p) => p.key === key);
  const required = part("required");
  const details = part("details");
  const left = confidence ? confidence.inputs.sections_total - confidence.inputs.sections_missing : 0;

  return (
    <BentoGrid as="section" aria-label="ICP summary">
      <BentoCell span={{ xl: confidence ? 8 : 12 }}>
        <BentoCard title="Where your ICP comes from" bodyClassName="gap-3.5">
          <div className="flex flex-col gap-1.5">
            <KpiLine>
              <KpiValue value={total} />
            </KpiLine>
            <span className="text-sm text-ink-muted">values in this ICP</span>
          </div>
          {total > 0 ? (
            <div role="img" aria-label={spoken} className="flex flex-col gap-3.5">
              {rows.map((r) => (
                <SwatchBar key={r.key} label={r.label} valueText={`${r.count} of ${total}`} pct={(r.count / total) * 100} swatchClass={r.swatch} />
              ))}
            </div>
          ) : null}
          <p className="m-0 flex items-center gap-2 text-[13.5px] text-ink">
            <span aria-hidden className="size-3.5 shrink-0 rounded-[4px] border-[1.5px] border-dashed border-line-strong" />
            <b className="font-semibold">{c.notKnown}</b> {c.notKnown === 1 ? "section" : "sections"} not known
          </p>
          <ChartTable
            caption="Values in this ICP by source"
            columns={[
              { key: "source", header: "Source" },
              { key: "values", header: "Values", numeric: true },
            ]}
            rows={rows.map((r) => ({ source: r.label, values: r.count }))}
          />
        </BentoCard>
      </BentoCell>
      {confidence ? (
        <BentoCell span={{ xl: 4 }}>
          <section aria-label="ICP summary scores" className="flex min-w-0 flex-1 flex-col justify-center rounded-card bg-surface p-5 shadow-card sm:p-6">
            <div className="grid grid-cols-3 gap-2 xl:grid-cols-1 xl:gap-2.5">
              {required && details ? (
                <>
                  <Tile value={`${required.filled}/${required.of}`} label="required fields" />
                  <Tile value={`${details.filled}/${details.of}`} label="detail sections" />
                </>
              ) : (
                // Versions saved before the points breakdown existed still have these counts.
                <>
                  <Tile value={`${left}/${confidence.inputs.sections_total}`} label="sections with a value" />
                  <Tile value={confidence.inputs.sections_verified} label="sections verified on your website" />
                </>
              )}
              <Tile value={confidence.score} label="confidence out of 100" highlight />
            </div>
          </section>
        </BentoCell>
      ) : null}
    </BentoGrid>
  );
}
