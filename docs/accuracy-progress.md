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
- [ ] 1.5 training + honest evaluation (size-matched, unseen tool, newest months)
- [ ] 1.6 plug into the estimate, reasons, lazy loading in the browser
- [ ] 1.7 run, write docs/estimate-validation.md, tests for the text model

## Decisions

- Repo collection had in fact finished (359/359 scans) before this run; the second round adds more.
- "Agent or Human?" (arXiv 2610.36229): its package has commit IDs, labels and numeric features but no
  message text, and its host (anonymous.4open.science) timed out. Not used.
- AIDev (hao-li/AIDev, CC BY 4.0): read page by page through the Hugging Face rows API, so nothing big
  is downloaded. Agent PRs only (positives); negatives come from our own modern repos.
