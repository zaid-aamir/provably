# Redesign progress ("Mist & blush")

**Finished on 6 Dec 2026.** Every part is written, checked once at the end, committed and pushed to origin/main.
The design rules are in `docs/design.md`; the kept screenshots are in `docs/screenshots/`.

## Parts

| # | Part | State |
|---|---|---|
| 1 | Screenshot tool (`npm run screenshots`), design plan, report page split into tabs | Done |
| 2 | Colours, fonts, layout shell and shared pieces (top bar, footer, logo, search box, page changes, animation system) | Done |
| 3 | Home page | Done |
| 4 | Report page, top: page head, Get badge / Share report, summary card, "can't detect" note, evidence list | Done |
| 5 | Report page, other tabs: Patterns (with chart), Questions to ask, About this scan | Done |
| 6 | Scanning screen, error pages and "not found" | Done |
| 7 | About and Privacy pages | Done |
| 8 | Final check round | Done |

## Final check round: results

- `npm run typecheck`: clean. `npm test`: 730 tests pass. `npm run build`: works. `npm run lint`: clean.
- The first run after the build found 1 type error, 4 failing tests (all wrong test expectations, not page bugs) and
  5 lint errors. All fixed.
- Headless-browser pass at 1280px and 390px, 30 pictures: no console errors, no requests to other sites, no sideways
  scrolling, no accessibility or contrast problems reported. Also rendered one saved real scan (164 evidence items).
- JavaScript bundle: 38.1 kB gzipped (29.2 kB before the redesign; the limit was 44.2 kB).

## Not checked, or worth a look later

- Animations were checked only by their end state in screenshots, not watched in motion (count-up, tab underline,
  page changes, the scanning stepper). Open the site with `npm run dev:demo` and watch them once.
- Reduced-motion mode (`npm run screenshots -- --reduced`) and the film strips (`-- --frames`) were not run.
- Page changes use the browser's View Transitions feature where it exists; that path cannot run in unit tests.
- Only Edge (Chromium) was used. Firefox and Safari were not tried.
- "Get badge" opened, and "Share report" after a click, were not photographed.
- The owner's v1 review pass (detection traps, free-plan limits, security) is still owed; it is separate from this.
