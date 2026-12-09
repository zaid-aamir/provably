# Accuracy upgrade: progress

Plan files: `../docs/plan/accuracy-prompt-1.md`, `-2.md`, `-3.md`. Run rules: commit locally after each
step, push only at the end, one test round (typecheck, tests, build) after part 3. Don't deploy.

Headline metric (same every time): balanced held-out accuracy, patterns alone, on repos never used in
training (split by owner), averaged equally over modern-low, mixed and AI-heavy. Target 70%.
Baseline before this work: 60% (modern-low 75%, mixed 50%, AI-heavy 56%; old-human 100% reported apart).

## Part 1: honest testing, more data, text model

- [x] 1.1 Collector second round: `npx tsx scripts/estimate/collect.ts --more` (more modern repos by
      language, more AI-signed repos; list in `.cache/estimate/candidates-more.json`; resumable, scans
      in `.cache/estimate/scans/`). Log: `.cache/collect-more.log`.
- [x] 1.2 AIDev download: `npx tsx scripts/estimate/aidev.ts` (30 pages x 100 PRs per agent, plus those PRs'
      commits; resumable; log `.cache/aidev.log`) -> `.cache/estimate/aidev/`
- [x] 1.3 prepare step: `npx tsx scripts/estimate/prepare.ts` (one scan at a time -> `.cache/estimate/prepared/`;
      re-run after collection adds scans; bump PREP_VERSION to redo all)
- [x] 1.4 text model in the engine: `src/engine/text-model.ts` (masking, hashed n-grams, style features, scoring)
- [x] 1.5 training + honest evaluation: `scripts/estimate/train.ts` + `text-train.ts` (owner split, out-of-fold
      text scores, size-matched, unseen tool, newest months; EXPERIMENT=1 for model choice on training repos)
- [x] 1.6 plugged into the estimate (textCommits, textPrs), reasons, lazy loading (`src/web/report/text-model.ts`,
      worker badge decodes on first use)
- [x] 1.7 full run, docs/estimate-validation.md, tests in `test/engine/text-model.test.ts` (not run yet: one
      test round at the very end)

**Part 1 result: balanced accuracy 79% (before 76% with old signals retrained the same way; published model
71% on this test set).** modern-low 94%, mixed 80%, AI-heavy 62%, old-human 100%. Trivial "never AI" = 67%.

## Part 2: new signals and honest "can't tell"

- [x] 2.1 config files (.claude/, GEMINI.md, .windsurfrules, .junie/) + first-added dates (worker, 2 calls) +
      new trace patterns (Replit trailers, session-ID trailers, Assisted-by, any ticked "AI was used" box).
      Backfill: `scripts/estimate/adoption.ts` (resumable, .cache/estimate/adoption/); prepare.ts v2 merges the dates.
      Commit 22e9b75. **Next: 2.2-2.4 (engine change.ts, estimate.ts share/hard/can't tell, verdict card), then 2.5.**
- [ ] 2.2 change vs the repo's own past (per author, ratios, CUSUM, adoption alignment)
- [ ] 2.3 AI-share estimate with a range (adjusted classify-and-count, line-weighted, bootstrap)
- [ ] 2.4 "can't tell" + hard-to-judge reasons in the engine and the report
- [ ] 2.5 retrain, evaluation, 50-repo check, docs

## Decisions

- Text model settings picked by EXPERIMENT=1 on training repos (out-of-fold): word shapes ON, L2 1e-6, 4 epochs,
  AdaGrad lr 0.3, 2^16 buckets. OOF repo balanced 76% vs 74-75% for the others.
- Group weights in the repo model: modern-low, mixed, AI-heavy 1 each, old-human 0.5 (matches the headline
  metric; decided before seeing test results).
- Second collection round: 671 repos scanned in total (+312). AIDev: 15,000 agent PRs + 15,000 of their commits.

- Repo collection had in fact finished (359/359 scans) before this run; the second round adds more.
- "Agent or Human?" (arXiv 2610.36229): its package has commit IDs, labels and numeric features but no
  message text, and its host (anonymous.4open.science) timed out. Not used.
- AIDev (hao-li/AIDev, CC BY 4.0): read page by page through the Hugging Face rows API, so nothing big
  is downloaded. Agent PRs only (positives); negatives come from our own modern repos.
