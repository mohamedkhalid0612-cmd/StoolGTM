# Asset Requirements

> **Rule:** no session creates, substitutes or downloads a project asset. If an asset is missing, the work that needs it is marked BLOCKED and the owner is asked. Placeholders are allowed only as clearly labelled grey boxes in development, never in a release.

| # | Asset | Why it is required | Format / specification | Used in | Milestone | Blocks? | Status |
|---|-------|-------------------|------------------------|---------|-----------|---------|--------|
| AS-01 | UI design prompt | Visual direction for every screen | Text | All screens | M1 | **Yes** | **Received 2026-11-23** |
| AS-02 | UI reference image | Visual style | Image (received 2026-11-23); **style only**: layout, spacing, typography, colour, card and button style | All screens | M1 | — | Received |
| AS-03 | Product name | App shell, page titles, emails | Text | Header, `<title>`, invitation emails | M1 | **Yes (shell)** | **Received: StoolGTM** |
| AS-04 | Logo, light and dark | App shell | SVG, plus PNG 512×512 | Header, sign-in page | M1 | No (text wordmark approved, P-19) | Missing; replace wordmark when supplied |
| AS-05 | Favicon | Browser tab | SVG, or ICO 32/48 px | `<head>` | M1 | No | Missing |
| AS-06 | Brand colours | Theme tokens | Hex values | Tailwind theme | M1 | No | **Received (UI prompt)** |
| AS-07 | Font | Typography | Inter (open licence) | Theme | M1 | No | **Decided: Inter** |
| AS-08 | Empty-state illustrations | Only if the design prompt calls for them | SVG | Lists, approval queue | M1+ | No | Not yet known |
| AS-09 | Privacy notice and pilot terms | Legal requirement before real users | Text from owner/legal | Sign-up | Pilot (after M7) | Pilot only | Missing |
| AS-10 | Supabase credentials (dev project) | Database, auth, jobs | Project URL, publishable key, secret key, DB URL, access token | `.env` (local) | M0+ | — | **Received 2026-11-23 (dev project, verified)**; staging project still needed for M7 |
| AS-11 | Firecrawl API key | Web research | API key | Server env / Supabase secrets | M3 real tests | Real tests only | Missing (D-02) |
| AS-12 | Claude API key (company Console) | AI extraction and drafting | API key + spending limit | Server env / Supabase secrets | M4 real tests | Real tests only | Missing (D-01) |
| AS-13 | Hugging Face token / Space | Staging hosting | Token, Space name | Deployment | M7 | M7 | Missing (AN-09) |
| AS-14 | Synthetic test data S01–S17 + fixtures | Tests | From PRD §13.12 | Seeds, fixtures | M0 | No | **Exists in PRD** |

## Explicitly forbidden from the reference image (P-01)

The Nexify name and logo; customer/partner logos (Salesforce, Dropbox, HubSpot, etc.); people photos; testimonials; numbers such as "250M+"; feature claims for contact enrichment, automated multi-channel cadences, LinkedIn/WhatsApp automation or automated follow-ups. These conflict with PRD §5.6 or belong to others.
