# CR-012 page choices (approved at G3)

> **Approved by the owner on 2026-12-08: every choice as drawn on the G3 boards** (the recommended option on each board). Source: the G3 page boards on the design canvas (artifact `Gnv51zTmw61BLdLRZPzDMK`, version `1796645828-4d72`). Builders of CR-012 follow the approved option; anything not listed here follows the boards and `cr012-kickoff.md`. A change to any row needs a new owner decision (and a CR if it is material).

195 choices on 12 boards.

## 1. App frame (11)

| # | Choice | Options shown | Approved | What the approved option means |
|---|--------|---------------|----------|-------------------------------|
| 1 | does the Menu also hold your account details and Sign out? | Yes, No | **Yes** | Organisation, email, roles and Sign out under the pages, as in today's phone menu. Phones have no initials button, so without this a phone would have no Sign out. |
| 2 | what search looks through | A, B, C | **A** | Companies by name and website address, plus shortcuts to pages. It uses the company list the app already has, so nothing new is stored. |
| 3 | a keyboard shortcut for search | Yes, No | **Yes** | Ctrl + K (Windows) or ⌘ K (Mac) opens search on any page. |
| 4 | the letters on the account button | A, B | **A** | First two letters of the email, as today: “AS” for asha@acme.example. |
| 5 | where the organisation name shows | A, B | **A** | Only in this menu (and in the phone Menu). The bar stays uncluttered. |
| 6 | Sign out | A, B, C | **A** | Signs out straight away, no question, as today. |
| 7 | the screen while your account details load | L1, L2 | **L1** | The logo plus grey placeholder cards, with “Loading your workspace…”. The wait already looks like the app instead of an empty page. The same placeholders show before every page, so the layout still changes when the page arrives. |
| 8 | the screen when your details cannot be loaded | E1, E2 | **E1** | Today's words and Try again, plus the logo and a Sign out button, so nobody is stuck. |
| 9 | the “page not found” words and links | A, B, C | **A** | “We could not find that page” with Go to Home and Sign in. Signed-out people who press Go to Home are taken to sign in. |
| 10 | the words on the error pages | A, B | **A** | “Something went wrong” with “This page could not be shown. Try again, or open another page.” inside the app, and “StoolGTM could not be shown. Try again.” on the whole-app page. Technical details are never shown. |
| 11 | the testing preview, for every board | Yes, Some, No | **Yes** | Every set in the three lists, with these plain names, picked with ?mock-seed=, plus ?mock-roles= for Admin, Researcher, Reviewer or several roles; preview only, never in the live product. |

## 2. Home (26)

| # | Choice | Options shown | Approved | What the approved option means |
|---|--------|---------------|----------|-------------------------------|
| 1 | page title | Y1, Y2 | **Y2** | “Home”, short like the nav pill and the browser tab. |
| 2 | Companies chip | C1, C2 | **C1** | Companies added in the period, up is neutral (imports also add suppressed, held and existing-client records). |
| 3 | Researched chip | R1, R2, R3 | **R1** | Research finished in the period (any result), up is better. |
| 4 | Needs resolution chip | D1, D2 | **D1** | No chip: StoolGTM keeps no history of this number. |
| 5 | Needs resolution card note | KN1, KN2, KN3 | **KN1** | “Something needs a person”, the first words of today’s explanation of this status; true for every company counted. |
| 6 | On hold chip | H1, H2, H3 | **H1** | Holds placed by a person in the period, up is neutral. Automatic holds are not counted. |
| 7 | what the research line shows | L1, L2, L3 | **L1** | Research finished per day or week, any result. |
| 8 | Companies added dots | P1, P2, P3 | **P1** | Group by weekday (as approved on G2). If two days tie, the label names both: “Peak: Tue and Fri”. |
| 9 | who sees Latest search and Searches used | V1, V2 | **V1** | Every role, read-only; only admins can search from Discover. |
| 10 | Searches used warning (Home and the Searches card on Find companies) | W1, W2, W3 | **W1** | Turns to the warning pattern and colour with “Few searches left” from 20 of 25. |
| 11 | AI box placement and label | A1, A2, A3 | **A1** | On Home only, inside the Research finished card; every answer says “Written by AI from your StoolGTM numbers only”. |
| 12 | asking a question | Q1, Q2 | **Q1** | No confirm step; the box shows how many of the 20 questions are used before you ask and under every answer. |
| 13 | Insights when no rule fires | I1, I2 | **I1** | Keep the card with the line “Nothing needs your attention right now.” |
| 14 | phone KPI layout | K1, K2 | **K1** | 2 × 2, as today. |
| 15 | the Next steps note | F1, F2, F3 | **F1** | Keep only “Nothing is ever sent automatically.” Drafting is not built yet. |
| 16 | KPI card links | E1, E2 | **E1** | Each card opens Companies filtered to its status. |
| 17 | Setup checklist once every step is done | S1, S2, S3 | **S1** | Fold into one line “Setup checklist · All 3 steps done · Show steps”. |
| 18 | “Invite your team” tick | T1, T2 | **T1** | Ticks once anyone else is invited (Home reads Members, admins only). |
| 19 | ICP card | X1, X2 | **X1** | Confidence out of 100 and four short facts (niche, industries, countries, size). |
| 20 | Latest search on phones | M1, M2 | **M1** | Five stacked bars with their numbers and the label “22 shortlisted │ 37% of search results” (Find companies choice F, F1 drawn, as on Discover’s phone). |
| 21 | step 1 text for researchers and reviewers | N1, N2 | **N1** | “Done. Acme Research Ltd is ready.” (today’s text tells them “you are its admin”, which is not true). |
| 22 | Next steps for reviewers | J1, J2 | **J1** | Keep the three links; Import, Offers and Discover open read-only for reviewers. |
| 23 | what researchers read where only admins and reviewers can act | Z1, Z2 | **Z1** | Researchers get neutral words: the Insights fact says “Each needs a person: sources disagree, the name doesn't match, or the draft failed our checks. A reviewer or admin decides.” with the link “See these companies”, and the On hold note says “Paused until a reviewer or admin releases them”. |
| 24 | where the Setup checklist sits while setup is not finished | B1, B2 | **B1** | First on the page, above the KPI cards, open, with Next steps beside it (in the page’s own order, so screen readers meet it first too). |
| 25 | which facts and in which order | G1, G2 | **G1** | Decisions waiting, shortlist waiting, research failed. |
| 26 | Home wording for search states | U1, U2 | **U1** | As drawn: today’s Discover texts plus “No search has run yet.”, with the searching line pointing to Discover. |

## 3. ICP (16)

| # | Choice | Options shown | Approved | What the approved option means |
|---|--------|---------------|----------|-------------------------------|
| 1 | desktop layout of the ICP step (1,440 px) | A, B | **A** | Summary 8 of 12 with the three scores beside it (4 of 12); niche card full width; section cards in two columns that fill from the top, as today. |
| 2 | how the source bars are drawn | A, B | **A** | One labelled hatched bar per source. “From an earlier version, not verified” gets a dotted amber bar, only when there are any (drawn in the row “Review · an old version with no review”). Not known stays a separate line with a dashed box, because it counts sections, not values. |
| 3 | colour of the niche “Chosen” chip | A, B | **A** | Green with a circled tick once a niche is chosen; “Required” stays amber with a warning mark (drawn in the draft row). |
| 4 | P · the step bar on phones (Offers and Find companies follow this choice, and so do the onboarding steps and the landing page's sample steps) | P1, P2, P3, Style | **P2 + Style** | P2: The pills wrap onto as many lines as they need (three on this page, four when two steps show a long reason, as in the draft rows), so every step and its note stay visible. / Style: The current step uses the dark pill of the top navigation; a finished step shows a green tick; a step that cannot be used yet is a muted pill with its reason underneath, for example “Choose an offer first”. Today Find companies has a dashed edge instead. |
| 5 | smaller choices on the section cards | Counts, Editors | **Counts + Editors** | Counts: Do not add “mentioned 5 times on 3 pages” to verified values for now. The data exists but is not shown today. / Editors: Keep today's editors (one item per line). Do not reuse the unused chip-list input for now. |
| 6 | the confidence figure | K1, K2 | **K1** | The 56 px figure replaces today's ring; the three parts become hatched bars. |
| 7 | desktop layout of the Review step | A, B | **A** | Confidence 8 of 12 beside “Required before you continue” 4 of 12; then the rules 7 of 12 beside the checks and the version history stacked in 5 of 12. |
| 8 | the line under “Nothing important is missing” | W1, W2 | **W2** | “What you sell, your customer industries and your customer countries all have a value.” |
| 9 | who saved each version | H1, H2, Restore | **H1 + Restore** | H1: Show the saver's email, and say “Changed on this page” instead of “Edited by you” (another admin may have saved it). Needs a small server change: the version history must return the saver's email, because only admins can read the member list and today the history holds an internal user number. / Restore: The history stays read-only (no restore, compare or delete), as today. |
| 10 | scoring in the test build | Yes, No | **Yes** | The test build uses the same scoring code as the live app, so it shows the part bars drawn here. Today it uses an older formula and shows no parts. |
| 11 | show website reads before the limit is reached (New) | Yes, No | **Yes** | “0 of 5 website reads used in the last 24 hours” under the Create / Read again button and beside the ICP step heading, admins only. Needs a small server change: the page cannot see this count today. |
| 12 | Business information at 1,440 px | A, B | **A** | One full-width card with the optional fields in pairs. |
| 13 | R · wording while the website is read, on this page and also the sign-up setup screen (Sign in, create account, onboarding board) | R1, R2 | **R2** | The same four lines under “What happens while we read:”, without ticks, and one spinner for the whole read. |
| 14 | a confirm step before a website read (New) | C1, C2, C3 | **C1** | Confirm before “Read my website again” only. The sentence “0 are used so far” needs the reads count (the “show website reads” choice above, which needs a small server change). Without it, the dialog says only that the read uses one of the 5 website reads your organization has in 24 hours. |
| 15 | the ending of the “not set up on this server” message | E1, E2 | **E1** | (Not drawn: it is a server set-up message): “Automatic ICP creation is not set up on this server yet. Ask your administrator to add the AI and website reader keys.” The untrue ending “, or enter the ICP by hand below” is dropped. |
| 16 | steps for researchers and reviewers | Keep, Hide | **Keep** | Offers, Find companies and “Continue to offers” stay visible; those pages open read-only for them. |

## 4. Offers (18)

| # | Choice | Options shown | Approved | What the approved option means |
|---|--------|---------------|----------|-------------------------------|
| 1 | the three numbers at the top | K1, K2 | **K1** | Three KPI cards; hatched bars for 3/3 and 1 of 2; no change chips. |
| 2 | order of the offers and the comparison | F1, F2 | **F1** | Offer cards first, comparison below (plan order). |
| 3 | the comparison card | C1, C2 | **C2** | A real table from 768 px (parts as rows, offers as columns; “Not part of this offer” where a part does not apply); phones keep one block per offer. |
| 4 | buttons on each offer card | B1, B2 | **B1** | Keep them visible: View details, Copy as text, Edit, Regenerate. |
| 5 | where “Regenerate all three” sits | R1, R2, R3 | **R2** | Beside the heading above the cards, next to the drafts count. |
| 6 | the three KPI cards on phones | M1, M2, M3 | **M1** | 2 across with the third full width. |
| 7 | “made for ICP version”: link it to the ICP page? | V1, V2 | **V1** | No link; the step row already links to the ICP. There is no page for one ICP version. |
| 8 | show when each offer was made or last edited? | T1, T2 | **T1** | No, as today (the dates are stored but not shown). |
| 9 | wording about what a selected offer does (outreach is not built), on this page and in Home's Next steps line | O1, O2, O3 | **O2** | Drop “outreach”: “Your selected offer will be used to guide your lead generation.” Same change in the page description (“…to guide your lead generation”; “one” or “one or two” is choice Q), the selected banner (“It guides your lead generation. You can select one more offer, or change your choice at any time.”), the notice, and the “Selected” label's tooltip (today “This offer will guide your lead generation and outreach messaging.”, new “This offer will guide your lead generation.”). After a second offer is chosen the notice says “Both selected offers now guide your lead generation. You can change your choice at any time.” because “You can select one more offer” is no longer true then. Home's line becomes “Pick the offer that will guide your lead generation.” *Board note:* Today the offer's text is not used by research or to find companies: selecting one unlocks Find companies, and changing it makes an existing shortlist out of date. Home's Next steps line says today “Pick the offer research and drafts should focus on.” |
| 10 | the page description says “choose one”, but two offers can be selected | Q1, Q2 | **Q2** | “choose one or two”. |
| 11 | the “Edited by you” label (the server does not say who edited) | L1, L2 | **L2** | “Edited”, with the explanation “This offer was changed after the AI drafted it.” |
| 12 | tone of the notice when the server adds a warning | N1, N2 | **N2** | Amber when there is a warning to act on (same texts), green otherwise. |
| 13 | show how many offer drafts were used before the limit is reached? | D1, D2 | **D1** | Yes, a short count beside “Regenerate all three” (New; needs one new number from the server). |
| 14 | development-only Claude Code text (task number, “Tell Claude Code…”) wherever an AI step waits: the Offers waiting card, the ICP website read, the sign-up setup screen and the company research panel | W1, W2, W3 | **W1** | Keep the text in all four places, as today, in a small grey box (drawn in the Development queue variant below; on the Offers page today it is plain grey text in the card): in development the person waiting needs the task number and what to tell Claude Code. Production never shows it. |
| 15 | the selected banner for people who cannot choose offers | G1, G2 | **G2** | For researchers and reviewers only “It guides your lead generation.” (two offers: “They guide your lead generation.”), still with “Continue to find companies”. |
| 16 | disabled select buttons on out-of-date offers | S1, S2 | **S2** | Add “Make offers for your current ICP first, then choose one.” under each disabled button, and disable each card's Regenerate in this state. |
| 17 | headings when fewer than three offers are shown | H1, H2 | **H2** | Count what is shown: “Compare the two offers”, “The two offers”. |
| 18 | where the offer editor opens | E1, E2, E3 | **E2** | A panel from the right; full screen on phones. |

## 5. Find companies (14)

| # | Choice | Options shown | Approved | What the approved option means |
|---|--------|---------------|----------|-------------------------------|
| 1 | criteria pills (filter) | C1, C2, C3 | **C1** | Pills that keep “n of 22 match”, without the small bar; “Buying signal” is hidden when the search had no signals. |
| 2 | funnel numbers | F1, F2, F3 | **F1** | A count on every step plus one label: “22 shortlisted │ 37% of search results”, as on the approved elements board. The table lists why each step dropped. *Board note:* Home's Latest search card and the landing page's sample Latest search follow this. |
| 3 | two meanings of “searches” | Q1, Q2 | **Q1** | “Searches” is the allowance (3 of 25). The parts of one search are “search terms”: “3 search terms · signals: Expansion”. *Board note:* Home's Latest search card and the landing page's sample Latest search follow this. |
| 4 | where a new search starts | S1, S2 | **S1** | After the first search, a “Searches” card in every state holds the allowance bar and the button that starts a new search (Find companies again, Try again, Search again, Find more companies) with the buying signals. Before the first search, the Ready card has the same allowance bar and Find companies button in a “Searches” panel on its right, with the signals beside the preview. |
| 5 | card widths at 1,440 px | B1, B2 | **B1** | State card 8 of 12 beside Searches 4 (before the first search, the Ready card is one full-width card with its own Searches panel); “What was searched” full width. *Board note:* The shortlist 8 beside the contact panel 4 is fixed by plan 5.4 (today it is the same at xl). |
| 6 | phone card for a shortlisted company | M1, M2 | **M1** | Everything visible, as today: rank, name, website and country, quote with source, every check, the count and the button. |
| 7 | contact-check wording names the provider | W1, W2 | **W1** | Drop the provider and its plan limit: “Reading each company's own site, one at a time. This can take a few minutes.” |
| 8 | ready card wording | P1, P2, P3 | **P1** | “A preview of the search terms, built from your niche (or your ICP's industries) and countries only. The exact search terms are listed after the search.”; no “(looking for: …)”; hint “Companies that show these signs are ranked higher. Choosing none is fine.” |
| 9 | N · page name, in the top bar and Menu and as the page title | N1, N2, N3 | **N1** | Keep today's two names: the top-bar pill and the Menu say “Discover”; the page title, the browser tab and the last step say “Find companies”. *Board note:* This is the only board that asks this. The top bar and Menu on every board (the App frame board included) follow the option chosen here. Other boards' lines that name the page follow it too: Home's “Discover companies” (Next steps), “Company search on Discover”, “Find companies on Discover”, “Open Discover” and “the shortlist will be on Discover”; Offers' “Continue to find companies” (selected banner) and its option O3 “Selecting an offer unlocks Find companies.”, with Home's line under O3 “Pick an offer to unlock Find companies.”; Companies' option A2 “Find companies (Discover, admins only)”; Import's “Run in code, never AI, for imports, Add one company by hand and Discover.” (How the checks work) and “…added by hand or from Discover are not counted.” (Earlier imports); Holds and Lists' “…(imports, Add one company by hand and Discover).” (Add values, existing clients list); and the bell row “Discover search finished: …” (App frame and system pages, row 8, and the bell on every board). (The landing page keeps its own copy, plan 5.5.) |
| 10 | confirmed result | R1, R2 | **R1** | Figure (research started) + hatched bar by result, with today's lines as the key. |
| 11 | the “Removed by you” line | X1, X2, X3 | **X1** | Say “Removed: n”, which is what the number counts (companies you removed and companies the contact check removed). Not visible in this sample. |
| 12 | start time on the searching card | E1, E2 | **E1** | Show “Started at 08:55”. Home's searching card follows this. |
| 13 | Find companies button for other roles | V1, V2 | **V1** | Keep it disabled with the reason under it, so people know who can search. |
| 14 | “you can bring them back below” in the contact panel | T1, T2 | **T1** | Show the words only while an admin can still bring companies back; leave them out for other roles, on an out-of-date shortlist and after confirming. |

## 6. Import (23)

| # | Choice | Options shown | Approved | What the approved option means |
|---|--------|---------------|----------|-------------------------------|
| 1 | O · card order | O1, O2 | **O1** | Upload card and How the checks work first, then Earlier imports (plan 5.4). Reviewers: the notice spans the page and Earlier imports takes the upload card's place (row 4). |
| 2 | L · Earlier imports | L1, L2 | **L1** | One card: the overall hatched bar for all imports, then a table (from 768 px) with each import's own bar, its counts in words and short dates; a card per import on phones. The 7 tiles per import go. |
| 3 | H · page descriptions (Import and Add one company by hand) | H1, H2 | **H2** | Shorter sentences, as drawn: Import points to How the checks work; Add by hand says the checks run before anything is saved. |
| 4 | S · show each import's status (already returned, never shown) | S1, S2 | **S1** | Completed, Failed or Not finished as a chip with a shape. Not finished covers an import that is still running and one whose request stopped before it could record its end (a job can stay ‘processing’ for ever; “Importing” would then be false). A failed import says it stopped before it finished (row 3). |
| 5 | J · where the result of the import just run appears | J1, J2 | **J1** | Its own full-width cards under the upload row; the upload card resets for the next file (today's place). |
| 6 | D · confirm before importing | D1, D2 | **D1** | No dialog, as today: the tick and the Import companies button are the confirmation. |
| 7 | F · a file that is not a CSV (for example an Excel file chosen with “All files”) | F1, F2 | **F2** | Check the file type first: “This is not a CSV file. In your spreadsheet choose Save as, pick CSV, then choose the new file.” (new); no row count. |
| 8 | B · “Add one company by hand” in the header | B1, B2 | **B1** | A grey header pill. The jade “Add companies” pill stays on Home and Companies only. |
| 9 | C · the new How the checks work card | C1, C2, C3 | **C1** | 7 steps in the code's order with a result badge each, naming the 6 researched countries (GB, US, DE, IN, AE, MY), and the footer line. |
| 10 | U · file picker | U1, U2, U3 | **U1** | A “Choose CSV file” button (new wording; today the browser names its own button) with the file name beside it; no drag and drop, as today. |
| 11 | R · reviewer with no imports | R1, R2 | **R2** | Reviewers read “When a researcher or admin imports a list, the result for every row appears here.” (fragment below). |
| 12 | M · layout of Add one company by hand (plan 5.4 does not set it) | M1, M2 | **M1** | Form 8 columns + the same How the checks work card 4 columns; on phones the card follows the form, closed. |
| 13 | T · result title for a duplicate | T1, T2, T3 | **T2** | A duplicate says “Already in your list” in a neutral box (row 7); every other result keeps today's title. |
| 14 | E · the country hint “Two letters, like GB or IE” | E1, E2 | **E1** | Keep it: it shows the format only. An IE company is saved but put On hold (Region rules unknown), as How the checks work says for every country outside GB, US, DE, IN, AE and MY. |
| 15 | Q · required fields | Q1, Q2 | **Q1** | As today: no “Required” marker; every optional field says “Optional” in its hint. |
| 16 | PH · How the checks work on phones (Import and Add by hand) | PH1, PH2 | **PH1** | Starts closed under the upload card or the form; one tap opens it, so the rest is reached sooner. |
| 17 | A · confirmation wording (both pages) | A1, A2 | **A2** | Import: “Your account, the time and the file name are recorded with the import.” Add by hand: “I confirm these details were collected lawfully…” and “Your account and the time are recorded when a company is created.” |
| 18 | Y · the date message on Add by hand | Y1, Y2 | **Y2** | “Enter the date you collected it”, with no format: the date box shows its own format. The CSV rule keeps YYYY-MM-DD. |
| 19 | K · the import result page | K1, K2 | **K1** | Two cards: Import summary (Rows in the file as the big figure, a tile per result, the hatched bar) and Rows (filter and table). |
| 20 | V · status on this page | V2, V1 | **V2** | The Completed / Failed / Not finished chip beside the title, the same words as S1. |
| 21 | W · result words (here, on Import and in the bell) | W1, W2 | **W2** | The badge words everywhere: Accepted, Rejected, Duplicate, Suppressed, Existing client, On hold. In the bell (every board) this import reads “Import trade-show-leads.csv finished”, with “14 accepted, 2 on hold, 1 duplicate, 1 rejected · 1 h ago” under it; 14 accepted + 2 on hold are the 16 companies Home and Companies count as added. |
| 22 | P · colour and pattern for Accepted and Rejected, never colour alone (here and on Import) | P1, P2 | **P1** | Accepted hatched dark teal, Rejected solid red. The other four results share a name with a company status and take its colour and pattern from Companies choice S, so they are not asked here: On hold hatched jade, Suppressed solid grey, Existing client hatched grey, Duplicate dotted grey. A duplicate never becomes a company, so Duplicate shows only as an add result (Import rows and the Find companies confirm results), never as a company's status. The tiles, the legend and the words beside each bar name every result, so colour is never needed. |
| 23 | G · row cards on phones | G1, G2 | **G1** | “Row 3” and the result badge as the heading: rows come back without the company name. |

## 7. Companies (11)

| # | Choice | Options shown | Approved | What the approved option means |
|---|--------|---------------|----------|-------------------------------|
| 1 | what “Add companies” opens, in the Companies and Home headers (A) | A1, A2 | **A1** | The Import page, as the top-bar link does today. That page already offers “Add one company by hand”. Home's header button follows this choice. |
| 2 | status colours and patterns, on this card and on every board (S) | S1, S2, S3 | **S1** | One part per status, each with its own colour and pattern from one shared list. Every board (bars, pills, chips and keys) uses the same list, so a status looks the same everywhere; this is the only place it is asked. A status with no companies gets no part and no pill (as today: Duplicate and Cap reached now); “Show as table” lists all 15 with their counts, including 0. The 15 pairs:Imported: dotted tealQueued: hatched tealResearching: solid tealResearched: solid dark tealNo evidence: solid sandRestricted: hatched sandUnreachable: dotted sandNeeds resolution: solid jadeOn hold: hatched jadeSuppressed: solid greyExisting client: hatched greyDuplicate: dotted greyCancelled: solid pale greyFailed: dotted dark tealCap reached: hatched pale grey These 15 pairs are new. On the approved elements board (G2), the 4-part sample bar drew Researched hatched dark teal, Imported hatched jade, the status this board calls Needs resolution dotted teal, and On hold solid grey; with S1 they change as listed above. Limit: 15 statuses share 3 patterns, so statuses with the same pattern differ by colour only. For colour-blind viewers 5 such pairs look almost the same where both are drawn: Researching and Suppressed, Queued and Existing client, Imported and Duplicate, Needs resolution and No evidence, On hold and Restricted. The pills, in the same order as the bar, and “Show as table” give every status by name and count. |
| 3 | where the search and Status list sit (F) | F1, F2 | **F2** | At the top of the table card, so the search sits right above its results. On phones they are their own card above the company cards in both options. |
| 4 | the status card's line on phones (L) | L1, L2 | **L1** | Below 768 px it says “Choose a status to filter the list”, because phones show cards, not a table; from 768 px it keeps today's “Choose a status to filter the table”. |
| 5 | the phone card layout (P) | P1, P2, P3 | **P1** | Name link, then domain, then Status, Research, Country and Employees in a two-column grid. |
| 6 | one name for this status everywhere (N) | N1, N2, N3 | **N1** | “Needs resolution” on badges, pills, the Status list, Home's count card, the AI box, insight cards, the App frame, Landing and notifications. It is the name the product already uses in most places and it is true for every role. Every board already draws N1, so it is the only place this is asked; choosing N2 or N3 changes all of them. |
| 7 | what the page address keeps besides the status (U) | U1, U2 | **U1** | The search and the page too, so a copied link, a reload or the back button returns to the same filtered page. New behaviour. |
| 8 | what reviewers see when there are no companies (E) | E1, E2 | **E1** | The same title, no button, and “Companies appear here after an admin or researcher imports a CSV file or adds one by hand.” |
| 9 | when only the counts by status fail (C) | C1, C2 | **C2** | Keep the card with “We could not load the counts by status. The list below still works.” and Try again. |
| 10 | these stay as they work today unless you say otherwise (K) | K1, K2 | **K1** | Keep all: search runs on Search or Enter, not while typing; 25 per page with Previous page and Next page, no numbered pages; the list does not refresh by itself while research runs; no Added date column and no sorting (sorting needs a server change); both the Status and Research columns stay; Duplicate stays in the Status list, although it always finds 0 companies, because a duplicate is never added as a company. |
| 11 | badge explanations that are not true everywhere they show (W) | W1, W2 | **W2** | Drafting is not built yet, admins can release holds too, and the facts and score are on the company page, not on this list, so the status badges (also the sentence under the status on the company page) say: “We found fewer than two facts we can cite.” · “Something needs a person: sources disagree, the name doesn't match, or the draft failed our checks.” (as today) · “On hold. A reviewer or admin can release it. Nothing runs until it is released.” · “Pages on the company's own website were read. The facts we found and the score are on the company page.” (the Research badge's own wording). The intake badges say: “Added, but waiting for a person to check it. Nothing runs until a reviewer or admin releases it.” (On hold result), and the two hold reasons end with “A reviewer or admin decides.” The Import and Company boards draw W2. *Board note:* The Suppressed and Existing client badge texts follow Holds and Lists choice 12 (A drawn), as Import's results do. |

## 8. Company detail (17)

| # | Choice | Options shown | Approved | What the approved option means |
|---|--------|---------------|----------|-------------------------------|
| 1 | where the page's buttons sit | A1, A2 | **A1** | In the header card, per role: Research again / Research this company / Retry / Cancel research for admins and researchers; Place hold or Release hold for reviewers and admins. Place hold opens a small window with the optional note. |
| 2 | the score picture | S1, S2 | **S1** | A bar of met / not met / unknown under the summary line: met is hatched, not met is solid, unknown is dotted, and each has its word. |
| 3 | the two columns | L1, L2, L3, L4 | **L1** | Two separate stacks from 1,280 px, so the reading order stays as today; the shorter column simply ends. One column below 1,280 px. |
| 4 | where the choice sits | V1, V2 | **V1** | Inside Evidence and score, at its top, in a yellow box, as today. The research message points to it. |
| 5 | extra figures in the header | H1, H2 | **H1** | None: the header shows today's fields and the buttons. |
| 6 | phone order | O1, O2 | **O1** | Keep today's order: Research, Evidence and score, Public sources, About, Contacts, Hold. |
| 7 | Contacts | K1, K2 | **K1** | One card with two parts, as today: From their website, From your list. |
| 8 | the warning when a hold cancels queued research | Q1, Q2 | **Q1** | Show the yellow line drawn here, only for a queued company. |
| 9 | Place hold while research runs (company page and the Place a hold card on Holds) | R1, R2 | **R1** | Off, with the system's own words under it: “Research is running for this company. Try again when it finishes.” |
| 10 | the words in the run log | Y1, Y2 | **Y1** | Plain words for each step, as drawn: Run started, robots.txt read, Page read, Facts saved, Run ended. |
| 11 | the run log card title on phones | U1, U2 | **U1** | What happened, with the time beside it. |
| 12 | the pages-read bar | P1, P2 | **P1** | Hatched dark teal in every state (the approved element); the words say how many pages. |
| 13 | evidence from an earlier run while a new run is going | E1, E2 | **E1** | Not drawn (no sample company has an earlier run while a new one is going). Label it “From the previous run” until the new run finishes. |
| 14 | a confirm before starting research | C1, C2 | **C1** | No confirm, as today. |
| 15 | times and versions the page has but does not show | T1, T2 | **T1** | Not now. |
| 16 | sentences that mention drafts or messages (neither is built) | D1, D2 | **D2** | Reword without drafts: “We do not guess a score.”; the run message “Not enough evidence: 1 usable verified fact found and at least 2 are needed, so the company was not scored.”; the AI-guess note “An AI guess, not found in the page text. It never decides a score and is never cited.”; the Not citable badge's description “This fact cannot be cited.” |
| 17 | public results | G1, G2 | **G1** | Grouped by platform, as today. |

## 9. Holds and Lists (15)

| # | Choice | Options shown | Approved | What the approved option means |
|---|--------|---------------|----------|-------------------------------|
| 1 | 1 · where “Place a hold” sits on wide screens | A, B | **A** | Beside the held list (8 of 12 columns, Place a hold 4). Researchers have no Place a hold card, so their list takes the full width. |
| 2 | 2 · who held a company and when | A, B, C | **A** | “Held by you”, “Held by a teammate” or “Held automatically”, with the date, newest first (the planned bell names people the same way: you, a teammate or the system). Needs a small server change: the held list must send who placed the hold and when. It goes into CR-012 (the board says CR-011: the number planned before CR-011 was used on main). |
| 3 | 3 · country on held cards | A, B | **A** | Show the country after the domain. The server already sends it, and it explains “Region rules unknown”. |
| 4 | 4 · the reason card | A, B | **A** | The three reasons as today, zero counts kept. “No reason recorded” appears only if a held company has no reason. |
| 5 | 5 · more than 100 holds, more than 10 search matches | A, B | **A** | “On hold” always shows the true total. Above 100 the list shows 100 at a time with “Show more”, and the reason card says it counts the companies loaded so far. Place a hold adds “Showing the first 10 matches. Type more of the name to narrow the search.” when there are more. |
| 6 | 6 · a note when placing a hold here | A, B | **A** | As today, no note on this page. The company page keeps its “Why are you holding it? (optional)”. |
| 7 | 7 · text in the release window (Holds and the company page) | A, B | **A** | “The company goes back to the status it had before the hold, or to Imported if it was held automatically or was queued for research. The release is recorded with your name.” The company page draws the same window with this text; its board follows this choice and does not ask again. |
| 8 | 8 · confirm button colours in every confirm window | A, B | **A** | Red only when the action takes something away; the dark teal main button when nothing is lost. Any other new confirm window follows the same rule. Every confirm window on every board, as its board draws it (title → button): [• Holds “Release the hold on Holtby Cold Chain?” → “Release hold”: teal (red today). • Lists “Remove wrenfieldpack.example?” → “Remove entry”: red (as today; it takes away a protection); “Add 4 values to the do-not-contact list?” → “Add to list”: teal (new, only with choice 15 A). • Company page “Release the hold on Holtby Cold Chain?” → “Release hold”: teal (red today); “Place a hold on Tamsworth Pallet Co?” → “Place hold”: teal (new, only with the company page's choice A1); “Use this fact?” → “Yes, use this fact”: teal (red today); “Stop researching Quillon Haulage?” → “Stop research”: red (as today). • ICP “Read your website again?” → “Yes, read again”: teal (new, only with ICP choice C1 or C2; nothing is lost). • Offers “Select this offer?” → “Select offer”: teal (as today); “Make all three offers again?” and “Make this offer again?” → “Yes, make again”: red (as today; the old offers are not kept). • Find companies “Start research for 18 companies?” → “Confirm and start research”: teal (as today); “Find companies again?” → “Yes, find again”: teal (as today). • Import “Import 18 rows?” → “Import companies”: teal (new, only with Import choice D2). • Members “Remove daniel@acme.example?” → “Remove member”: red (as today; it takes away the person's access). • App frame “Sign out of StoolGTM?” → “Sign out”: teal (new, only if Sign out option B is chosen; nothing is lost).] |
| 9 | 9 · the empty Holds page | A, B | **A** | Keep the number and reason cards, showing 0. |
| 10 | 10 · how each list is laid out | A, B | **A** | A list card (numbers and table) with its own “Add values” card under it. From 1,280 px the two lists sit side by side and their tables and forms line up. On phones each list is followed by its form. Keyboard and screen-reader order is the same at every width: do-not-contact list, its form, existing clients, its form. |
| 11 | 11 · Existing clients: parts that are never saved | A, B, C | **A** | Drop “Reason (optional)” and the Reason column (the server never saves a client reason), the Type column, and the “domains” and “email addresses” tiles (the list takes domains only, so domains always equals entries and email addresses is always 0). A new line, “This list takes domains only.”, sits beside the entries tile. |
| 12 | 12 · texts that say more than the product does | A, B | **A** | Page: “Two lists keep the wrong companies out of research. Every import is checked against both.” (drops “before anything else happens”). Warning: “Companies that match are marked Suppressed at once. Queued research for them is cancelled and running research is asked to stop.” (drafts do not exist yet). Existing clients: “…never researched.” (StoolGTM sends no messages). The clients form adds: “New domains are checked for companies added from now on (imports, Add one company by hand and Discover). Companies you already have keep their status.” Import's Suppressed and Existing client results drop “or messaged” the same way. The Suppressed and Existing client status badges (Companies list, and the status sentence on the company page) drop “or message” the same way: “On your do-not-contact list. We won't research this company.” and “On your existing-client list. We won't research this company.” |
| 13 | 13 · long lists (one upload can add 5,000 values) | A, B, C | **A** | 25 rows per page, newest first, with “Previous page”, “Page 1 of 3” and “Next page”, as on Companies. |
| 14 | 14 · phone card layout (Holds and Lists) | A, B | **A** | The name or value first, then the details with their labels, then a full-width button (Release hold, Remove). Search results in Place a hold keep the status and the button on one line. |
| 15 | 15 · confirm before adding to the do-not-contact list | A, B | **A** | Ask first, with the number of values (preview on the right), because matching companies are marked Suppressed at once and removing the value later does not undo it. Existing clients needs no confirm: it changes no company you already have. |

## 10. Members (10)

| # | Choice | Options shown | Approved | What the approved option means |
|---|--------|---------------|----------|-------------------------------|
| 1 | where 'Your team' and the invite card sit | O1, O2 | **O1** | 'Your team' first, 4 of 12 columns, with the invite card beside it (8 of 12). On phones: 'Your team', then the invite card, then the members. This follows the plan's order. |
| 2 | what the 'Your team' card shows | K1, K2, K3 | **K1** | The number of members (active and invited together, the same as 'Members (4)') as the big figure, a patterned bar of active against invited, and one bar per role. This replaces today's dark highlighted 'active' tile. |
| 3 | people who are invited but have not joined yet | P1, P2 | **P1** | One list for everyone; an 'Invited' badge marks them, as today. |
| 4 | the controls on each member card | A1, A2, A3 | **A1** | Role ticks, 'Save roles' and 'Remove' on every card, as today, with the role descriptions shown once, in the invite card, so the cards stay short. |
| 5 | a letter circle on each member card | I1, I2 | **I1** | Yes: the first two letters of the email in a circle, the same rule as your avatar in the top bar. Decoration only; screen readers skip it. |
| 6 | the words on the invite button | B1, B2 | **B2** | 'Create invitation', which matches the result 'Invitation created'. The product cannot yet confirm that an email reaches the person (decision D-10 is still open), so the button should not promise sending. |
| 7 | role descriptions that mention features not built yet | R1, R2 | **R2** | Trim them to what works today, as drawn in the invite card (for example Reviewer: 'Manages holds and resolves conflicts.') and the hint 'Choose one or more. One person can hold several roles.' Home's Setup checklist also drops 'Researchers prepare, reviewers approve.', so its 'Invite your team' line reads 'Add researchers and reviewers. One person can hold several roles.' (drawn on Home). |
| 8 | the last active admin and removing yourself | L1, L2 | **L1** | As today: the page lets you try and the server refuses. A role change shows 'An organization must keep at least one admin.' on the card; a removal shows it in the 'Member not removed' notice above the list. Removing yourself while another active admin remains goes ahead after the normal confirm. |
| 9 | what the confirm says when the person never joined | C1, C2 | **C2** | For invited people only: 'Their invitation is withdrawn. They cannot join Acme Research Ltd unless you invite them again.' |
| 10 | what researchers and reviewers see on this page | V1, V2 | **V1** | The single notice, as today. |

## 11. Landing (19)

| # | Choice | Options shown | Approved | What the approved option means |
|---|--------|---------------|----------|-------------------------------|
| 1 | when the four links move into the menu | B2, B1 | **B2** | Below 1,280 px: the rule you approved for the app’s bar (pill nav from 1,280 px, Menu button below), so both bars behave the same. |
| 2 | the hero picture | H1, H2, H3 | **H1** | A mini bento of three real Home cards: Researched (number and change), Insights and Latest search, labelled “Sample data”, beside the text (5 + 7 of 12 columns). |
| 3 | where the research rules sit | R1, R2 | **R1** | In a card under the hero text, beside the sample, from 1,024 px; on phones after the sample, as today. The page order stays the same for screen readers. |
| 4 | how the hero sample behaves | T1, T2 | **T1** | One still picture: nothing inside can be clicked or reached with the Tab key; screen readers hear one sentence with all its numbers. |
| 5 | which cards the hero sample shows on phones | Q1, Q2 | **Q1** | All three cards, one under the other; Latest search drawn as on the Home board's phone view (five bars and the shortlisted label, the Home board's recommended choice M1). |
| 6 | sample names that look real · also the sample finding in the sign-in panel (Sign in, create account, onboarding board) | N1, N2 | **N1** | Invented names from the shared sample: Fernhollow Foods and fernhollowfoods.example, lissadellcold.example and northwicktemp.example; no personal name (the draft goes to the Head of Operations). |
| 7 | fit scores in the samples · also the sample finding in the sign-in panel (Sign in, create account, onboarding board) | F1, F2 | **F1** | The product's own result per criterion: Met, Not met or Unknown, with a count such as “3 of 4 criteria met”. No 0–100 number, no “Strong fit”, no “Sort by fit”. |
| 8 | drafts and approval (not built yet) | D1, D2, D3 | **D1** | Keep every word; add a “Coming soon” tag to the two draft samples (Features card 4 and Module 03). |
| 9 | the ICP sample | S1, S2 | **S1** | The real ICP page: its first three steps, Business information, ICP and Review (Offers and Find companies follow), and rule types Must have, Good to have, Rules a company out. |
| 10 | the Discover preview | P1, P2 | **P1** | The niche and countries from the ICP and two shortlisted sites. No typed search and no Add button: a search is built from the ICP and an admin confirms the shortlist. |
| 11 | research wording and public mentions (CR-⁠008) | W1, W2 | **W1** | Keep the words (plan 5.5). The FAQ answer, “Own-domain research” and “Company sites only” describe the website part of research. |
| 12 | a dark pill for the section on screen | A1, A2 | **A1** | No: the four links stay plain, as today. |
| 13 | the final call-to-action card | C1, C2 | **C1** | The brand colour, as today, with its faint ring. |
| 14 | the word “evidence” in that card | E1, E2 | **E1** | White, with a jade underline: jade stays a fill, as approved for palette B. |
| 15 | the big “0” | Z1, Z2 | **Z1** | Keep it with no label: it is a rule of the product, not a measured figure. |
| 16 | two claims in the copy | K1, K2 | **K1** | Keep “Create a free workspace” and “see researched, scored companies the same day” (copy unchanged, plan 5.5). StoolGTM has no prices or plans today. |
| 17 | the footer | FT1, FT2 | **FT1** | Keep the faint StoolGTM watermark, and “Privacy (coming soon)” and “Terms (coming soon)” as plain text until those pages exist. |
| 18 | signed-in visitors | G1, G2 | **G1** | The same page for everyone, as today; the page does not check who is signed in. |
| 19 | logo strip, statistics, testimonials | X1, X2 | **X1** | Leave them out: none exist, as on today's page. |

## 12. Sign in and onboarding (15)

| # | Choice | Options shown | Approved | What the approved option means |
|---|--------|---------------|----------|-------------------------------|
| 1 | adding any of the missing sign-in features | N1, N2 | **N1** | None in this redesign: the plan keeps sign-in, create account and setup working as they do today. Each would be its own change. |
| 2 | the brand panel on phones | P1, P2, P3 | **P1** | A small gradient card under the form with today's two lines. Same content and order as today, in the new look. |
| 3 | when the brand panel appears and how wide it is | B1, B2, B3 | **B1** | As today: from 1,024 px wide, form and panel half and half. At 768 px each half would be narrower than the 400 px form. |
| 4 | the highlighted word in the panel headline (“source”, “researched”) | H1, H2 | **H1** | White with a jade underline. Jade as text measures 5.43:1 on the darkest gradient colour but only 2.82:1 on the middle one. |
| 5 | how the three steps are shown on wide screens | S1, S2, S3 | **S1** | One white card with numbered steps. Readable over every part of the gradient. |
| 6 | the three steps on phones and tablets | T1, T2 | **T1** | As today: not shown below 1,024 px; phones get the small card. |
| 7 | the pill “Set up in minutes” and the headline “From your website to researched prospects.” | K1, K2 | **K1** | Keep both word for word, as today. Words stay unless you change them, and they say no more than today. |
| 8 | two intro lines that say slightly more than the app does | C1, C2, Why | **C1** | Keep both word for word, as today. Words stay unless you change them. |
| 9 | the two-step indicator (New) | I1, I2, I3 | **I1** | “1 Name and website” then “2 Your ICP”. Step 1 gets a tick once the organisation exists; if the read fails, step 2 stays current and is never ticked. |
| 10 | card width at 1,440 px | W1, W2, W3 | **W1** | As today: one centred card, 448 px wide. |
| 11 | a way to sign out during setup | O1, O2 | **O1** | As today: none. The plan keeps setup's behaviour unchanged. |
| 12 | where the logo goes | L1, L2 | **L1** | As today: on sign in and create account it opens the landing page; on setup it reloads setup. |
| 13 | a website shorter than 3 characters | V1, V2 | **V1** | Show “Enter your website address, like yourcompany.com” under the box. Today the button seems to do nothing. |
| 14 | a short result before the ICP page opens | E1, E2 | **E1** | As today: go straight to the ICP page. |
| 15 | the notice when automatic ICP creation is not set up on the server | A1, A2 | **A2** | Titled “We could not create your ICP”, the title the ICP page already uses, with the same reason. |
