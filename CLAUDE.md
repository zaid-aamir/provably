# CLAUDE.md — Provably

## What this is
Provably is a website: paste a public GitHub repo link, get a verdict on how much of it was built with AI
(an estimate from patterns plus proof), with its top reasons, and every piece of proof linked to GitHub
(commit, PR, file). Read `docs/idea.md` (the product one-pager) and `docs/plan.md` (the build plan) before big changes.

**Two results, kept apart:**
- The **estimate** (the headline): verdict + chance + top reasons, from patterns and proof (see "The AI estimate").
- The **declared-AI numbers** (the proof): count only tier A/B evidence (see Detection below). Patterns, config
  files and tier C feed the estimate but never change these numbers.

## The owner
The owner (Zaid) is new to web development. When you report back:
- Explain in plain language, short sentences, no unexplained jargon.
- Say what changed, how to see it, and what (if anything) he must do next, with exact clicks/commands.
- Never ask him to paste secrets (tokens, keys) into chat. Give him the command to run himself.

## Stack (Cloudflare free plan — keep it that way)
- **Cloudflare Pages** project `provably`, live at https://provably.pages.dev, deployed with `wrangler pages deploy`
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
- **Tier C** — unverifiable org agents (Databricks "Isaac", vllm-agent, …): shown in Patterns; they raise the
  estimate but never the declared-AI %.
- **SquashTrace**: also scan each merged PR's own commits and description — squash merges drop AI trailers
  from the main branch (25% of AI-evidenced PRs in our research were only visible this way).
  Rebase and true merges keep the PR's commits on the branch: never label those as hidden. The exact rules
  (merge style, crediting, `counts`, `squashTrace`) live in `src/engine/types.ts` and `src/engine/merge-style.ts`.
- **Badge**: `/badge/:owner/:repo` serves shields.io endpoint JSON with the verdict, `provably · likely AI-built`.
  The Worker computes it itself from a scan it cached (never a result from a client), only when that
  scan is small enough to analyse within the CPU limit (else "view report"), and caches the badge 24 h in KV
  (`badge:v2:<owner/repo>`). No cached scan yet: background scan + short-lived "scanning…" badge.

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

## Wording rules for the UI (product-critical)
- The estimate verdict is the headline, stated plainly, with its top reasons shown under it. Proof (declared AI) is
  shown below with GitHub links. No disclaimer boxes or repeated caveats.

## The AI estimate (`src/engine/estimate.ts`)
- "N% chance that 30% or more of this repo was built with AI" → Likely AI-built (≥ 70%), Partly AI-built (40–70%),
  Likely human-built (< 40%). Declared AI ≥ 30% of commits or merged PRs → Likely AI-built at 99%.
- Pattern model: logistic regression, weights in `src/engine/estimate-model.json`, runs in the browser,
  deterministic, no AI service. Signatures/declarations are stripped from messages before measuring patterns.
  Timing signals are per author (a big team is not one fast agent).
- Training groups: old human (pre-2021), **modern low-AI** (recent repos found without searching for AI, < 5%
  declared), mixed, AI-heavy. The 50 big repos in `../research/state-of-ai-2026-12` are test only, never trained on.
  train.ts switches off signals that track team size or project era (signal check in the validation doc).
- Big modern projects must not come out "Likely AI-built" without proof (the launch blocker of Dec 2026):
  config files add little (+0.25), agent branches count by their share of PRs, and while `lowProofCap` is on,
  under 5% declared and under 10% agent-branch PRs caps the verdict at "Partly AI-built".
- Re-tune: `npx tsx scripts/estimate/collect.ts` (needs the token in .dev.vars; resumable, caches in .cache/),
  then `npx tsx scripts/estimate/train.ts` (writes the model JSON and `docs/estimate-validation.md`, with the
  per-group results and the 50-repo before/after table).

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
- `npm test` — Vitest (must pass before every commit)
- `npm run typecheck`, `npm run lint`
- `npm run build`
- `npm run deploy` — the **owner** runs this (needs `wrangler login` on his machine): checks, builds, `wrangler pages deploy --branch main`

## Working rules
- Small, focused commits with clear messages; run tests + typecheck first.
- Unit tests never hit the network: use fixtures in `test/fixtures/`. Live GitHub calls only in `scripts/`.
- Never commit secrets. `.dev.vars`, `.env*`, `node_modules/`, `dist/`, `.wrangler/` are gitignored.
- Don't add ads, analytics, accounts/login, or private-repo support yet (see "Not Doing" in `docs/idea.md`).
- Anything only the owner can do (accounts, token, `wrangler login`, domain, AdSense) goes in
  `docs/OWNER-SETUP.md` as numbered, plain-language steps — don't block on it.
