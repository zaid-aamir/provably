# Redesign progress ("Mist & blush")

Read this first if you are picking the redesign up in a new session. The plan is `docs/design.md`.
The owner's rules: build everything first and test once at the very end; commit each finished part locally
(checkpoint commits are untested, and that is fine); do not push until the final check round is done.

## Parts

Last updated: 6 Dec 2026, after the owner paused the build. **Nothing is half-written**: the six builders were paused
a few minutes after they started, while they were still reading, and had not changed any file.

| # | Part | State |
|---|---|---|
| 1 | Screenshot tool (`npm run screenshots`), design plan, report page split into tabs | Done, tested, pushed |
| 2a | Shared stylesheets: colours, fonts, base styles, animation system, top bar / footer / page head styles, tab styles (`src/web/styles/tokens.css`, `fonts.css`, `base.css`, `motion.css`, `shell.css`, `tabs.css`, `index.css`) | Written, committed locally, NOT tested. Not switched on yet: `src/web/main.tsx` still loads the old `src/web/styles.css`, so the site still looks like before |
| 2b | Layout shell and shared pieces in code: top bar, footer, logo, search box, copy button, count-up, branch-line nodes, page head, page changes (`src/web/app.tsx`, `router.tsx`, `index.html`, `site.ts`, `src/web/ui/*`, `src/web/report/page-head.tsx`), then switch `main.tsx` to `./styles/index.css` and delete `styles.css` | **Next. Not started** |
| 3 | Home page | Not started |
| 4 | Report page, top: page head, Get badge / Share report, summary card, "can't detect" note, evidence list | Not started |
| 5 | Report page, other tabs: Patterns (with chart), Questions to ask, About this scan | Not started |
| 6 | Scanning screen, error pages and "not found" | Not started |
| 7 | About and Privacy pages | Not started |
| 8 | Final check round (see below) | Not started |

Do the parts in this order, one at a time: finish and commit a part before starting the next. Part 2b must come first
because every page uses its pieces. The page stylesheets `home.css`, `loading.css`, `states.css` and `article.css`
hold temporary rules; `report.css` and `report-tabs.css` do not exist yet (parts 4 and 5 create them, and
`index.css` already imports them).

Animations are part of each page above (the shared animation system is in part 2a), not a separate part.

## Files of each part

**Parts 2a and 2b** (foundation): `src/web/styles/tokens.css`, `src/web/styles/fonts.css`, `src/web/styles/base.css`, `src/web/styles/motion.css`, `src/web/styles/shell.css`, `src/web/styles/tabs.css`, `src/web/styles/index.css`, `src/web/styles.css`, `src/web/main.tsx`, `src/web/index.html`, `src/web/public/favicon.svg`, `src/web/site.ts`, `src/web/app.tsx`, `src/web/router.tsx`, `src/web/ui`, `src/web/report/page-head.tsx`, `test/web/styles.test.ts`, `test/web/ui.test.tsx`, `test/web/app.test.tsx`, `test/web/router.test.ts`, `test/web/wording.test.tsx`, `test/web/setup.ts`

**Part 3** (home): `src/web/pages/home.tsx`, `src/web/pages/home-hero.tsx`, `src/web/styles/home.css`, `test/web/home.test.tsx`

**Part 4** (report-top): `src/web/report/report-view.tsx`, `src/web/report/report-header.tsx`, `src/web/report/summary-card.tsx`, `src/web/report/cannot-detect.tsx`, `src/web/report/evidence-row.tsx`, `src/web/report/evidence-tab.tsx`, `src/web/report/share.tsx`, `src/web/report/format.ts`, `src/web/styles/report.css`, `test/web/report-summary.test.tsx`, `test/web/helpers.ts`

**Part 5** (report-tabs): `src/web/report/patterns-tab.tsx`, `src/web/report/chart.tsx`, `src/web/report/questions-tab.tsx`, `src/web/report/scan-tab.tsx`, `src/web/styles/report-tabs.css`, `test/web/report-tabs.test.tsx`

**Part 6** (states): `src/web/pages/report.tsx`, `src/web/report/loading-screen.tsx`, `src/web/report/error-state.tsx`, `src/web/pages/not-found.tsx`, `src/web/styles/loading.css`, `src/web/styles/states.css`, `test/web/report-states.test.tsx`, `test/web/not-found.test.tsx`

**Part 7** (article): `src/web/pages/about.tsx`, `src/web/pages/privacy.tsx`, `src/web/styles/article.css`, `test/web/pages.test.tsx`

## How to build a part

Follow `docs/design.md`. On the owner's PC the full brief for every part is in
`.screenshots/redesign-briefs.js` and the design mock-ups are in `.screenshots/design-mocks/credit-line/`
(both are local only, not in git). The briefs also give the exact names and props of the shared pieces that part 2b must
provide. Commit the part when it is finished, then update this file.

## The final check round (after every part is written)

1. `npm run typecheck`, `npm test`, `npm run build`. Fix whatever fails; update tests that only checked the old layout.
2. One headless-browser pass at 1280px and 390px: `npm run screenshots -- --tiles`, look at the pictures in
   `.screenshots/`, fix anything that looks broken. Keep a final set in `docs/screenshots/`.
3. Re-run step 1 once. Then commit and push everything to origin/main.
4. Tell the owner in plain language: what changed, where the screenshots are, how to see it (`npm run dev:demo`),
   how to put it live (`npm run deploy`), what was done differently from his layout and why (fonts are served from
   our own site instead of Google because the privacy page promises no third-party requests; dark mode was
   dropped because his palette is light only), and anything still wrong.

Also still to do in the final round: update `CLAUDE.md` (layout section, design rules, `npm run screenshots`),
and check that the JavaScript bundle is at most 44.2 kB gzipped (it was 29.2 kB before the redesign).

## Notes from the builders (things the check round should look at first)

(none yet)
