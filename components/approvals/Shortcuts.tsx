import { SHORTCUTS } from "@/lib/ui/approvals";
import { BentoCard } from "@/components/ui/bento/BentoCard";

/**
 * The on-screen hints for the keyboard shortcuts (PRD §6.6): A approve, R reject, E edit, J next draft, K previous draft. They answer only to a plain key press
 * while you are not typing in a box and no window is open, and Approve still needs the consent box ticked for a company in Germany. Hidden on a phone, which has
 * no keyboard to press them on.
 */
export function Shortcuts() {
  return (
    <BentoCard title="Keyboard shortcuts" tone="sunken" className="max-md:hidden" bodyClassName="gap-2.5">
      <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
        {SHORTCUTS.map((s) => (
          <li key={s.key} className="flex items-center gap-3 text-sm text-ink">
            <kbd className="inline-flex size-7 items-center justify-center rounded-lg bg-surface font-sans text-[13px] font-bold text-ink shadow-[inset_0_0_0_1px_var(--p-line-strong)]">{s.key}</kbd>
            {s.label}
          </li>
        ))}
      </ul>
      <p className="m-0 text-[13px] leading-snug text-ink-muted">They work when you are not typing in a box. Approve stays off until every condition on this page is met.</p>
    </BentoCard>
  );
}
