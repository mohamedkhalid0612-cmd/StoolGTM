/**
 * Imported notes (FR-IMP-7). They are DATA: rendered as a single text node, so HTML and markdown stay as typed
 * (React escapes it) and nothing in the text is ever followed as an instruction.
 */
export function PlainNotes({ notes }: { notes: string | null }) {
  if (!notes) return <p className="m-0 text-sm leading-[1.55] text-ink">No notes.</p>;
  return (
    <p data-testid="company-notes" className="m-0 rounded-[14px] bg-surface-sunken px-3.5 py-3 text-sm leading-normal break-words whitespace-pre-wrap text-ink">
      {notes}
    </p>
  );
}
