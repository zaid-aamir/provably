# CLAUDE.md — Merovi

## What this is
Merovi is a website: paste a public GitHub repo link, get its AI likelihood (how likely it was built with
substantial AI help; an estimate from patterns plus proof), with its top reasons, and every piece of proof linked to GitHub
(commit, PR, file). Read `docs/idea.md` (the product one-pager) and `docs/plan.md` (the build plan) before big changes.

**Two results, kept apart:**
- The **estimate** (the headline): "AI likelihood: X%" + top reasons, from patterns and proof (see "The AI estimate").
- The **declared-AI numbers** (the proof): count only tier A/B evidence (see Detection below). Patterns, config
  files and tier C feed the estimate but never change these numbers.

## The owner
The owner (Zaid) is new to web development. When you report back:
- Explain in plain language, short sentences, no unexplained jargon.
- Say what changed, how to see it, and what (if anything) he must do next, with exact clicks/commands.
- Never ask him to paste secrets (tokens, keys) into chat. Give him the command to run himself.

## Stack (Cloudflare free plan — keep it that way)
- **Cloudflare Pages** project `merovi`, live at https://merovi.pages.dev, deployed with `wrangler pages deploy`
  (`npm run deploy`). Static pages from `dist/` + **Pages Functions** for `/api/*` and `/badge/*` only
  (`functions/` → `src/worker/pages.ts` → `handleRequest`; `src/web/public/_routes.json` limits them).
  `wrangler.jsonc` is a Pages config (`pages_build_output_dir`): no `main`, `assets` or `ratelimits` keys.
  Pages has no Rate Limiting binding, so the in-memory fallback in `src/worker/ratelimit.ts` is what runs.
  The old Worker (`byline.*.workers.dev`) is retired; don't add Worker-only config back.
- **TypeScript** everywhere. Frontend: **Vite + Preact**. Tests: **Vitest**. Package manager: **npm**.
- Fonts (Inter, Space Grotesk) are served from our own site via `@fontsource-variable/*`: never load anything from
  another origin (the privacy page promises it and the CSP is `'self'`).
- **Cloudflare KV** for caching reports.
- **GitHub GraphQL API** with a read-only token stored as the Pages secret `GITHUB_TOKEN`
  (local dev: `.dev.vars`, which is gitignored). The owner creates and sets the token himself.

### Free-plan limits that shape the design (do not break these)
- 10 ms CPU per Worker request (waiting on GitHub doesn't count). So the **Worker only fetches and slims GitHub
  data; detection runs in the browser.** The detection engine is one shared TypeScript module (`src/engine/`)
  with no Node- or browser-only APIs, so it can run in both and in tests.
- 50 outgoing requests per Worker request. A full scan must use **at most 40 GitHub calls**; cap history
  (latest 500 default-branch commits, latest 200 merged PRs) and paginate within that budget.
- KV free tier: 100k reads/day, 1,000 writes/day, 1 GB storage, no eviction. One key per repo,
  `scan:v<N>:<owner/repo lowercase>`, with the scanned HEAD sha in KV metadata: if it differs from the live HEAD,
  rescan and overwrite. Every put sets a TTL (3 days); bodies over 5 MB are served but not cached.
  Write only on cache miss (`src/worker/env.ts`).
- 100k Worker requests/day total. Static pages are free and unlimited.

## Layout (target)
```
src/engine/      detection rules, scoring, patterns (shared, pure functions)
functions/       Pages Functions entry points for /api/* and /badge/* (one line each)
src/worker/      server code: /api/scan, /badge, caching, GitHub client (runs as Pages Functions)
src/web/         Preact pages: home, report (/owner/repo), about, privacy
                 styles/ (tokens.css is the only file with colour values), ui/ (shared pieces), report/
test/fixtures/   saved GitHub responses + detector cases (no network in unit tests)
scripts/         validation runs (pre-2021 repos, known-AI repos)
reference/       research prototype (Python) and the SquashTrace report — read-only
docs/            idea, plan, owner setup guide, design.md (the look: read before any visual change), screenshots/
```

## Detection (port of `reference/detectors.py`; its tests in `reference/test_detectors.py` must all pass)
- **Tier A** — a known AI tool's own signature: AI co-author trailers and commit authors
  (e.g. `noreply@anthropic.com`, `+Copilot@users.noreply.github.com`, `cursoragent@cursor.com`,
  `devin-ai-integration`, `Codex <noreply@openai.com>`), "Generated with [Claude Code]" footers, session links
  (claude.ai/code, chatgpt.com/codex/tasks, app.devin.ai/sessions, …), AI bot PR authors (`claude[bot]`, …),
  AI config files in the repo root (CLAUDE.md, AGENTS.md, .cursor/, .cursorrules, .github/copilot-instructions.md).
- **Tier B** — explicit human declaration: ticked AI boxes ("- [x] AI assistance was used"), "Made with AI",
  "Authored by an AI agent on behalf of…", "**Agent:** Claude Code".
  Weaker tier B, kind `disclosure`: AI helped, how much not said (a ticked "If AI tools were used…" box,
  "Assisted-by: Codex", "AI-assisted: yes"). Counts as declared AI use and is linked, but does NOT count toward
  the 30%-declared rule unless the text says the AI wrote the code ("used to write the patch", "generated by").
- **Tier C** — unverifiable org agents (Databricks "Isaac", vllm-agent, …): shown in Patterns; they raise the
  estimate but never the declared-AI %.
- **SquashTrace**: also scan each merged PR's own commits and description — squash merges drop AI trailers
  from the main branch (25% of AI-evidenced PRs in our research were only visible this way).
  Rebase and true merges keep the PR's commits on the branch: never label those as hidden. The exact rules
  (merge style, crediting, `counts`, `squashTrace`) live in `src/engine/types.ts` and `src/engine/merge-style.ts`.
- **Badge**: `/badge/:owner/:repo` serves shields.io endpoint JSON with the likelihood, `merovi · AI likelihood 72%`.
  The Worker computes it itself from a scan it cached (never a result from a client), only when that
  scan is small enough to analyse within the CPU limit (else "view report"), and caches the badge 24 h in KV
  (`badge:v3:<owner/repo>`). No cached scan yet: background scan + short-lived "scanning…" badge.

### Traps (each must have a test)
- Humans named Claude/Devin/Jules, and humans with @anthropic.com / @cursor.com / @openai.com emails → match
  bot/no-reply identities only, never bare first names or whole company domains.
  Porting note: `reference/detectors.py` breaks this for Windsurf (`@windsurf.com|@codeium.com`) and Kiro
  (`@kiro.dev`). Do not port those whole-domain patterns (keep `kiro-agent`); add them back only as confirmed
  bot/no-reply identities, with "human at windsurf.com/codeium.com/kiro.dev → no hit" tests.
- A human GitHub user named `claude` or `copilot`: bot PR authors match only when `__typename` is `Bot`.
- AI *review* bots (Cursor Bugbot, CodeRabbit, Greptile, Ellipsis, cubic) write summaries into PR descriptions:
  review, not authorship. Strip their blocks.
- Unticked template text ("- [ ] I did not use AI", "any code generated with AI assistance") and HTML comments.
- Markdown italics break `\b` (`_Authored by an AI agent_`) — use lookarounds.

## Scan settings (deeper scans and the code check)
- "Scan settings" (home and report page; `src/web/ui/scan-settings.tsx`, remembered in localStorage, carried as
  `?depth=deep&code=1`): Standard (500 commits / 200 PRs), Deep (2,000 / 600), Max (5,000 / 1,000).
- Paged scanning: part 0 is `/api/scan`; each further part is `/api/scan/more` (500 older commits via computed
  history cursors, up to 200 older PRs chained by cursor), one Pages Function request each, at most 27 calls.
  The browser asks for parts in order (`src/web/report/deeper.ts`) and merges them (`src/engine/depth.ts`).
- Code check (off by default): `/api/code` returns 12 sampled diffs as plain text (never parsed in the Worker);
  the browser keeps only style measurements (`src/engine/code-style.ts`), recent code vs the repo's own older code.
- Parts and code are cached in KV per HEAD sha; a miss costs units of a per-visitor deep limit (12 per 10 min:
  part 1, code 2). Under 1,500 GraphQL points left on the token: `token_low`, the report keeps the standard scan
  and says so in one line.

- Learning from real scans (round 2): after a NEW scan (cache miss) the browser posts an anonymous summary
  (`src/engine/record.ts`: counts, signals, likelihood; no messages, names, emails or visitor data) to `/api/record`;
  "Is this right?" posts `/api/feedback`. Stored in D1 (binding `RECORDS`, optional: without it nothing is stored),
  one row per repo + HEAD, only for scans this server made fresh; stops near 400 MB. Export:
  `npx tsx scripts/records-export.ts` (the owner runs it; needs `wrangler login`).

## Wording rules for the UI (product-critical)
- ONE number is the headline: "AI likelihood: X%" (calibrated chance of substantial AI help; internally 30%+,
  never shown). Then the top reasons (up and down), then "Proof we found" with GitHub links. No verdict labels
  (Likely/Partly AI-built, …), no AI-share % or range, no "X% of the code is AI". Thin data (under 30 commits) is
  one short reason line, not a verdict. Proof (declared AI) is
  shown below with GitHub links. No disclaimer boxes or repeated caveats.

## The AI estimate (`src/engine/estimate.ts`)
- The AI likelihood = calibrated chance that 30% or more of the repo was built with AI. Its 50% point is set on
  training repos to catch ≥ 75% of AI-heavy repos (round 2; `calibration` in the model JSON). Full declarations
  (not disclosures) ≥ 30% of commits or merged PRs → 99%. Disclosure-only proof pushes half as much as full
  declarations. Guard rails: kubernetes, node, angular, rust under 70%; vscode, bun 70% or more
  (`scripts/estimate/guard-rails.ts`). The estimate always scores the latest 500 commits / 200 PRs, so every
  depth gives the same number (deeper history only feeds proof lists and the "vs own past" baseline).
- Pattern model: logistic regression, weights in `src/engine/estimate-model.json`, runs in the browser,
  deterministic, no AI service. Signatures/declarations are stripped from messages before measuring patterns.
  Timing signals are per author (a big team is not one fast agent).
- Text model (`src/engine/text-model.ts`, weights `text-model.json`, int8, ~170 KB): hashed word + character
  n-grams and named style features → logistic regression, one head for commit messages, one for PR texts. Proof is
  MASKED first (trailers, footers, links, "Initial plan", tool/bot names, agent branches); uncommon words become
  their shape (topics don't carry across repos). The browser loads it lazily (`src/web/report/text-model.ts`):
  never import the JSON statically from `src/web` (it would land in the main bundle). The engine
  itself (analyze, estimate, detectors) loads the same way (`loadEngine`); pages take labels, thresholds and
  MODEL from `src/engine/model.ts`, never values from `estimate.ts` (that pulls the whole engine into the main bundle).
  Trained positive-unlabelled (PU=0.3: unsigned items in AI-heavy/mixed training repos count 30% AI).
- Repo model (round 2, `scripts/estimate/repo-level.ts`): logistic regression on the text model's mean scores, the
  spread of item scores (`src/engine/score-dist.ts`) and pattern signals, then a two-slope calibration.
- Headline metric (`docs/estimate-validation.md`, "Round 2" section): on held-out test repos, patterns alone,
  owner-split, at a likelihood of 50%: AI-heavy caught (target ≥ 75%), always reported with modern-low and mixed
  falsely flagged. Every summary starts "AI-heavy caught: X% (target ≥75%) · modern human falsely flagged: Y%".
- Training groups: old human (pre-2021), **modern low-AI** (recent repos found without searching for AI, < 5%
  declared), mixed, AI-heavy. The 50 big repos in `../research/state-of-ai-2026-12` are test only, never trained on.
  train.ts switches off signals that track team size or project era (signal check in the validation doc).
- Big modern projects must not come out near-certain without proof (the launch blocker of Dec 2026):
  config files add little (+0.25), agent branches count by their share of PRs, and while `lowProofCap` is on,
  under 5% declared and under 10% agent-branch PRs caps the likelihood at 69%.
- Re-tune: `npx tsx scripts/estimate/collect.ts [--more]` (needs the token in .dev.vars; resumable, caches in
  .cache/), `npx tsx scripts/estimate/aidev.ts` (AIDev sample, CC BY 4.0, resumable),
  `npx tsx scripts/estimate/adoption.ts` (config-file dates), `npx tsx scripts/estimate/code-sample.ts` (code-check
  measurements, ~2 h, resumable), `npx tsx scripts/estimate/prepare.ts` (one scan at a time → small per-repo files; never load all scans at once,
  the owner's laptop ran out of memory), then `PU=0.3 DUMP=1 WRITE_TEXT=1 ITEMSCORES_DIR=.cache/estimate/itemscores-pu
  npx tsx scripts/estimate/train.ts` (~25 min; caches each text model in .cache/estimate/models/; writes
  text-model.json and per-repo item scores), then `ITEMSCORES_DIR=.cache/estimate/itemscores-pu WRITE=1 TEST=1 npx tsx
  scripts/estimate/repo-level.ts` (writes estimate-model.json and the round 2 doc section; TEST=1 scores test repos
  once), then `npx tsx scripts/estimate/guard-rails.ts` and `npx tsx scripts/estimate/depth-check.ts` (5 repos at
  each depth, live; `REANALYZE=1` re-uses saved scans). A plain `train.ts` run is the round-1 report; it writes its
  models to .cache/ unless `ROUND1_WRITE=1`. Run long scripts with `NODE_OPTIONS=--max-old-space-size=3072`. Choose text-model
  settings with `EXPERIMENT=1` (training repos' out-of-fold results only), never on test repos.

## Design ("Mist & blush": full rules in `docs/design.md`)
- Exactly the owner's 15 colours, as tokens in `src/web/styles/tokens.css`; no colour values anywhere else.
  Only the text/background pairs listed in `docs/design.md` (they pass WCAG AA); light theme only.
- Animate **only `transform` and `opacity`**, with the distance tokens, so `prefers-reduced-motion` stops all movement.
  No animation library. Keep the JS bundle under 44 kB gzipped.
- CSP is `style-src 'self'`: no `<style>` tags or `style="..."` strings; dynamic values are CSS custom properties.
- One drawing language: solid slate line = main branch; hollow ring + dashed side branch + blush dot = SquashTrace find;
  dashed = not on the record / unknown; blush = "a credit was found".
- `test/web/styles.test.ts` enforces the colour and motion rules. After visual changes run `npm run screenshots`
  and look at the pictures at 1280px and 390px.

## Commands
- `npm run dev` — local site + Pages Functions (`wrangler pages dev`)
- `npm run dev:node` — same in plain Node (for PCs where wrangler pages dev / workerd cannot run): real Worker code,
  in-memory KV, token from `.dev.vars`. Prints the URL (default http://127.0.0.1:8787).
- `npm run dev:demo` — like dev:node but demo repos are served from `test/fixtures` (no token, no network)
- `npm run screenshots` — photographs every page and state in headless Edge/Chrome at 1280px and 390px into
  `.screenshots/` and reports console errors, outside requests, sideways scroll and accessibility problems
  (`-- --tiles`, `-- --reduced`, `-- --frames`, `-- --real <folder>`, `-- --out docs/screenshots`)
- `npx tsx scripts/og-image.ts` — redraws `src/web/public/og.png`, the 1200×630 link-preview picture (after logo changes)
- `npm test` — Vitest (must pass before every commit)
- `npm run typecheck`, `npm run lint`
- `npm run build`
- `npm run deploy` — the **owner** runs this (needs `wrangler login` on his machine): checks, builds, `wrangler pages deploy --branch main`

## Working rules
- Small, focused commits with clear messages; run tests + typecheck first.
- Unit tests never hit the network: use fixtures in `test/fixtures/`. Live GitHub calls only in `scripts/`.
- Never commit secrets. `.dev.vars`, `.env*`, `node_modules/`, `dist/`, `.wrangler/` are gitignored.
- Search: home, about and privacy are indexable (title, description, canonical, Open Graph, JSON-LD in
  `src/web/index.html`; `robots.txt`, `sitemap.xml` in `src/web/public/`). Report and not-found pages get
  `<meta name="robots" content="noindex">` (`updateSearchTags` in `src/web/app.tsx`).
- Don't add ads, analytics, accounts/login, or private-repo support yet (see "Not Doing" in `docs/idea.md`).
- Anything only the owner can do (accounts, token, `wrangler login`, domain, AdSense) goes in
  `docs/OWNER-SETUP.md` as numbered, plain-language steps — don't block on it.
