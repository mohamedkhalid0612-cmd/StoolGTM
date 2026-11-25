# WS-FE M4 evidence: screenshots and axe

Mock mode (`NEXT_PUBLIC_UI_MOCK=1`, seed `?mock-seed=m4`), headless Edge driven over the DevTools protocol, screens at 1280, 768 and 375 px.
`axe-results.json`: axe-core (local copy), tags wcag2a, wcag2aa, wcag21a, wcag21aa, best-practice.

- 32 screen and width runs, **0 violations, 0 incomplete, no horizontal page scroll**.
- First pass had one `incomplete: aria-prohibited-attr` (aria-label on the score summary paragraph); fixed, re-run clean (ERR-FE-015).
- Screens: empty (not researched), scored AC24, NO_EVIDENCE (AC15), stale finding (AC16), AI guess with "From your file", injection warning, waiting for Claude Code, conflict read-only for a researcher, conflict for admin (open, chosen, confirm dialog, resolved with the new score).
- The orange "Insight" pill in the screenshots is the Next.js dev overlay, not part of the app.
- Not covered: real routes (built in parallel), real screen reader testing (labels and roles checked by axe and unit tests only), contrast was checked by axe's colour-contrast rule.
