import { GUARANTEE_LABEL, OFFER_BADGE, OFFER_DRAFT_NOTICE, type Offer } from "@/lib/contracts/offers";
import { KIND_TITLE, RISK_TYPE_LABEL } from "@/lib/ui/offers";
import { Card } from "@/components/ui/Card";

const NONE = "None: standard terms";

function rows(o: Offer): [string, string][] {
  const out: [string, string][] = [["Headline", o.headline]];
  if (o.kind === "NO_BRAINER_A") out.push(["Promise", o.promise], ["Timeframe (to confirm)", o.timeframe || "Not stated"]);
  if (o.kind === "NO_BRAINER_B") out.push(["Value stack", o.value_stack.join("; ")]);
  // A guarantee is never shown without its label, also in this short view (kickoff decision 14).
  out.push([o.kind === "REGULAR" ? "Risk reversal" : GUARANTEE_LABEL, o.kind === "REGULAR" ? NONE : RISK_TYPE_LABEL[o.risk_reversal.type]]);
  out.push(["Pricing", o.kind === "REGULAR" ? (o.pricing_model ?? "Not given yet") : "Not part of this offer"]);
  out.push(["Included", o.deliverables.slice(0, 3).join("; ") || "Not stated"]);
  return out;
}

/**
 * The three offers side by side on a wide screen (three columns) and stacked on a narrow one. Each row repeats its label inside the
 * column, so a stacked column still reads on its own. Plain text only.
 */
export function OfferCompare({ offers }: { offers: Offer[] }) {
  return (
    <Card aria-labelledby="compare-heading" className="space-y-4">
      <h2 id="compare-heading" className="text-lg">
        Compare the three offers
      </h2>
      <div className="grid gap-4 lg:grid-cols-3">
        {offers.map((o) => (
          <div key={o.id} className="rounded-control border border-line bg-background p-4">
            <h3 className="text-base">
              {KIND_TITLE[o.kind]}
              <span className="block text-sm font-normal text-muted-aa">{OFFER_BADGE[o.kind]}</span>
            </h3>
            <dl className="mt-3 space-y-2 text-sm">
              {rows(o).map(([k, v]) => (
                <div key={k}>
                  <dt className="font-medium text-ink">{k}</dt>
                  <dd className="text-muted-aa">{v}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-3 text-xs text-muted-aa">{OFFER_DRAFT_NOTICE}</p>
          </div>
        ))}
      </div>
    </Card>
  );
}
