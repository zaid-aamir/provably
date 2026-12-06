# Redesign progress ("Mist & blush")

Read this first if you are picking the redesign up in a new session. The plan is `docs/design.md`.
The owner's rules: build everything first and test once at the very end; commit each finished part locally
(checkpoint commits are untested, and that is fine); do not push until the final check round is done.

## Parts

| # | Part | State |
|---|---|---|
| 1 | Screenshot tool (`npm run screenshots`), design plan, report page split into tabs | Done, tested, pushed |
| 2 | Colours, fonts, layout shell and shared pieces (top bar, footer, logo, search box, page changes, animation system) | Being written now (files may be half-written) |
| 3 | Home page (headline, search, example repos, branch-line drawing, how it works) | Written, committed locally (f535aaf), NOT tested yet |
| 4 | Report page, top: page head, Get badge / Share report, summary card, "can't detect" note, evidence list | Being written now (files may be half-written) |
| 5 | Report page, other tabs: Patterns (with chart), Questions to ask, About this scan | Being written now (files may be half-written) |
| 6 | Scanning screen, error pages and "not found" | Being written now (files may be half-written) |
| 7 | About and Privacy pages | Written, committed locally (pending), NOT tested yet |
| 8 | Final check round (see below) | Not started |

Animations are part of each page above (the shared animation system is in part 2), not a separate part.

## Files of each part

**Part 2** (foundation): `src/web/styles/tokens.css`, `src/web/styles/fonts.css`, `src/web/styles/base.css`, `src/web/styles/motion.css`, `src/web/styles/shell.css`, `src/web/styles/tabs.css`, `src/web/styles/index.css`, `src/web/styles.css`, `src/web/main.tsx`, `src/web/index.html`, `src/web/public/favicon.svg`, `src/web/site.ts`, `src/web/app.tsx`, `src/web/router.tsx`, `src/web/ui`, `src/web/report/page-head.tsx`, `test/web/styles.test.ts`, `test/web/ui.test.tsx`, `test/web/app.test.tsx`, `test/web/router.test.ts`, `test/web/wording.test.tsx`, `test/web/setup.ts`

**Part 3** (home): `src/web/pages/home.tsx`, `src/web/pages/home-hero.tsx`, `src/web/styles/home.css`, `test/web/home.test.tsx`

**Part 4** (report-top): `src/web/report/report-view.tsx`, `src/web/report/report-header.tsx`, `src/web/report/summary-card.tsx`, `src/web/report/cannot-detect.tsx`, `src/web/report/evidence-row.tsx`, `src/web/report/evidence-tab.tsx`, `src/web/report/share.tsx`, `src/web/report/format.ts`, `src/web/styles/report.css`, `test/web/report-summary.test.tsx`, `test/web/helpers.ts`

**Part 5** (report-tabs): `src/web/report/patterns-tab.tsx`, `src/web/report/chart.tsx`, `src/web/report/questions-tab.tsx`, `src/web/report/scan-tab.tsx`, `src/web/styles/report-tabs.css`, `test/web/report-tabs.test.tsx`

**Part 6** (states): `src/web/pages/report.tsx`, `src/web/report/loading-screen.tsx`, `src/web/report/error-state.tsx`, `src/web/pages/not-found.tsx`, `src/web/styles/loading.css`, `src/web/styles/states.css`, `test/web/report-states.test.tsx`, `test/web/not-found.test.tsx`

**Part 7** (article): `src/web/pages/about.tsx`, `src/web/pages/privacy.tsx`, `src/web/styles/article.css`, `test/web/pages.test.tsx`

## If a part is still "being written"

Its files may be incomplete. Check `git status` and read the files listed for that part, then finish it by
following `docs/design.md`. On the owner's PC the full brief for every part is in
`.screenshots/redesign-briefs.js` and the design mock-ups are in `.screenshots/design-mocks/credit-line/`
(both are local only, not in git). Commit the part when it is finished, then update this file.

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

### home

Unsure or unfinished:
  - Nothing was run or looked at in a browser, as instructed. The hero drawing is the first thing to check at 1280px and 390px.
  - The dashed side branch is a CSS dashed border with round corners (.hero__branch). Browsers draw the dashes slightly differently, so check that the hollow ring sits on its top-left corner and the blush dot sits on its right edge.
  - Compact drawing height: I calculated about 219px at 390px wide. A label that wraps on a 320px phone adds about 17px per extra line.
  - Disc positions are calculated, not seen. Each disc sits in a zone with no text, including the far end of its drift: a (blush) top right above the first label, b (mist) inside the loop of the side branch, c (blush) around the end of the main line. On phones disc a is 40px and drifts up into the 44px gap under the example chips, with about 12px to spare.
  - Headline wrapping at 1280px: the text column is about 656px and I estimate the headline needs about 613px for two lines. If the font runs wider it wraps to three lines, which is still fine but taller.
  - .home uses overflow: hidden, switched to overflow: clip where supported, to clip the steps line (it runs 100vw past both edges) and the drifting discs. Check for no sideways scrolling at 390px.
  - The steps line uses the shared line-grow keyframe from far off-screen left, so it sweeps across the visible part quickly. On phones it switches to bar-grow.
  - home.test.tsx checks that any inline style on the page holds only custom properties (the stagger index). It tolerates jsdom dropping custom properties, but I could not confirm how jsdom serialises '--i: 0'.
  - The drawing's labels (Commit 505a73f, Squash merge #13567, Commit ba588a7) are illustration text as the brief specified. They are aria-hidden and not linked to GitHub. If the wording check treats them as claims that need links, that is a product decision.

Needs from other parts:
  - test/web/app.test.tsx (not mine) still expects the old home page: an h1 named 'Byline' and a button named 'Check'. It needs the new h1 'How much of a repo is declared AI work?' and the button 'Check repo'.
  - src/web/app.tsx must wrap the page in the keyed <div class="page"> and the top bar must link to /#how-it-works. The home page provides <h2 id="how-it-works"> with scroll-margin-top.
  - No change needed in the shared components. I coded against ui/repo-search.tsx, ui/motion.ts and site.ts as they exist now. home.test.tsx imports EMPTY_INPUT_MESSAGE from src/web/ui/repo-search and EXAMPLE_REPOS from src/web/site, so those exports must stay.

Done differently from the plan:
  - The line under the steps has a second short sentence: 'Things that only look AI-like are shown separately and never change the number.' The brief asked for one line there but also asked to keep that fact from the old page, and no other prescribed copy held it.
  - The hero drawing is plain HTML boxes styled in CSS, not an SVG, and does not use the shared RailNode. Real text labels wrap on narrow phones instead of shrinking or overflowing. The drawing language is the same (solid slate line and dot, hollow ring, dashed side branch, blush dot with slate edge, blush tag).
  - The dashed side branch loops back to the main branch below the blush dot, as in paper-trail's drawing. I left out paper-trail's two dashed 'ghost' commits and the dotted tail to keep it calm and compact.
  - The discs are small (40 to 112px) and sit beside or inside the line work rather than as large washes behind the whole drawing as in paper-trail. That was the only way to guarantee they never sit under text at any width.
  - The discs do not have their own fade-in; they appear with the page's own entrance. Every other part of the drawing animates once with shared keyframes (bar-grow, pop, row-in, fade). I added no keyframes of my own.
  - Breakpoints: the hero goes to one column with the compact drawing at 1000px and below (so tablets also get the compact drawing, left aligned under the examples). The steps turn vertical at 860px and below, as in the mock.
  - The hero is a two-column grid (text, then a 360px drawing column) rather than credit-line's absolutely positioned art, so the drawing can never overlap the text.
  - Each step has a short slate drop from its numbered commit to its card (from paper-trail), and the numbers have a slate edge to match the shared blush credit node.
  - The example repos are a <p> with a label span and four chip links (as in the mock), not a list.

### article

Unsure or unfinished:
  - Nothing was run, as instructed: no tests, typecheck, lint, build or screenshots. Everything was checked by reading only.
  - The large SquashTrace drawing has never been seen in a browser. RailNode strokes grow with the node, so at 80px tall (64px on phones) the lines are about 7px thick. I draw the main branch as a CSS line behind the node at the same thickness. Check that the line passes through the middle of the hollow ring, sits behind it, and that the size looks right.
  - The 'On this page' list: it sits on the right and stays in view from 960px wide; below that it is a white box with two columns of links under the lead. Check long link names wrapping at 390px and that the sticky list behaves while scrolling.
  - The 'How it works' line: check it runs from the middle of dot 1 to the middle of dot 3 and stays behind the numbers.
  - Tier cards: the 22px node sits in a 24px column, level with the first line of the tier name, and the tag wraps under the name on phones. In jsdom the name and the tag are separate spans; I added a space between them so screen readers do not run the words together, but it was not tested with a screen reader.
  - pages.test.tsx assumes RailNode and Icon render an svg with aria-hidden="true" (true in the files on disk now).
  - If the styles test is strict about more than colours and motion: article.css uses 'background: none', two local custom properties (--article-dot, --tiers-node) and box-shadow: 0 0 0 4px var(--c-page) for the gap around step numbers (the mock does the same).
  - The axe 'region' rule does not run when axe is given only the test container, so adding a nav does not change that; I confirmed this by reading axe-core's code, not by running it.

Needs from other parts:
  - Nothing blocks these pages. They rely on RailNode (src/web/ui/graph.tsx), Icon (src/web/ui/icons.tsx) and src/web/site.ts as they are on disk now.
  - Optional, router or main.tsx (not mine): opening a link such as /about#limits in a new tab will probably not scroll to the section, because the page is drawn after the browser has already looked for the id. Clicking the section links inside the page works. Scrolling to location.hash after the first render would fix it.
  - Optional, foundation: the shared page frame for About and Privacy (the Article component) lives in about.tsx because I could not add files. It could move to its own file (for example src/web/ui/article.tsx) later; privacy.tsx imports it from './about' today.
  - For the foundation engineer to keep in mind: article.css draws the main branch line behind the large SquashTrace node from the geometry in graph.tsx (squash viewBox 40 x 24, line through x = 12, strokes 2 units). If that geometry changes, .article__drawing-art in article.css must change with it.

Done differently from the plan:
  - Privacy text changed because it was no longer true: the old line 'The badge shows no number' is wrong, since the badge now shows the commits number (for example "12% AI-declared") or "view report" (src/worker/badge.ts). The README badges section now says so, says Byline works the number out itself, and that the badge's text is kept up to 24 hours. 'What is kept' now mentions that badge text before 'Nothing else is stored.' The owner may want to read these two paragraphs.
  - About text: 'they sit in their own section with a commits-over-time chart' became 'their own tab of the report', because Patterns is now a tab.
  - About: the three step titles are now h3 headings without their final full stop; the tier names lost '(counted)' / '(not counted)' because the same words are now the tags 'Counted' / 'Not counted' (sentence case).
  - Long paragraphs were split into shorter paragraphs and lists (step 2, Tier A, SquashTrace, Privacy 'What is kept'). The Cloudflare / IP address item in 'About you, the visitor' became a paragraph under the three ticked promises, because it is a disclosure, not a promise. 'What reports show' also uses the ticked list.
  - The SquashTrace caption says 'The pink dot' instead of 'the blush dot': plain language for visitors who do not know the palette name.
  - The SquashTrace drawing sits in one white panel with its caption beside it (drawing left, the three caption lines right; stacked on phones), placed after the first paragraph, instead of floating beside the whole section's text: the 68-character column is too narrow to share with a drawing.
  - Tier C's card has a dashed outline and no white fill, to say 'not on the record' in the drawing language. The design only asked for the empty node and the 'Not counted' tag.
  - The two-column layout starts at 960px, not at the 760px phone breakpoint, because the text column plus the side list do not fit below that.
  - The visible 'On this page' title is aria-hidden; the nav's aria-label says the same words to screen readers, so it is not read twice.
  - The shared page frame (Article) and its ArticleSection type are exported from about.tsx, since I may only edit my four files.
