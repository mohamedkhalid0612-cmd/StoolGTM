# M1b: Marketing Landing Page: Test Plan

| Test ID | Requirement ID | Description | Preconditions | Steps | Expected result | Actual result | Status | Evidence | Notes |
|---------|----------------|-------------|---------------|-------|-----------------|---------------|--------|----------|-------|
| T-M1b-01 | REQ-WEB-001 | All 12 sections render in order | Page built | Open `/` (marketing) | 12 sections visible, matching the section plan | — | NOT RUN | — | |
| T-M1b-02 | REQ-WEB-004 | No prohibited claims in copy | Page built | Search rendered text for "verified email", "enrich", "LinkedIn automation", "sequence", "auto-send" | None found (except negations such as "never sends automatically") | — | NOT RUN | — | |
| T-M1b-03 | REQ-WEB-003 | Placeholders are labelled | Page built | Inspect stats, testimonials, logos | Every one carries a visible placeholder label | — | NOT RUN | — | |
| T-M1b-04 | REQ-WEB-005 | No horizontal overflow | Page built | Screenshot at 375, 768, 1280 px; check `scrollWidth` | No overflow at any width | — | NOT RUN | — | |
| T-M1b-05 | REQ-WEB-006 | Accordion opens one item at a time | Page built | Open item 1, then item 2 | Item 1 closes when item 2 opens | — | NOT RUN | — | |
| T-M1b-06 | REQ-WEB-006 | Mobile menu works | 375 px | Open and close menu; tab through links | Menu toggles; focus trapped while open; Esc closes | — | NOT RUN | — | |
| T-M1b-07 | REQ-WEB-007 | Keyboard and axe | Page built | Keyboard-only walk-through; run axe-core | All controls reachable; no serious violations | — | NOT RUN | — | |
| T-M1b-08 | REQ-WEB-007 | Reduced motion | OS reduced-motion on | Load page | No entrance or counter animations | — | NOT RUN | — | |
| T-M1b-09 | REQ-WEB-008 | No console errors or broken images | Page built | Load page in Playwright; collect console and failed requests | Zero errors; zero 404 images | — | NOT RUN | — | |
| T-M1b-10 | REQ-WEB-009 | Performance | Production build | Lighthouse desktop | Performance ≥ 85 | — | NOT RUN | — | |
| T-M1b-11 | FORECAST | Slow network | Throttled 3G | Load page | Content readable before animations; no layout shift from late images | — | NOT RUN | — | |
