/**
 * Imported notes (FR-IMP-7). They are DATA: rendered as a single text node, so HTML and markdown stay as typed
 * (React escapes it) and nothing in the text is ever followed as an instruction.
 */
export function PlainNotes({ notes }: { notes: string | null }) {
  if (!notes) return <p className="mt-2 text-sm text-muted-aa">No notes.</p>;
  return (
    <p data-testid="company-notes" className="mt-2 rounded-control border border-line bg-background p-3 text-sm break-words whitespace-pre-wrap text-ink">
      {notes}
    </p>
  );
}
