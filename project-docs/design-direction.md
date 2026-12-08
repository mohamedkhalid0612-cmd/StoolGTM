# Design Direction (UI gate)

> Status: **UI design prompt received 2026-11-23** (D-06). Reference image: received (style only, P-01). Product name: StoolGTM (P-11). **Logo: still missing (AS-04).**
> This document is the single design reference for WS-FE. It records the owner's design prompt, the decisions that adapt it to the PRD, and the screens it applies to.
> **CR-012 (2026-12-03 to 2026-12-08):** the owner approved a bento redesign with a new palette (G1, P-41), recreated elements (G2, P-42) and all page boards (G3, P-43). §2 is the new system; §2b is the one in the code today. The page-by-page choices are in `cr012-page-choices.md`; the build plan is in `cr012-kickoff.md`.

## 1. Owner decisions on the UI prompt (2026-11-23)

| ID | Decision |
|----|----------|
| P-14 | **Build both, app first.** The prompt's design system is used for the app screens (M1–M6). The marketing landing page is a new milestone **M1b**, after the app shell (change request CR-002) |
| P-15 | **Copy rewritten to match StoolGTM.** Every section and layout from the prompt is kept, but the text describes what the product really does (cited research, ICP scoring, validated drafts, human approval, copy/export). No claims of enrichment, verified emails, automated outreach, LinkedIn workflows or sequences |
| P-16 | **Social proof as clearly labelled placeholders.** Statistics show `[Metric — to be verified]`; testimonials are marked "Sample testimonial" with initials avatars and no real names, photos or companies; logo strips use neutral "Logo" blocks. Nothing can be mistaken for a real customer or claim |
| P-17 | **Stack additions (closes D-11):** Tailwind CSS, Framer Motion, Lucide React icons, Inter font |

## 2. Design system: "Deep Teal & Jade" (CR-012)

> Approved by the owner at gate G1 (P-41, 2026-12-03) and G2 (P-42). CR-012 text approved at G4 (P-44, 2026-12-08). Until the CR-012 tokens PR merges, the code still uses the previous system in §2b. Every value below was measured; no colour comes from the reference screenshots (checked by CIEDE2000 against sampled reference colours).

### 2.1 Colour tokens (`--p-*` in `app/globals.css`, the only raw colours)

| Group | Tokens |
|-------|--------|
| Surfaces | `canvas #E6EFEE` · `surface #FFFFFF` · `surface-raised #FFFFFF` · `surface-sunken #E1E9E9` |
| Text | `ink #11262A` · `ink-muted #475D61` · `ink-subtle #7A8C8F` (large text and decoration on surface or canvas only: 3.51:1 on white, 3.00:1 on canvas, 2.85:1 on surface-sunken, so never text there) |
| Lines | `line #D9E2E2` · `line-strong #738B8D` (input borders and UI parts: 3.62:1 on white, 3.09:1 on canvas, 2.93:1 on surface-sunken, so on the sunken surface it is never the only boundary of a control) |
| Brand | `brand #0B474D` · `brand-strong #063237` · `on-brand #FFFFFF` · `link #0C676E` |
| Accent (jade) | `accent #3FBFA0` · `accent-strong #2FAE8F` · `on-accent #11262A` · `accent-soft #E5F1E5` |
| Navigation | `nav-active #0B474D` · `on-nav-active #FFFFFF` |
| Charts | `chart-1 #0B474D` · `chart-2 #2D8A85` · `chart-3 #3FBFA0` · `chart-4 #ABA48A` · `chart-5 #5D7478` · `chart-6 #C6D2D0` · `hatch #0B474D` |
| Insight card | `insight-1 #083A40` · `insight-2 #11696A` · `insight-3 #6CC7B2` · `on-insight #FFFFFF` |
| Status | `success #1D6B5C` / `success-soft #E6F0E3` · `danger #B42318` / `danger-soft #FCEFEC` · `warning #8A4B08` / `warning-soft #FBF2E0` · `info #3D5A66` / `info-soft #E8EBE4` |
| Focus | `focus #0C676E` · `focus-dark #FFFFFF` (focus ring on dark surfaces) |

Measured contrast: ink on canvas 13.45:1 · ink-muted on surface 6.99:1 · ink-muted on sunken 5.67:1 · link on surface 6.60:1 · white on brand 10.38:1 · ink on accent 6.87:1 · white on insight-2 6.46:1 · line-strong on surface 3.62:1 · focus on canvas 5.64:1.

**Rules.** Jade (`accent`) is a fill only, never text on white; links use `link`. Text pairs must reach 4.5:1 and UI parts 3:1; a token test fails CI otherwise. Series in charts differ by pattern as well as colour (solid, hatched, dotted). The old token names (`primary`, `secondary`, `accent`, `background`, `card`, `ink`, `muted`, `line`, `tint`, `lime-soft` …) stay as aliases of the new tokens so existing screens keep working.

### 2.2 Shape, type, motion (G2 choices)

| Element | Rule |
|---------|------|
| Cards | 24 px corners, 24 px padding (R2), white on the canvas, 1 px top highlight, soft large shadow; a card title is 20 px / 500 |
| Controls | Buttons, header pills and the date range: 14 px corners; chips and floating labels: fully round; every control has a touch area of at least 44 × 44 px |
| Layout | Bento grid of 1, 6 or 12 columns, 16 px gaps, content up to 90 rem / 1,440 px (W2); reading order = DOM order |
| Top bar | Logo, pill navigation (active = dark brand pill) from 1,280 px, a Menu button below 1,280 px; search, bell with a count (N2), avatar menu (organisation, email, roles, Members for admins, Sign out); no round button beside the page title (T1) |
| Typography | Inter with its optical-size axis (display cut from 32 px); page title 44 px / −0.03em; KPI 56 px tabular figures |
| Numbers | Change chips show a shape (check or alert) plus words ("up 15% compared to …"), never colour alone; "New" when the earlier value is 0 |
| Charts | Hatched bars, funnel, step line, dot matrix; each has a spoken summary and "Show as table" |
| Motion | Nav pill slide 0.25 s (M1) and KPI count-up 0.6 s (M2), both off under `prefers-reduced-motion` |
| Insight card | CSS gradient of the insight tokens with a grain texture, no image file; no autoplay |
| Phones | Card lists below 768 px; tables from 768 px up, inside a labelled scroll region |
| Logo | The plain wordmark "StoolGTM" in Inter stays (P-19) until the owner supplies a logo; the reference logo is never used |

Every page's layout, states and wording follow the approved G3 boards and `cr012-page-choices.md`.

## 2b. Previous design system (UI prompt, 2026-11-23; replaced by CR-012 when its tokens PR merges)


| Token | Value | Use |
|-------|-------|-----|
| `primary` | `#064E3B` | Primary buttons, headings, key accents |
| `secondary` | `#0F766E` | Secondary actions, links, active states |
| `accent` | `#B7E34A` | Small highlights, badges, focus details (never body text) |
| `background` | `#F7FAF7` | Page background |
| `card` | `#FFFFFF` | Cards, panels, tables |
| `text-primary` | `#17352D` | Headings and body |
| `text-secondary` | `#718078` | Supporting text |
| `border` | `#E4ECE6` | Thin borders and dividers |

| Element | Rule |
|---------|------|
| Typography | Inter; large headings in medium weight, dark green; body text muted with comfortable line height |
| Radius | 12–18px on cards and panels |
| Depth | Subtle shadows and thin borders; soft green gradients only in selected sections |
| Spacing | Generous whitespace; consistent spacing scale |
| Motion | Framer Motion: fade-in/slide-up on entering the viewport, hover lifts, animated counters; respect `prefers-reduced-motion` |
| Icons | Lucide, minimal |
| Avoid | Excessive gradients, bright colours, decoration, generic AI-template layouts |

**Accessibility checks (NFR-A11Y):** `#718078` on `#F7FAF7` and white must be verified for 4.5:1 contrast on small text; if it fails, WS-FE uses it only for large text and raises a darker variant for approval. The lime accent `#B7E34A` is never used for text on white.

## 3. Where the design system applies

| Surface | Milestone | Screens |
|---------|-----------|---------|
| **App** (logged in) | M1–M6; redesigned in CR-012 (top bar instead of the sidebar) | Sign-in/up, app shell, members, ICP form (M1); import, summary, companies, lists, holds (M2); research status, run log (M3); company detail, findings, score card (M4); approval queue, approval view, copy/export (M5); audit log, usage, cancellation (M6). Layouts in PRD §6.4–6.6 |
| **Landing page** (public) | M1b | The 12 sections from the prompt, with P-15 copy and P-16 placeholders (below) |

## 4. Landing page: section plan with StoolGTM-true copy (M1b)

| # | Prompt section | Kept | Changed for accuracy (P-15/P-16) |
|---|----------------|------|----------------------------------|
| 1 | Sticky navigation with dropdowns | Layout, menus, buttons | "Log in", "Book a Demo", "Get Started"; logo = AS-04 |
| 2 | Hero + dashboard preview | Two-column layout, badge, buttons, trust line, realistic dashboard | Heading/copy about researched, cited prospects and approved messages. Dashboard shows companies researched, scores (met/not met/unknown), drafts awaiting approval, NOT "enriched contacts" or "active campaigns" |
| 3 | Trusted-by logos | Horizontal strip, hover effect | Neutral labelled "Logo" placeholders (P-16) |
| 4 | The problem (3 cards) | Layout and three cards | Manual research · Unreliable data · Unchecked AI messages (PRD PP1, PP2, PP4) |
| 5 | Workflow (4 cards) | Four cards with mini interface previews | 1 ICP & import · 2 Cited website research · 3 Fit scoring with reasons · 4 Drafts with evidence + human approval |
| 6 | Three alternating features | Alternating image/text | Research with sources (findings + badges) · Explainable ICP scoring · Evidence-linked approval view (sentence beside source; copy/export) |
| 7 | Lifecycle (3 steps) | Three connected cards | Import & check → Research & score → Draft & approve |
| 8 | Stats + testimonials carousel | Layout, counters, carousel | `[Metric — to be verified]` stats; "Sample testimonial" cards with initials (P-16) |
| 9 | Integrations | Clean horizontal layout | "Works alongside your tools": CSV import from your CRM or prospecting exports, CSV export, copy to email. Tool names in text only; **no third-party logos**; no LinkedIn automation |
| 10 | FAQ accordion (one open at a time) | Component | Questions answered truthfully (what it does, how research works, CSV with CRMs, how facts are verified, why nothing is sent automatically, data security) |
| 11 | Final CTA split layout | Layout, buttons | Copy about evidence-backed prospecting; right side shows a product visual (no stock people photos unless the owner supplies them) |
| 12 | Footer | Multi-column layout | Legal links point to pages that exist or are marked "coming soon"; social icons only if the owner provides accounts |

## 5. Open design questions

| # | Question | Blocking |
|---|----------|----------|
| DQ-01 ✅ | Plain text wordmark "StoolGTM" in Inter approved until the logo exists (P-19) | Closed |
| DQ-02 | Real photos for the final CTA, or keep a product visual | M1b (non-blocking) |
| DQ-03 | Social media accounts for the footer | M1b (non-blocking) |
