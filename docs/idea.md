# Provably

> **Update, 2026-12-10 (round 2): the main result is one number, the AI likelihood.** Each report leads with
> "AI likelihood: X%" (the calibrated chance that the repo was built with substantial AI help), the reasons that
> moved it up and down, then "Proof we found" (`src/engine/estimate.ts`, tuning results in
> `docs/estimate-validation.md`). No verdict words and no "X% of the code is AI" figure. The declared-AI numbers
> below remain, as the proof. The badge shows the likelihood.
> Parts of this one-pager describe the earlier "declared only" version.

> Paste a public GitHub repo link and see how much of it is *declared* AI work,
> with every claim linked to its proof.

## Problem Statement
How might we let a reviewer or maintainer see, in seconds, how much of a GitHub
repo is *declared* AI work, with every claim linked to proof, instead of a
black-box "AI %"?

## Who It's For
- **Hiring reviewers / teachers / judges** checking a portfolio or submission.
- **Maintainers** who want to disclose AI use on their own repo (badge).

## Recommended Direction
A website. Paste a public GitHub repo URL and get an evidence report. The headline
is "At least X% of commits carry AI attribution". Every counted commit links to the
proof: a commit trailer, a bot author, a PR description, an AI config file, or
Git AI notes (`refs/notes/ai`). Patterns that only look AI-like (a whole repo in
one commit, 3-hour bursts, a 40-file first commit) sit in a separate, clearly
labelled "Patterns" section with a commits-over-time chart. They never count
toward the percentage.

**Edge over existing tools** (slopscore, GitZero, CHAOSS ai-detection):
1. A readable, shareable web report that shows its evidence.
2. **SquashTrace** (feature name): uses the GitHub API to recover attribution
   that squash merges erased, from PR descriptions, PR authors (Copilot agent,
   Devin, etc.) and bot co-authors.
3. Reads Git AI notes when present, giving exact line-level attribution.

For hiring reviewers, a "Questions to ask" panel turns patterns into interview
prompts rather than verdicts. In week 3, a maintainer badge
(now `provably · AI likelihood 72%`) served as a shields.io endpoint doubles as
distribution.

**Core rule:** never blend proof and suspicion into one number.

## Key Assumptions to Validate
- [x] **PR data finds attribution that git history misses.** Scan 50 popular
      repos that squash-merge. Success = the API adds findings in at least 20%
      of them. **Passed (4 Dec 2026): 27 of 51 repos (53%); 25% of AI-evidenced
      PRs are invisible on main. 68% of that hidden evidence is API-only, so a
      GitHub token/App is required. See `research/squashtrace-check/REPORT.md`.**
- [ ] **The lower-bound % is accurate.** Build a labelled set: 20 repos whose
      commits all predate mid-2021 (pre-LLM, should score 0%) and 20 repos with
      known or declared AI use. Target: zero false "declared" hits on the
      pre-LLM set.
- [ ] **People read "declared, at least X%" correctly.** Show the report to 5
      people (including 1–2 who hire). None should read it as "the rest is
      human-written".
- [ ] **Rate limits are survivable.** A 5k-commit repo scans in under 30 seconds
      with a server token and caching.

## MVP Scope
**In:**
- Public GitHub repos only.
- Detectors: commit trailers (`Co-Authored-By:`), bot authors and emails,
  "Generated with ..." footers, AI config files (CLAUDE.md, AGENTS.md, .cursor/,
  .cursorrules), Git AI notes (`refs/notes/ai`), and PR descriptions and authors
  via the GitHub GraphQL API.
- Evidence list with links; commits-over-time chart; Patterns section;
  "Questions to ask" panel.
- Cached results with a shareable URL. Cap scans at the latest ~500
  commits/PRs.
- Week 3: badge endpoint.

**Suggested stack:** Next.js (or similar) with serverless functions, the GitHub
GraphQL API with a server token, and a KV cache. Reuse slopscore's detector list
(MPL-2.0) where the license allows.

## Not Doing (and Why)
- **One blended "AI %"**: it can't be checked, it mixes proof with guesses, and
  it harms people when it's wrong.
- **Code-style classifiers**: weak accuracy, can't be explained, easy to evade.
- **Per-person verdicts** ("this candidate used AI"): high harm, low accuracy.
  The hiring panel offers questions instead.
- **Private repos / OAuth login**: adds security and trust burden before the
  value is proven.
- **GitLab/Codeberg, Chrome extension, CLI**: later, once the report format is
  proven.
- **Training an ML model**: there's no ground-truth dataset yet; the labelled
  set comes first.
- **Catching deliberate hiders**: can't be done reliably. Saying so openly is
  part of why people would trust the tool.

## Open Questions
- Count by commits or by lines changed? (Lines is closer to "how much"; commits
  is simpler to explain. Maybe show both.)
- Contribute SquashTrace upstream to slopscore, or keep it as the differentiator?
- Should owners be able to "claim" a repo and add a disclosure note to the report?
- How to handle repos that disclose AI use only in the README ("built with
  Cursor"): count it, or show it as a repo-level note?
- Is `provably.dev` (or similar) free, and is there any trademark conflict?
