# M1b: Marketing Landing Page

> Status: **NOT STARTED** · Gate: waits for M1 🟢 (shares its design system) · Added by CR-002 (owner, 2026-11-23)

## Goal

A premium, responsive public landing page for StoolGTM built from the owner's UI prompt and the reference image's visual style, describing **only what the product really does**.

## Scope

**In scope**
- The 12 sections in `../design-direction.md` §4 (navigation with dropdowns, hero with dashboard preview, logo strip, problem cards, workflow cards, three alternating features, lifecycle, stats + testimonial carousel, "works alongside your tools", FAQ accordion, final CTA, footer)
- Framer Motion entrance animations, hover effects, animated counters, carousel, one-open-at-a-time accordion; `prefers-reduced-motion` respected
- Fully responsive: desktop, tablet, mobile (collapsible menu, horizontally scrollable strips, scaled previews)

**Out of scope**
- Any claim the PRD excludes: contact enrichment, verified emails, automated or LinkedIn outreach, sequences (P-15)
- Real customer names, photos, logos or unverified statistics (P-16)
- Third-party brand logos (HubSpot, Salesforce, LinkedIn, Gmail, etc.)
- Blog, pricing, sign-up backend (sign-up uses the M1 app flow)

## Requirements

| ID | Requirement | Acceptance |
|----|-------------|------------|
| REQ-WEB-001 | All 12 sections present with the P-15 copy plan | Visual review against `design-direction.md` §4 |
| REQ-WEB-002 | Design tokens exactly as in `design-direction.md` §2 | Token file review |
| REQ-WEB-003 | Placeholders clearly labelled (P-16) | No real people, companies or unlabelled numbers anywhere |
| REQ-WEB-004 | No copy promising excluded features | Copy review against PRD §5.6; safety review by WS-SEC |
| REQ-WEB-005 | Responsive with no horizontal overflow at 375 / 768 / 1280 px | Playwright screenshots |
| REQ-WEB-006 | Interactions work: dropdowns, mobile menu, accordion (one open), carousel, counters | Component and e2e tests |
| REQ-WEB-007 | Accessibility WCAG 2.2 AA; keyboard navigation of menus, accordion and carousel | axe-core + keyboard pass |
| REQ-WEB-008 | No console errors; no broken images | e2e console check |
| REQ-WEB-009 | Performance: Lighthouse performance ≥ 85 on desktop | Lighthouse run |

## Work by workstream

| Workstream | Tasks |
|-----------|-------|
| WS-FE | All sections in `app/(marketing)/`, shared components, animations, responsive layouts |
| WS-QA | Responsive screenshots, interaction tests, console-error check, Lighthouse, axe |
| WS-SEC | Copy review for prohibited claims; no third-party scripts or trackers |
| Coordinator | Add Framer Motion and Lucide dependencies; Green Gate |

## Dependencies

M1 🟢 (design system, app shell), logo AS-04 (or approved text wordmark, DQ-01).

## Exit criteria (Green Gate)

All REQ-WEB tests PASS with evidence; copy review signed off; no unlabelled placeholders; validation report written.

## Risks

Copy drifting into unsupported claims (mitigated by REQ-WEB-004); animation cost on low-end mobiles (mitigated by reduced motion and Lighthouse check).
