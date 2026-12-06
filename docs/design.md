# Provably design: "Mist & blush"

This is the design system for the Provably website. Read it before changing anything visual.
`CLAUDE.md` still rules on wording, accessibility and the free-plan limits; this file adds the look and the motion.

## The idea in one paragraph

A byline is the line that says who made a thing, and the design keeps that idea. Git has its own: the `Co-authored-by:` line at the bottom of a
commit. So the site is built around **one drawn line, the repo's main branch, with the credits Provably finds hung on
it**. Everything around that line stays quiet: one confident headline voice (Space Grotesk), a deep-slate summary set
like a credits block, and evidence set like tidy citations. The site should feel calm, friendly and trustworthy.

The drawing language (use it the same way everywhere, never add a second motif):

| Drawn as | Means |
|---|---|
| Solid slate line | The main branch. What is on the public record. |
| Solid slate dot on the line | A commit on the main branch with a declared AI credit. |
| Hollow ring on the line + dashed side branch to a **blush** dot | A SquashTrace find: the squash commit on main has no credit; the credit was recovered from the pull request. |
| Dashed slate line or outline | Not on the record, or not known: the unmeasured part of a meter, scan steps not done yet, a repo Provably cannot see. |
| Blush | "A credit was found" (credit dots, meter fill, step numbers, key chips). Never a background wash. |

## Colours (the owner's palette, exact, in `src/web/styles/tokens.css` only)

| Token | Value | Use |
|---|---|---|
| `--c-page` | `#F2F7F7` | Page background |
| `--c-topbar` | `#DCE8E8` | Top bar |
| `--c-surface` | `#FFFFFF` | Cards and surfaces |
| `--c-text` | `#2F3A3A` | Main text |
| `--c-text-2` | `#4F5C5C` | Secondary text |
| `--c-text-muted` | `#5D6B6B` | Muted text, input and outlined-button borders |
| `--c-slate` | `#3E4A4A` | Primary buttons, summary card, logo, every meaningful line |
| `--c-on-slate` | `#F2F7F7` | Text on slate |
| `--c-blush` | `#F7CBCA` | Highlight button, step numbers, key chips, credit dots |
| `--c-blush-tint` | `#FBE3E3` | Tool labels |
| `--c-accent` | `#A8434C` | Link hover, error accents |
| `--c-mist` | `#D5E5E5` | Chips, info boxes, the verdict pill for "Likely human-built", "down" reason marks |
| `--c-aqua` | `#C2DADC` | Decorative borders |
| `--c-card-border` | `#D8E6E6` | Card edges |
| `--c-warm-grey` | `#D8CCCB` | Subtle details only (quote rule) |

No other colour may appear in any stylesheet or component (a test enforces this). Shadows are slate at low alpha.
Decorative shapes may use palette colours at reduced opacity. **Text is always a solid palette colour.**

### Allowed text/background pairs (WCAG AA, measured)

- `--c-text`, `--c-slate`: on every light surface.
- `--c-text-2`: page, top bar, white, blush, blush tint, mist, aqua. Not on warm grey.
- `--c-text-muted`: **only** on page, white and blush tint. Not on the top bar, mist, blush or aqua.
- `--c-accent`: page, top bar, white, blush tint, mist. Not on blush or aqua.
- On slate: `--c-on-slate`, white, mist, blush, aqua, blush tint. Never dark text.
- Things people must see to use the page (input borders, focus rings, icons, the branch line, chart bars) need 3:1
  against what they touch. Aqua and card-border colours are decoration only.

### Focus

`:focus-visible` everywhere: a 2px slate outline, offset 2px or more so it never sits on the control's own border,
with a 6px blush halo outside it. On slate surfaces the outline is blush. Tabs and inputs need enough padding that the
ring never touches the text.

## Type

Space Grotesk for headings and figures, Inter for everything else. Both are served from our own site
(`@fontsource-variable/*`, bundled by Vite): no request ever goes to Google, which keeps the privacy page true and the
Content-Security-Policy at `'self'`. Sentence case everywhere. No all-caps labels. No monospace for labels.

| Role | Face | Size | Line | Tracking |
|---|---|---|---|---|
| Display (home headline) | Space Grotesk 600 | clamp 40 to 70px | 1.02 | -0.045em |
| Figure ("31%") | Space Grotesk 600, tabular figures | clamp 56 to 88px | 1 | -0.015em |
| "at least" (travels with the figure) | Space Grotesk 500 | about 0.29 of the figure | 1 | -0.01em |
| H1 (repo name, page titles) | Space Grotesk 600 (owner part 400) | clamp 30 to 44px | 1.08 | -0.035em |
| H2 | Space Grotesk 600 | 26px | 1.2 | -0.025em |
| H3, tab labels | Space Grotesk 600 / 500 | 19px / 17px | 1.3 | -0.015em |
| Lead | Inter 400 | 19px | 1.55 | 0 |
| Body | Inter 400 | 16px | 1.6 | 0 |
| Small (meta, hints, keys) | Inter 400/500 | 14.5px | 1.5 | 0 |
| Caption (tier, chips) | Inter 400/600 | 13px | 1.3 | 0 |

Lines of text stay under about 68 characters. Dates and counts use tabular figures.

## Space, radius, shadow

- 4px grid: 4, 8, 12, 16, 24, 32, 48, 64, 96. Page gutter `clamp(16px, 4vw, 40px)`, content width 1080px.
- Radius grows with the size of the thing: 6 (skeleton bars) · 9 (tool labels) · 14 (buttons, inputs) ·
  20 (panels, step cards) · 30 (summary card, error card) · pill (chips, dots).
- Cards at rest are flat with a 1px `--c-card-border` edge. Shadows appear on hover, plus one resting shadow under the
  big home search box.

## Pages

### Every page
Top bar (`--c-topbar`): the logo, a "Check another repo" search box on report pages (its own full-width row on
phones), and the links How it works, About, GitHub. Footer: the line "Provably only counts AI use that is declared."
and the links Privacy and About.

Logo: a 32px slate tile with a monoline "P" in `--c-on-slate` and a short blush dash level with the P's bowl (the dash before
a name in a credit, and a commit on a line). Level at rest; it tilts like a stamp on hover. Wordmark "provably",
lower case, Space Grotesk 600.

### Home
- Headline: "How much of a repo is declared AI work?" then one lead sentence.
- One large search box with a "Check repo" button, the hint line, and the example repos as mist chips.
- Hero drawing (right of the text on desktop, a compact version on phones): the labelled branch line. `main`, a
  commit with a credit on the main branch, a squash merge with no credit, and the side branch whose blush dot is
  tagged "Found by SquashTrace". It draws itself once on load. Soft blush and mist discs drift slowly behind it and
  never sit under text.
- How it works: 1, 2, 3 are three blush commits on one line, above three plain cards (Paste a repo / We read the
  patterns / Get a verdict, with proof). No fake buttons or links inside the cards.
- One line under the steps: "Accurate on X% of test repos" (when the tuned accuracy is 80% or more) and a link to About.

### Report
1. "← New search" back link, the repo name (owner part light, name bold), "Scanned X ago", "View on GitHub",
   and the buttons "Get badge" (outlined) and "Share report" (blush).
2. **The verdict card, the hero.** A white card: on the left a ring of 40 ticks that fill to the chance (slate,
   accent for "Likely AI-built"; the rest mist), with the chance counting up in its middle; on the right "Provably's
   verdict", the verdict on a pill (blush = Likely AI-built, blush tint = Partly, mist = Likely human-built), the
   claim "78% chance that 30% or more of this repo was built with AI", then "Why we think so": 3 to 5 reasons, each
   with an up mark (blush disc) or down mark (mist disc), and the small "Accurate on X% of test repos" link when the
   tuned accuracy is 80% or more. Stacks on phones. The ticks pop in one after another (transform and opacity only).
3. **"Proof we found"**: a heading and one line, then **one** deep-slate summary card. Two readings side by side on
   desktop, stacked on phones, merged pull requests first: the big figure, the sentence "declared AI use in merged
   pull requests", then "62 of the latest 200 · 4 Nov – 3 Dec 2026", then a meter (blush up to the figure, the rest
   dashed). Under a rule: Tools found (chips), Found by SquashTrace (how many), Also in the repo (config files).
4. Tabs: Evidence (with its count) | Patterns | Questions to ask | About this scan. On phones the strip scrolls
   sideways and shows that it does (a label cut mid-word or an edge fade).
5. Evidence: rows on **one** white surface with hairlines, not separate cards. The branch line runs down the left;
   each row hangs on it by its node (see the drawing language). A short key above the list explains the two nodes.
   A row shows: tool label (blush tint), what was found, a SquashTrace tag when it applies, the commit or pull
   request, the proof text as a quote, where it was found and whether it counts, the tier in words, the date, and
   "View on GitHub". Eight rows first, then "Show all N items". Blush stays rare inside the list.
6. Patterns and Questions each open with one framing line (patterns drive the verdict; questions are prompts for a
   conversation).

### Scanning
The same page frame with a slate card: "step 2 of 4" in the big-figure voice beside a vertical stepper (commits on a
line: done steps are blush with a tick, the current one pulses, later ones are dashed). The four steps are
"Reading commits…", "Checking pull requests…", "Looking for hidden AI credits (SquashTrace)…", "Building your report".
Reassurance: Provably only reads what GitHub already shows to everyone, and the tab can be left open. Under the card,
skeleton tabs and rows with one soft band of light sweeping across.

### Errors and not found
A friendly card in the page frame: the branch line running out into a dashed, empty commit; a plain title; one
sentence on what to do; a primary "Try another repo" button; "Try again" when that can help; the example repos; and
the line that Provably reads public repos only and never asks anyone to log in.

### About and Privacy
A readable article column (about 68 characters), the same type scale, section links on the side on desktop.

## Motion

**Only `transform` and `opacity` may be animated or transitioned** (a test enforces this). Colours switch at once.
Shadows and glows are drawn once on a pseudo-element and faded with opacity. Underlines grow with `scaleX`.
No animation library: CSS animations and the Web Animations API only.

Tokens: `--ease-out: cubic-bezier(.22,.8,.26,1)` (entrances, hovers), `--ease-pop: cubic-bezier(.3,1.5,.5,1)`
(chips, dots), `--ease-inout: cubic-bezier(.45,0,.25,1)` (drift, shimmer). Press 90ms, hover 180ms, entrance 560ms.
Distances are tokens too (`--rise`, `--slide`, `--lift`, `--press`), so reduced motion can set them to zero.

| Where | What happens |
|---|---|
| Page change | The old page fades out (140ms); the new one fades in and rises 10px (320ms). |
| Home load | Headline, lead, search, hint, examples and steps rise 18px and fade in, 90ms apart. The branch drawing draws itself once, then the discs drift for ever, very slowly. |
| Search focus | The slate ring appears at once; a blush halo and glow fade in over 280ms. |
| Hover and press | Buttons and chips lift 2px while their shadow fades in; on press they drop 1px and shrink to 0.98. Cards lift 3px. Top-bar links grow an underline. |
| Report load | The slate card rises; the figures count up from 0 (about 1s); the meters slide in; tool chips pop in one by one; evidence rows slide in from the line, 55ms apart (capped at 12 steps). |
| Tabs | One underline moves and stretches between tabs (360ms). The new panel fades in and rises 8px. |
| Charts | Bars grow from the baseline, 60ms apart. |
| Copy | The label slides out and "Copied!" slides in, holds 1.8s, then returns. A polite live region announces it. |
| Scanning | The current step's blush ring pulses; finished steps pop a tick; skeleton rows shimmer. |

**Reduced motion** (`prefers-reduced-motion: reduce`): nothing moves. Distances become zero so entrances are plain
fades, loops (drift, pulse, shimmer) stop, the count-up shows the final number at once, and a catch-all limits every
transition to opacity.

## How the UI code is organised

```
src/web/styles/      tokens.css (the only place with colour values), fonts.css, base.css, motion.css, shell.css,
                     tabs.css, then one file per area: home.css, report.css, report-tabs.css, loading.css,
                     states.css, article.css. index.css imports them in that order.
src/web/ui/          shared pieces: logo, icons, repo-search (the search box, both sizes), copy-button, count-up,
                     tabs, graph (the branch-line nodes), motion helpers
src/web/pages/       home, report (the loading/error/ready state machine), about, privacy, not-found
src/web/report/      the report: header, verdict card, proof (summary) card, the four tab panels, share/badge,
                     loading screen, error state, chart, wording helpers
```

Rules that keep it working:
- The Content-Security-Policy is `style-src 'self'`: no `<style>` tags and no `style="..."` strings. Dynamic values
  (a stagger index, a meter value, the tab underline position) are CSS custom properties set through the DOM
  (Preact's `style={{ '--i': 3 }}` or `el.style.setProperty`), which the policy allows.
- Motion helpers must do nothing harmful where there is no real browser (tests run in jsdom: no `matchMedia`, no
  `Element.animate`, no `ResizeObserver`, no layout). There, components render their final state at once.
- Unit tests never use the network.

## Checking your work

- `npm run screenshots` builds the site and photographs every page and state at 1280px and 390px into
  `.screenshots/`, and reports console errors, requests to other sites, sideways scrolling and accessibility or
  contrast problems. Add `-- --tiles` for screen-sized pieces, `-- --reduced` for reduced motion, `-- --frames` for
  film strips of the animated scenes, `-- --real <folder>` to render saved real scans, `-- --strict` to fail on problems.
- The kept pictures live in `docs/screenshots/`.
- `npm run typecheck`, `npm test`, `npm run lint` and `npm run build` must pass before every commit.
- The JavaScript bundle must stay within 15 KB (gzipped) of what it was before the redesign (29.2 KB).
