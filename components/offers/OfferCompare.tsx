import { ShieldCheck, Sparkles } from "lucide-react";
import { GUARANTEE_LABEL, OFFER_BADGE, OFFER_DRAFT_NOTICE, type Offer } from "@/lib/contracts/offers";
import { KIND_TITLE, RISK_TYPE_LABEL } from "@/lib/ui/offers";
import { compareTitle } from "@/lib/ui/offers-cr012";
import { BentoCard } from "@/components/ui/bento/BentoCard";

const NOT_PART = "Not part of this offer";

/** One cell of the table (and one line of the phone block): `text` is the words, `na` marks "Not part of this offer", `guarantee` puts the fixed label above the words. */
interface Cell {
  text: string;
  na?: boolean;
  guarantee?: boolean;
}

/** The parts the offers are compared on (rows) and what each offer says for each one. Plain text only. */
const ROWS: { label: string; cell: (o: Offer) => Cell }[] = [
  { label: "Headline", cell: (o) => ({ text: o.headline }) },
  { label: "Promise", cell: (o) => (o.kind === "NO_BRAINER_A" ? { text: o.promise } : { text: NOT_PART, na: true }) },
  { label: "Timeframe (to confirm)", cell: (o) => (o.kind === "NO_BRAINER_A" ? { text: o.timeframe || "Not stated" } : { text: NOT_PART, na: true }) },
  { label: "Value stack", cell: (o) => (o.kind === "NO_BRAINER_B" ? { text: o.value_stack.join("; ") } : { text: NOT_PART, na: true }) },
  // A guarantee is never shown without its label, also in this short view (kickoff decision 14).
  { label: "Risk reversal", cell: (o) => (o.kind === "REGULAR" ? { text: "None: standard terms" } : { text: RISK_TYPE_LABEL[o.risk_reversal.type], guarantee: true }) },
  { label: "Pricing", cell: (o) => (o.kind === "REGULAR" ? { text: o.pricing_model ?? "Not given yet" } : { text: NOT_PART, na: true }) },
  { label: "Included", cell: (o) => ({ text: o.deliverables.slice(0, 3).join("; ") || "Not stated" }) },
];

function GuaranteeLabel() {
  return (
    <span className="mb-1 flex items-start gap-1.5 rounded-[10px] bg-warning-soft px-2.5 py-1.5 text-[12.5px] leading-[1.35] font-semibold text-ink">
      <ShieldCheck aria-hidden className="mt-px size-3.5 shrink-0 text-warning" />
      {GUARANTEE_LABEL}
    </span>
  );
}

function CellBody({ c }: { c: Cell }) {
  return (
    <>
      {c.guarantee ? <GuaranteeLabel /> : null}
      <span className={c.na ? "text-ink-muted" : undefined}>{c.text}</span>
    </>
  );
}

const Note = ({ className }: { className?: string }) => (
  <span className={className}>
    <Sparkles aria-hidden className="mt-px size-3 shrink-0" />
    {OFFER_DRAFT_NOTICE}
  </span>
);

/**
 * The offers side by side (Offers choice C2): from 768 px a real table (parts as rows, offers as columns, "Not part of this offer" where a part does
 * not apply); on phones one block per offer, each line with its label. The table sits in a labelled scroll region, so a narrow tablet scrolls
 * the table and never the page. Plain text only.
 */
export function OfferCompare({ offers }: { offers: Offer[] }) {
  return (
    <BentoCard title={compareTitle(offers.length)} bodyClassName="gap-4">
      <div role="region" aria-label="Comparison of the offers" tabIndex={0} className="relative hidden overflow-x-auto rounded-[16px] shadow-[inset_0_0_0_1px_var(--p-line)] md:block">
        <table className="w-full min-w-[640px] table-fixed border-collapse text-[13.5px]">
          <caption className="sr-only">{compareTitle(offers.length)}: one column per offer, one row per part</caption>
          <thead>
            <tr>
              <th scope="col" className="w-[150px] bg-surface-sunken p-3.5 lg:w-[190px]">
                <span className="sr-only">Part of the offer</span>
              </th>
              {offers.map((o) => (
                <th key={o.id} scope="col" className="bg-surface-sunken p-3.5 text-left align-top text-sm leading-[1.3] font-semibold text-ink">
                  {KIND_TITLE[o.kind]}
                  <span className="mt-0.5 block text-[12.5px] font-medium text-ink-muted">{OFFER_BADGE[o.kind]}</span>
                  <Note className="mt-2 flex items-start gap-1.5 text-xs leading-[1.4] font-medium text-ink-muted" />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ROWS.map((r) => (
              <tr key={r.label}>
                <th scope="row" className="border-t border-line p-3 text-left align-top text-[13px] font-semibold text-ink">
                  {r.label}
                </th>
                {offers.map((o) => (
                  <td key={o.id} className="border-t border-line p-3 align-top leading-normal break-words text-ink">
                    <CellBody c={r.cell(o)} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex flex-col gap-3 md:hidden">
        {offers.map((o) => (
          <section key={o.id} aria-label={`${KIND_TITLE[o.kind]}, ${OFFER_BADGE[o.kind]}`} className="flex flex-col gap-2.5 rounded-[16px] bg-surface-sunken px-4 py-3.5">
            <h3 className="m-0 text-base font-semibold">
              {KIND_TITLE[o.kind]}
              <span className="block text-[13px] font-medium text-ink-muted">{OFFER_BADGE[o.kind]}</span>
            </h3>
            <dl className="m-0 flex flex-col gap-2 text-[13.5px] leading-[1.45]">
              {ROWS.map((r) => (
                <div key={r.label}>
                  <dt className="font-semibold text-ink">{r.label}</dt>
                  <dd className="m-0 text-ink-muted">
                    <CellBody c={r.cell(o)} />
                  </dd>
                </div>
              ))}
            </dl>
            <Note className="flex items-start gap-1.5 text-xs text-ink-muted" />
          </section>
        ))}
      </div>
    </BentoCard>
  );
}
