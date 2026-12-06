# Redesign progress ("Mist & blush")

Read this first if you are picking the redesign up in a new session. The plan is `docs/design.md`.
The owner's rules: build everything first and test once at the very end; commit each finished part locally
(checkpoint commits are untested, and that is fine); do not push until the final check round is done.

## Parts

| # | Part | State |
|---|---|---|
| 1 | Screenshot tool (`npm run screenshots`), design plan, report page split into tabs | Done, tested, pushed |
| 2 | Colours, fonts, layout shell and shared pieces (top bar, footer, logo, search box, page changes, animation system) | Written, committed locally (a232e00), NOT tested yet |
| 3 | Home page (headline, search, example repos, branch-line drawing, how it works) | Written, committed locally (f535aaf), NOT tested yet |
| 4 | Report page, top: page head, Get badge / Share report, summary card, "can't detect" note, evidence list | Written, committed locally (fffcc08), NOT tested yet |
| 5 | Report page, other tabs: Patterns (with chart), Questions to ask, About this scan | Written, committed locally (1fd9479), NOT tested yet |
| 6 | Scanning screen, error pages and "not found" | Written, committed locally (ba385e0), NOT tested yet |
| 7 | About and Privacy pages | Written, committed locally (a6bcdc5), NOT tested yet |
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

### foundation

Unsure or unfinished:
  - Nothing was run (per the rules): no tests, typecheck, lint or build. Everything below is from reading only.
  - The view-transition path in router.tsx cannot run in jsdom, so no test covers it. In the browser round, check: a page change from a scrolled-down report to home (the old page should fade out where it stood, top bar steady, no jump), and two quick page changes in a row. It sets --vt-scroll on <html> and waits for the new page's render (with a 400 ms fallback) inside document.startViewTransition.
  - test/web/ui.test.tsx, 'CountUp counts up from 0 in a real browser': it stubs matchMedia and requestAnimationFrame and fakes only setTimeout. It is the most intricate new test, so look there first if ui.test fails.
  - test/web/ui.test.tsx CopyButton tests use vi.useFakeTimers() plus a small settle() helper (act + five microtask ticks) to let the clipboard promise resolve. If 'copied' is not reached, the tick count is the place to look.
  - test/web/styles.test.ts may flag other engineers' CSS for reasons that are test strictness rather than real mistakes: a CSS colour name used as a plain word in a value (for example an animation or grid-area called gold, tan, snow, linen), a transition item that names no property, or color-mix()/hsl(). A grep near the end showed no hex, rgb(), 'infinite' or bad transitions in the page stylesheets, but they were still being written.
  - test/web/app.test.tsx depends on other engineers' pages: home <h1> exactly 'How much of a repo is declared AI work?', the home button 'Check repo', exactly one textbox on home, the scanning screen <h1> being 'owner/name' (via PageHead), and About / not-found each having one <h1>. Fetch is stubbed to never answer so report routes stay on the scanning screen.
  - Heading name 'owner/name': PageHead's <h1> is <span>owner/</span>name. Its accessible name is 'owner/name' only if jsdom reports the span as display:inline (jsdom 31 has a real style resolver, so it should). If tests see 'owner/ name', that is the cause.
  - test/web/router.test.ts relies on history.length growing after pushState in jsdom, and installs/removes a fake Element.prototype.scrollIntoView around each test.
  - test/web/wording.test.tsx was left unchanged. It still expects the strings 'Evidence (', 'Patterns (not counted)', 'Commits over time', 'Data fetched from GitHub' and the h2 'Declared AI use' inside the report; they were all still present in the report code when I looked, but they belong to other engineers.
  - TypeScript details worth a look at typecheck: typeof document.startViewTransition guard (lib.dom declares it as always present), MockInstance<typeof window.scrollTo> in router.test.ts, and the pathLength prop on <circle> in graph.tsx.
  - Bundle size was not measured. My additions are small (router about 1 KB, components about 2 KB before gzip, no libraries).

Needs from other parts:
  - Nothing blocking. I read the other engineers' files as they stood near the end and their uses of the shared pieces match the signatures (icon names, RailNode kinds, CopyButton props, PageHead, RepoSearch hero, stagger, CountUp).
  - Home (already done by the home engineer, keep it): an element with id "how-it-works" must stay on the home page. The top bar link "/#how-it-works" scrolls to it.
  - Everyone, for their tests: the CopyButton's <button> always contains the text "Copied!" (aria-hidden, swapped in by CSS), so queryByText('Copied!') finds it before any click. Assert on data-state="copied" or the role="status" text instead. report-summary.test.tsx already does this.
  - Everyone, for their tests: dom-testing-library treats every <header> as role "banner" and every <footer> as "contentinfo". PageHead renders <header class="repohead"> inside main, so getByRole('banner') on a report page would find two. Query the shell by class (header.topbar, footer.footer), as app.test.tsx does.
  - docs/redesign-progress.md is not my file: part 2 (foundation) can be marked written, not tested.

Done differently from the plan:
  - RepoSearch (hero) returns one wrapper <div class="search-block"> around the form, the hint line and the error, instead of three loose siblings, so it behaves as one item inside the home page's layout. The home engineer already wraps it in its own div, so nothing changes for them.
  - Both search forms have role="search" with their own aria-label ("Check a repo" for the hero, "Top bar" for the bar). Reason: if an error page ever shows both, axe requires landmarks to have different names, and the labels differ from the input labels so getByLabelText('GitHub repo') / ('Check another repo') still find exactly the input.
  - PageHead returns one wrapper <div class="page-head"> around the back link and <header class="repohead">, and the sub slot is a <div class="repohead__meta"> (not a <p>) so callers can pass any content. The <h1> text is exactly owner/name.
  - CopyButton renders two siblings (the button and the hidden role="status" line). data-state is idle | copied | failed (base.css only styles copied). The default announcement is the copied label ("Copied!") unless announce is given. It also exports COPIED_HOLD_MS and COPY_FAILED_MESSAGE.
  - CountUp: while counting it renders the moving number aria-hidden plus the final number visually hidden, so screen readers never read a half-way number. In tests and with reduced motion it is the plain final number, as specified.
  - RailNode geometry, which the other engineers have already built on: every node is 24 units tall with the branch line through x = 12; all are square except 'squash', which is 40 wide. The squash side branch is dashed (docs/design.md) although the mock drew it solid.
  - RailNode 'active' on a light surface is a slate ring with a blush centre and a blush pulse; the ring itself is blush only inside .on-slate (where the scanning card uses it). A blush ring on the light page would be about 1.4:1, below the 3:1 rule. Two classes were added for it in base.css: node__ring--active and node__core.
  - Logo: no dashed inner edge from the mock. I kept the previous engineer's shell.css and docs/design.md, which describe tile + B + blush dash only.
  - Top bar: only About (and Privacy/About in the footer) get aria-current="page". "How it works" is a section of the home page, not a page, so it is never marked current; otherwise its underline would be stuck on the whole time on home.
  - Router: view transitions wrap navigate() page changes only. Back and Forward change the page plainly (the new page still plays its fade-in) because the browser restores the scroll position itself and the old-page offset cannot be known. Focus still moves to <main> on Back/Forward.
  - Router extra, not in the brief: arriving at an address with a hash (for example /#how-it-works opened in a new tab) scrolls to that element once the page is drawn. It never scrolls to the top and never moves focus on arrival, and report hashes (#patterns, #ev-...) are untouched because no such element exists while the report is loading.
  - navigate() to the same path now scrolls to the hash's element if there is one (before it always went to the top); with no hash it still goes to the top, as before.
  - styles.test.ts is a little stricter than the list in the brief: it also rejects color-mix(), lab/lch/oklch and similar functions, checks components for style="..." strings and <style> tags (the CSP rule), checks that the reduced-motion block resets every distance token declared in tokens.css, and checks 3:1 for control borders, the branch line and blush/aqua on slate. The component colour check is pattern-based: a quoted hex string, rgb()/hsl() with literal numbers, or a colour name given to fill/stroke/color/background/border.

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

### report-top

Unsure or unfinished:
  - Nothing was run, as instructed: no tests, typecheck, lint, build or screenshots. Everything below comes from reading the code.
  - Card height and the first screen at 1280x800: I estimate the slate card at about 365px and the can't-detect note at about 105 to 130px visible, which puts the top of the tab strip at roughly 750 to 775px. That is on the first screen but close. Check with a screenshot first; the levers are .summary padding, .credits spacing and .cant padding in report.css.
  - test/web/report-summary.test.tsx, first page-head test: it mocks Date.now with vi.spyOn so that "Scanned 2 hours ago" is fixed, and restores it in afterEach. If that upsets a timer anywhere, loosen the assertion to /Scanned .+ ago/.
  - Clipboard tests use Object.defineProperty(navigator, 'clipboard', ...) and delete it afterwards, as ui.test.tsx does. The failure test expects the Markdown field to be focused and fully selected (selectionStart 0, selectionEnd = length), which relies on jsdom's input.select().
  - Meter tests read style.getPropertyValue('--v') and expect '0.5', '0.66' and '1'. Row stagger tests expect --i of '0', '7', '0', '1', '12'.
  - The can't-detect tests read list items with querySelectorAll('li'), not role queries, because the list is inside a closed <details> and I could not confirm how jsdom and Testing Library treat that.
  - The SquashTrace tag holds a 14px-high squash node, which may be too small to read. If so, raise --node-size in '.ev .tag .rail-node'.
  - Row hover: the whole row, node included, lifts by --lift while the branch line stays put. Look at it in a browser; if the node shifting looks odd, move the hover transform to .ev__body and .ev__go.
  - Evidence geometry depends on graph.tsx as it is now: 24 units tall, line at x = 12, squash 40 units wide. The line is placed at half the node height from the node column's left edge. If the foundation engineer changes the viewBox, the line and the nodes will drift apart.
  - The word figures ("Under 1%", "None", "No data") are set at 0.62 of the figure size and bottom-aligned so both readings keep the same height; unverified visually.
  - For "Under 1%" the meter shows a small blush mark (at least 8px wide, --v at least 0.015) so that it does not look like "None".
  - "None" followed by "declared AI use found in commits" is what the brief asked for but reads a little stiffly; a wording pass may want to look at it.
  - Date ranges use en-GB short months. Newer ICU versions print "Sept" for September, so my tests only use Oct, Nov and Dec.

Needs from other parts:
  - Nothing blocks me. Every import resolves to a file that exists now: ui/graph, ui/count-up, ui/copy-button, ui/motion, report/page-head.
  - Other tabs engineer (patterns-tab.tsx): your <ol class="evidence"> around tier C rows works as it is, because .evidence in report.css brings its own white surface, border and branch line. Tier C rows are drawn with the dashed 'empty' node. EvidenceRow takes an optional index prop if you want those rows to stagger.
  - Other tabs engineer (test/web/report-tabs.test.tsx): the SquashTrace link in the summary card is now named "What is SquashTrace?" and sits in the region "Declared AI use", not in "Of commits". Your current file already tests the About-tab link instead, so I saw nothing that needs changing; this is only so you know.
  - Foundation (tabs.css), only if the check round finds the tabs start too low at 1280x800: .tabs { margin-top: var(--s-7) } could drop to var(--s-6). I did not override it from report.css.
  - Foundation (tabs.css), for information: report.css replaces the shared .is-revealed ring on evidence rows with .ev.is-revealed:not(:focus-visible), which shows a pre-drawn ring that fades out. No change is needed in tabs.css.

Done differently from the plan:
  - Can't-detect note: the first point, "So the real amount of AI use may be higher than shown." and the "How Byline works" link are always visible in one paragraph; the remaining points sit in a closed <details> ("N more things this can't detect"), not an always-open list. Reason: the real engine sends three cannot-detect notes, so with the two fixed sentences there are four extra points, and an open list would push the tabs off the first screen at 1280x800. Adding the open attribute in cannot-detect.tsx shows them all.
  - SquashTrace sentence in the card says "Squash merges can drop the AI credit from the main branch", not "dropped". Reason: per src/engine/types.ts an item can be squashTrace for a true merge or rebase whose commits carry no declaration, so "dropped" would sometimes be false. The link after it reads "What is SquashTrace?".
  - "Tools found" lists report.tools filtered to tools that appear in report.evidence. A tool known only from a config file (Copilot in the sample) is not shown as found; its file is under "Also in the repo". Reason: a config file is shown, not counted.
  - Tier C rows (Patterns tab) use the dashed 'empty' node instead of 'main', since dashed means "not known" in the drawing language. Tier A/B rows follow the brief (squash or main).
  - The key above the list shows only the node kinds that are in the list (no SquashTrace key when nothing was found that way), and the lead and key are left out when there is no evidence.
  - The Evidence section's <h2> "Evidence (N)" is kept but visually hidden, since the tab already shows the name and count; tests and the wording test still find it.
  - Badge panel: titled "Add a badge to your README", and the "Link to this report" field also has a "Copy link" button, for symmetry with "Copy Markdown". The panel is always in the page with the hidden attribute until opened, so aria-controls always points at a real element.
  - The tier in words sits in the row's small source line ("... Counted in both numbers. Tier A: the tool's own signature."), as the brief says, not under the date as in the mock.
  - Tool chips in the card are the regular size, not .tool--large, to keep the card near 380px. The credits are a grid of up to three columns under the readings, not the mock's right-aligned credits axis, following the compact paper-trail layout.
  - Small additions to stable exports, all optional: GitHubLink accepts class, EvidenceRow accepts index (rows added by "Show all" restart the stagger at 0), and share.tsx exports reportUrl.
  - The subject line of a row is a <p> with a bold reference, not the mock's <h3>, so rows keep a sensible heading order inside the Patterns tab as well.

### report-tabs

Unsure or unfinished:
  - Nothing was run, as instructed: no typecheck, lint, tests or browser. Everything below is from reading only.
  - Chart drawing (chart.tsx + report-tabs.css): the SVG now uses preserveAspectRatio="none" with vector-effect: non-scaling-stroke, and the bars animate on <g class="chart-bar"> with transform-box: fill-box and transform-origin: 50% 100%. Check in a real browser that bars grow from the baseline, outlines stay 1.5px, and no stroke is clipped at the edges of .chart__scroll (3px padding, overflow-y hidden).
  - Chart axis labels are HTML positioned with em arithmetic (.chart__y padding-top: calc(var(--chart-head) - 0.65em)). Check that the top number lines up with the tallest bar and 0 with the baseline, at 1280px and 390px.
  - Long charts (40 bars or more) get a 7px-per-bar minimum width and scroll sideways inside .chart__scroll, which then becomes a focusable role="group". Check at 390px with a real 60-day repo that only the chart scrolls, not the page.
  - The "no pull request data" label is an aria-hidden HTML span over the dashed area, with max-width set from --chart-nodata. If the dashed area is very narrow the label is cut with an ellipsis; the legend line still explains it.
  - Type check risk: style={stagger(...)} and style={{ '--chart-n': count }} on SVG <g> and on <div> rely on Preact's CSSProperties index signature accepting Record<string, number>. I read the types and believe it passes, but did not compile.
  - Tests that depend on other engineers' markup: the Evidence rows are now counted by id ([id^="ev-e"] inside the evidence panel) instead of list items; the "highlight goes away" test compares the row's class string before and after instead of expecting the class "evidence"; warnings expect an <svg aria-hidden="true"> from Icon.
  - Axe in the real browser: the By tool table wrapper is role="group" with tabIndex 0 and aria-labelledby="tools-title" (the same heading that names the surrounding section). I expect no violation, but it has not been run.
  - Spacing between the tier C intro sentence and the evidence list, and how .is-revealed looks on a .pattern row inside the white panel, have not been seen in a browser.

Needs from other parts:
  - report.css (report top + evidence engineer): the tier C list in the Patterns tab is <ol class="evidence panel"> holding EvidenceRow, the same classes as the Evidence tab's list. The .evidence styles must not depend on an ancestor that only exists in the Evidence tab. My stylesheet gives that list a 16px top margin through a low-specificity rule (:is(.patterns, .questions, .aboutscan) > * + *); a margin set on .evidence in report.css will override it only if report.css is more specific, since report-tabs.css loads later.
  - evidence-tab.tsx (same engineer): the element with id "squashtrace-help" must stay in the Evidence tab. The two "found only through SquashTrace" links now live in About this scan and reveal it, and a test clicks one.
  - report-header.tsx / page-head (report top engineer): test/web/report-tabs.test.tsx still looks for the rename note with getByText(/You asked for/) containing "Example-Org/widget-old", outside any tab panel. If that wording changed, that one assertion needs the new words.
  - test/web/helpers.ts (owner unknown): reportReady() must still find a level-2 heading named "Declared AI use". summary-card.tsx currently has it as a visually hidden h2, so this holds today.
  - ui/motion.ts (foundation): chart.tsx calls stagger(step, 12) and relies on it returning { '--i': n } as a whole number. That is what the file does now; no change needed.

Done differently from the plan:
  - The three panel titles (h2 "Patterns (not counted)", "Questions to ask", "About this scan") are visually hidden. They keep their text, ids and section labelling, so screen readers and tests are unchanged. Reason: both mocks show no heading under the tab strip, and the Evidence tab engineer did the same with its h2.
  - "By tool" is now an h3 inside a section nested in the About this scan section (it was a sibling section with an h2). Reason: with the h2 hidden, a visible h2 for By tool would look larger than "What was checked". The region named "By tool" and the id tools-title are unchanged.
  - Added one heading that the brief did not name: h3 "Scan details" above the scan notes list, so the list has a label between "What was checked" and "By tool".
  - Warnings are in their own list (aria-label "Missing or partial data") right after the plain scan details, instead of being items of the same list. Every sentence is kept and the order is the same.
  - Chart: axis numbers, the date labels and the "no pull request data" label moved out of the SVG into aria-hidden HTML text, and the SVG stretches to its box. Reason: at 390px the old SVG text shrank to about 5px. The svg keeps role="img", its title and desc, the legend, the table and the classes chart-total, chart-declared and chart-nodata.
  - Chart additions not in the brief: a visible unit line ("Commits per week"), an unseen full-height rect per bar (class chart-hit) so the tooltip also shows above short bars, and sideways scrolling for charts with 40 or more bars.
  - Bar stagger: a chart with more than 13 bars spreads all its bars over the same 12 steps left to right (exported barStep, tested), instead of every bar after the 12th starting together. The last bar still starts at most 720ms after the first, plus a 120ms lead-in.
  - Legend swatch classes renamed from swatch / swatch-declared to chart-swatch / chart-swatch--declared, and the old pattern-list, question-list, scan-notes and warning-note classes were replaced, to stay inside my prefixes.
  - The question mark beside each question is a dashed slate ring, not the blush disc from the instrument mock. Reason: docs/design.md reserves blush for "a credit was found" and dashed outlines for "not known".
  - The framing lines are worded as the brief gave them, with the key phrase in bold ("Patterns are context, not proof." / "prompts for a conversation, not verdicts.").
  - EvidenceRow is called with { e } only (no index), to stay on the signature the brief promised, so tier C rows enter together instead of staggered.

### states

Unsure or unfinished:
  - Nothing was run (as instructed): no tests, typecheck, lint, build or screenshots. Everything below is from reading only.
  - Test "says 'Building your report' (step 4) while the browser works out the report": it reads the page from inside the injected analyze() function. It relies on Preact having drawn the 'analysing' state (a microtask) before report.tsx's setTimeout(0) fires. I believe that holds, but it is the test most likely to need a tweak.
  - Test "stops its clocks when it leaves the page" expects vi.getTimerCount() to be 3 or more after render and exactly 0 after unmount. If Preact or another component leaves a fake timer pending, the 0 will be wrong even though my timers are cleared.
  - Geometry tied to ui/graph.tsx (24-unit square drawings): loading.css assumes a step's circle sits about 13% inside its drawing (--node-inset, used for where the connecting line starts and stops), and states.css ends the dashed line at 82% of the empty node's width and thins its ring with '.state__art .node__ring { stroke-width: 1.5 }'. These need a look in real screenshots at 1280 and 390; if graph.tsx changes its radii, the lines will be a few px off.
  - Skeleton shimmer: there is no white channel token, so the band is the page colour at 0.8 alpha. It shows clearly on the mist bars but is very faint on the white panel. The band's width is var(--sweep), so with reduced motion it has no width (nothing left standing mid-row); please confirm that looks right with --reduced.
  - aria-busy="true" stays on the page root while loading (required). Some screen readers (JAWS) hold live-region announcements inside a busy region, so the step announcements may only be heard when loading ends. The brief fixed the root attributes, so I left it; worth a decision.
  - role="alert" is on the whole error card (required), which now includes the example chips and the public-repos line, so a screen reader reads all of that when an error appears.
  - Layout not seen in a browser: the three reassurance notes are three columns down to 761px wide (about 200px each at the narrowest), and '.state__title' is a flex row (sign + text). Check both at tablet widths and that long repo names in 'Open owner/name on GitHub' wrap at 390px.
  - The loading card and the error card both carry the shared 'rise' entrance class, and the skeleton 'fade-in'; the step number re-plays the shared 'panel-in' keyframe each time the step changes (the <b> is keyed by step). No keyframes of my own were added.

Needs from other parts:
  - src/web/report/report-view.tsx (report top engineer): in the ready state report.tsx now renders ONLY <ReportView/>, so ReportView must render <PageHead> itself (the "New search" back link with class "back-link" before exactly one <h1> whose text is "owner/name"). When I last looked it still imported ReportHeader. My ready-state test ("marks the page as ready...") asserts the back link and the single h1 and will fail until that is in.
  - scripts/screenshots.ts line 158: the tap-target check still lists the old class "a.button". The new button-like links are "a.btn" and "a.chip"; whoever owns that script may want to swap the selector so the error and not-found actions are measured.
  - Nothing is needed in base.css any more: I had a temporary workaround for the active node's colours, saw the foundation engineer add .node__core and .on-slate .node__ring--active, and removed mine.

Done differently from the plan:
  - Primary action on errors: docs/design.md says a primary "Try another repo" with "Try again" when it can help. I followed the brief: when retrying can help, "Try again" is the slate button and "Try another repo" is the quiet outlined one beside it; otherwise "Try another repo" is the slate button.
  - Error drawing placement: the credit-line mock puts the drawing in a mist panel on the right. The right side now holds "Or try one of these" (the paper-trail idea the plan grafts in), so the drawing sits above the title: a solid line with two commits running out in dashes to the large dashed empty node.
  - Icon by the title: drawn as a small round sign with three tones. Clock on mist for the two rate-limit codes; "i" on mist when the repo itself is the thing to change (invalid input, not found or private, empty); warning sign in accent on blush tint for everything else. The brief only said 'info or alert' for the others; this split is my choice.
  - Reassurance: placed under a rule inside the slate card as three short notes with small icons (lock, info, clock), echoing the summary card's layout, rather than beside the stepper. The third note is the '10 to 30 seconds' fact with 'N seconds so far.' under it; that line's space is reserved from the start so the card does not jump at 10 seconds.
  - Done steps show only "Done" (the brief), not "Done. The latest 500 commits." as in the mock, because the browser cannot know a step really finished. The steps are paced by a clock (2.5s, 6s) and never show step 4 before the data has arrived; the file's header comment says so.
  - Step connector: the line to steps not reached yet is dashed aqua (the drawing language: dashed means not done yet) with a solid blush line that grows over it when a step is done. The mock used a faint solid line.
  - Skeleton: rows sit on ONE white panel with hairlines (docs/design.md) instead of the mock's separate cards, and the branch line and node stubs are dashed in the muted colour rather than solid slate, because nothing is known yet and a placeholder should be quieter. Bar widths and the 140ms delays are set with :nth-child in CSS, so the skeleton needs no inline custom properties at all.
  - Sizes: step node drawings are 38px so their circles come out at about 28px as in the mock. The error title is 26 to 32px (between the H2 and H1 sizes, since the repo name h1 is above it); on the not-found page the same title is the page's h1 and uses the H1 size.
  - "Or try one of these" is a paragraph, not a heading, so the not-found page keeps a clean heading order (one h1, nothing skipped).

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
