# Design Direction (UI gate)

> Status: **UI design prompt received 2026-11-23** (D-06). Reference image: received (style only, P-01). Product name: StoolGTM (P-11). **Logo: still missing (AS-04).**
> This document is the single design reference for WS-FE. It records the owner's design prompt, the decisions that adapt it to the PRD, and the screens it applies to.

## 1. Owner decisions on the UI prompt (2026-11-23)

| ID | Decision |
|----|----------|
| P-14 | **Build both, app first.** The prompt's design system is used for the app screens (M1–M6). The marketing landing page is a new milestone **M1b**, after the app shell (change request CR-002) |
| P-15 | **Copy rewritten to match StoolGTM.** Every section and layout from the prompt is kept, but the text describes what the product really does (cited research, ICP scoring, validated drafts, human approval, copy/export). No claims of enrichment, verified emails, automated outreach, LinkedIn workflows or sequences |
| P-16 | **Social proof as clearly labelled placeholders.** Statistics show `[Metric — to be verified]`; testimonials are marked "Sample testimonial" with initials avatars and no real names, photos or companies; logo strips use neutral "Logo" blocks. Nothing can be mistaken for a real customer or claim |
| P-17 | **Stack additions (closes D-11):** Tailwind CSS, Framer Motion, Lucide React icons, Inter font |

## 2. Design system (from the prompt)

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
| **App** (logged in) | M1–M6 | Sign-in/up, app shell, members, ICP form (M1); import, summary, companies, lists, holds (M2); research status, run log (M3); company detail, findings, score card (M4); approval queue, approval view, copy/export (M5); audit log, usage, cancellation (M6). Layouts in PRD §6.4–6.6 |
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
| DQ-01 | Logo file (SVG) for StoolGTM, or approval to use a plain text wordmark "StoolGTM" in Inter until the logo exists | M1 app shell (blocking) |
| DQ-02 | Real photos for the final CTA, or keep a product visual | M1b (non-blocking) |
| DQ-03 | Social media accounts for the footer | M1b (non-blocking) |
