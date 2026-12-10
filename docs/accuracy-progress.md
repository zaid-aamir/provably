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
      Commit 22e9b75.
- [x] 2.2 change vs the repo's own past (src/engine/change.ts: per author, CUSUM split of the text score,
      length/pace log ratios, shift at the adoption date). Commit 62c5b6e.
- [x] 2.3 AI-share estimate with a range (adjusted classify-and-count, line-weighted when sizes are known,
      seeded bootstrap 10th-90th percentile; thresholds by Youden's J on out-of-fold training scores). 62c5b6e.
- [x] 2.4 "Can't tell" (under 30 commits, or range across 30% at least 35 points wide) + up to 3 hard-to-judge
      lines; "Likely human-built" renamed "No clear signs of AI"; verdict card shows range and accuracy by kind. 62c5b6e.
- [x] 2.5 retrain, evaluation, 50-repo check, docs. Commit 8b0d25e.

**Part 2 result: balanced accuracy 76% (target 70%).** modern-low 95%, mixed 85%, AI-heavy 48%, old-human 100%.
The new proof patterns relabelled some repos, so the test set changed (60 / 62 / 80): on it the part 1 model
scores 77% and old signals 77%. Part 2 signals were kept by the out-of-fold rule (training repos: 75% -> 76%),
not by test results. "Can't tell": 2 of 217 test repos, 0 of the 50-repo check. Guard rails all pass.

## Part 3: "Scan settings" (deeper scans and the code check)

- [x] 3.1 Worker: /api/scan/more history parts (computed commit cursors, chained PR cursor, <= 27 calls),
      /api/code diffs (plain text, never parsed), KV per HEAD sha, per-visitor deep limit, token_low reserve.
- [x] 3.2 Engine: code-style.ts (12 sampled diffs, tests/lockfiles/generated/vendored skipped, recent vs own
      older code); scripts/estimate/code-sample.ts for the tuning repos (721 repos, 427 with >= 6 samples).
- [x] 3.3 Website: Scan settings control (home + report), localStorage + ?depth=&code=, progress text,
      depth line on the verdict card, early-stop line.
- [x] 3.4 Code check evaluated: +0.5 point out of fold, 0 on held-out test (76% both) -> shipped OFF (CODE=0);
      the setting hides itself while the model gives code signals no weight.
- [x] 3.5 Depth check on 5 repos (scripts/estimate/depth-check.ts, exact points via /rate_limit): Standard ~11 s /
      8 points, Deep ~32 s / 24, Max ~61 s / 43, Deep + code ~34 s / 22 + 12 REST.

**Part 3 result: balanced accuracy 76% (target 70%).** Same as part 2: deeper scans and the code check do not
change the held-out number (it is measured on standard scans). Deeper scans can change verdicts: react goes from
Likely AI-built (79%) at Standard to No clear signs of AI (39%) at Deep, because older pre-AI history dilutes
the share and the model was trained on 500-commit scans.

## Final check round (2026-12-09)

- Typecheck, lint, tests (793) and build all pass.
- Fixed: scripts' type check no longer needs Cloudflare types (depth-check loads Worker code by path);
  "token_low" has its own wording on the site; the AI-policy checkbox ("I have followed the AI contribution
  policy, including any code generated with AI…") is no longer a disclosure; About page avoids "not proof".
- Tests updated for the new labels ("No clear signs of AI", "Can't tell") and scan fields; new tests for
  disclosures, the code check measurements, deeper-scan merging, the AI-share estimate and scan settings.
- Bundle: the new code had pushed the main bundle to 55 kB gzipped (limit 44). The engine now loads as its own
  file while the scan is fetched, and pages read constants from src/engine/model.ts: main bundle 34.9 kB.
- Pushed to origin/main. Not deployed.

## Decisions

- Owner decision (2026-12-09): a disclosure that AI helped without saying how much (ticked "If AI tools were
  used" box; also applied to "Assisted-by:" / "AI-assisted: yes" lines, same meaning) is a weaker tier B kind,
  `disclosure`: declared AI use with links, but only full declarations ("used to write the patch", "generated
  by") count toward the 30%-declared rule. Django (40% of PRs disclose, 9% say AI wrote code) is no longer a
  zero-proof guard rail; rust-lang/rust (0% proof) replaced it.
- The low-proof cap is pinned on (part 1 brief: keep the safety cap); the old auto-off rule read test repos.
- Long scripts run with NODE_OPTIONS=--max-old-space-size=3072 (owner's laptop ran low on memory).
- Known weakness: the AI-share range only reflects sampling, not how the text model's error varies by repo,
  so it is narrow (covers the declared share for 38% of modern-low, 6% of mixed, 18% of AI-heavy test repos)
  and "Can't tell" rarely fires.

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

# Round 2: accuracy + "AI likelihood" positioning (started 2026-12-10)

Brief: the owner's round-2 message (steps 0-5). Run rules: commit locally after every sub-step and
update this file; no typecheck/lint/tests/build/screenshots until after step 5 (accuracy runs are
allowed); then one check round, push to origin/main, don't deploy. Long jobs resumable, stream to disk.

TARGET (held-out test repos, patterns alone): AI-heavy caught >= 75% (likelihood >= 50%); report the
cost on modern human (modern-low) and mixed; calibrated likelihood. Start: AI-heavy 48%, modern-low
false flags ~5%.

## Step 0: same result at every depth

- [x] 0.1 The estimate scores only the standard window (newest 500 commits / 200 merged PRs, exactly
      what part 0 read: `ScanDepthInfo.base`, `standardWindow` in src/engine/depth.ts). Proof counts
      for the estimate are re-made on the window (`windowEstimate` in analyze.ts); the report's
      headline and proof lists still cover all history read.
      Decision: the change-vs-own-past signals are measured on the window too, not on the deeper
      history: the model was trained on standard scans, so a longer baseline would shift those
      signals in a way no test covers and could flip results again. Deeper history feeds the
      proof lists.
- [x] 0.2 Depth check re-run live (Standard/Deep/Max, 5 repos; scans saved in .cache/estimate/depth-scans/,
      `REANALYZE=1` re-scores them without GitHub). First run: all equal except opencode Max (17% -> 27%):
      an older PR read only by Max credited proof to a commit inside the window. Fixed (proof found
      through a PR counts only if that PR is in the window). Now identical at every depth:
      fastapi 10%, uv 42%, **react 79% / 79% / 79%** (was 79% -> 39%), opencode 17%, bun 99%.

## Step 1: from item scores to a repo result

- [x] 1.1 Tooling + diagnosis. `DUMP=1 npx tsx scripts/estimate/train.ts` writes each repo's item scores
      (out of fold for training repos) to .cache/estimate/itemscores/ (19 MB, 712 repos);
      `npx tsx scripts/estimate/repo-level.ts` (20 s) diagnoses and compares repo models out of fold
      (DIAG=1 prints the test-repo diagnosis, TEST=1 scores test repos once, WRITE=1 writes the model).
      New engine pieces: src/engine/score-dist.ts (17 distribution signals: median, p75, p90, mean
      log-odds, share over 0.5/0.7/0.85, top author, agent-like authors' share, trend; commits and PRs),
      wired into textDerived; EstimateModel.calibration (two slopes around the 50% point) in patternChance.
      DIAGNOSIS (test repos, shipped model): repo AUC 0.84, i.e. it RANKS repos well; at 50% it catches
      48% of AI-heavy (modern-low flagged 5%); moving only the threshold to catch 75% flags 14% of
      modern-low. So the signal is mostly lost at the DECISION LINE: training weighted the human side
      2.5x the AI-heavy side (modern-low + mixed + 0.5 old-human vs AI-heavy), which pushes "50%" up.
      Distribution signals beat the plain mean only a little as single signals (commits: share over
      0.85 AUC 0.82 vs mean 0.79; PRs: p75 0.87 vs mean 0.86) and add ~nothing combined. Unsigned
      commits inside AI-heavy repos look like human ones (AUC 0.51; PRs 0.64): the signal sits in the
      items that carry proof, so averaging differently cannot find much more.
      OOF choice (training repos; rule: fewest modern-low flagged, averaged at 70/75/80% caught):
      all signals + distribution, lambda 1 -> 12% (shipped signals 13%), AUC 0.86. Repo-level PU
      ("mixed = unknown, half AI-heavy") did not beat plain labels (13%).
- [x] 1.2 Item-level PU (PU=0.3, set before any result: unsigned items in AI-heavy/mixed TRAINING repos
      count 30% AI / 70% human in text training). OOF: repo AUC 0.86 -> 0.88, mixed flagged at 75% caught
      33% -> 22%, modern-low ~12% both. Held-out (the owner's keep rule), each with its own OOF choice:
      without PU AUC 0.83, at its 50%: AI-heavy 68%, modern-low 10%, mixed 24%; with PU AUC 0.85, 79% /
      22% / 35% (without PU, ~79% caught would flag ~30% of modern-low). KEPT. Text model written with
      `PU=0.3 DUMP=1 WRITE_TEXT=1 ITEMSCORES_DIR=.cache/estimate/itemscores-pu npx tsx scripts/estimate/train.ts`.
- [x] 1.3/2 Model written: `ITEMSCORES_DIR=.cache/estimate/itemscores-pu WRITE=1 TEST=1 npx tsx
      scripts/estimate/repo-level.ts`. Chosen OOF: "compact" signals (aiShare, textCommits, textPrs,
      cOver85, pP75, quickSuccession, bodyShare, bulletBodies, agentWords, prTemplate, shiftPace),
      lambda 3, mixed left out of the repo fit. Calibration: 50% at raw logit -0.32, slopes 7.40 below /
      4.06 above (fitted out of fold, natural mix). Engine reproduces the script within 0.02 points.
      **TARGET LINE: AI-heavy caught 79% (target >=75%) · modern human falsely flagged 22%**; mixed 35%,
      pre-2021 0%. Before (published model, its 50%): 48% / 5% / 15% / 0%.
      Operating points (test): very cautious 61%/5%/19%, cautious 68%/10%/23%, balanced (site) 79%/22%/35%,
      aggressive 84%/25%/50%, very aggressive 89%/37%/63% (caught / modern flagged / mixed flagged).
      Calibration on test: 0-10% band -> 6% AI-heavy, 10-30% -> 20%, 30-50% -> 24%, 50-70% -> 50%,
      70-90% -> 63%, 90-100% -> 100% (a little over-confident in the 30-90% range; training OOF matches well).
      Full tables: docs/estimate-validation.md "Round 2" section (between round2 markers).
      Guard rails (site estimate, proof included; `scripts/estimate/guard-rails.ts`): kubernetes 31%,
      node 66%, angular 58%, rust 6% (all < 70% OK); vscode 99%, bun 99% (OK). Node first read 80%: its
      25% "Assisted-by" disclosures were pushed like full declarations; decision: disclosure-only items
      push half as much (EVIDENCE_WEIGHTS.disclosedPerShare 3 vs 6), per the owner's earlier "disclosure
      is weaker proof" decision. Django 71% -> 49%.
      Depth check re-analysed with the new models: fastapi 8%, uv 51%, react 92%, opencode 31%, bun 99%,
      identical at Standard/Deep/Max.

## Step 3: learning from real scans (3.1 done early, while step 1's data job ran)

- [x] 3.1 Server side. Storage: Cloudflare D1 (free: 100,000 row writes/day, 5M reads/day, 500 MB per
      database, 5 GB per account; KV only has 1,000 writes/day and the scan cache uses them).
      `src/worker/records.ts` + `records-route.ts`: on a cache miss the Worker inserts (repo, HEAD,
      day) (`noteNewScan`, in waitUntil, errors swallowed); POST /api/record fills that row's summary
      once (first write wins, only rows this server created); POST /api/feedback stores an answer
      only for a known (repo, HEAD). Anonymous: no IP/user agent stored, day-only dates; in-memory
      limit 20 writes / 10 min per visitor. Stops recording past 400 MB (D1 `meta.size_after`),
      logged. Schema `migrations/0001_records.sql`; binding RECORDS commented out in wrangler.jsonc
      until the owner creates the DB (docs/OWNER-SETUP.md "Learning from real scans").
      Export: `npx tsx scripts/records-export.ts` -> .cache/records/*.jsonl (paged, deduped).
- [x] 3.2 (done below, with step 4) Report page: post the summary after a NEW scan (cache miss), "Is this right?" control,
      engine summary builder (src/engine/record.ts), Privacy page wording.

## Step 5: one more try at code signals (5.1 started early: its data job takes hours)

- [x] 5.1 Corpus + measures. `scripts/estimate/code-corpus.ts` (resumable, REST, waits for the hourly
      reset): 50 diffs spread over each repo's history, for the 420 grouped repos the part-3 check could
      measure; keeps added TS/JS/Python lines only (tests, lockfiles, generated, vendored and
      formatter-only changes skipped) -> .cache/estimate/code-corpus/. Log .cache/code-corpus.log.
      `scripts/estimate/code-structure.ts`: tree-sitter (web-tree-sitter 0.22.6 + tree-sitter-wasms,
      devDependencies, offline only for now): fnLines, nesting, control, tryShare, shapeRepeat,
      comments, commentGap, docShare, docUniform, placeholder, textbook; per repo recent half minus
      older half. No perplexity / language-model scoring.
- [x] 5.2 Evaluation script ready: `npx tsx scripts/estimate/code-eval.ts` (measures each corpus repo
      once into .cache/estimate/code-structure/, then out of fold: site signals vs + code change / level /
      both; TEST=1 scores test repos once). Dry run on the first 88 corpus repos (60 with >= 10 samples):
      code signals made OOF worse (AUC 0.88 -> 0.81-0.82, modern-low flagged at 75% caught 20% -> 30-40%);
      no decision until the corpus is complete (~420 repos; REST limit, ~80 repos/hour).
      FULL corpus (420 repos, 224 with >= 10 samples: 142 train, 82 test): single code signals AUC 0.35-0.62;
      OOF best code set (G, lambda 3) ties site signals (AUC 0.867 vs 0.865, modern-low 9% both). TEST=1 once:
      AI-heavy 76% -> 78% (1 repo of 45), modern-low 7% -> 7%, mixed 20% -> 20%, AUC 0.867 both.
      DECISION: switched off (no real held-out gain; code on Deep/Max only would also break "same number at
      every depth"). Engine unchanged; web-tree-sitter stays a devDependency for offline evaluation only.
      Written up in docs/estimate-validation.md ("Code signals (step 5)", also in repo-level.ts's template).

## Step 4: AI likelihood + reasons only

- [x] 4.1 Engine: Estimate = { chance/percent (the AI likelihood), basis, reasons (up to 3 up + 2 down,
      same-text lines merged), thin (one line under 30 commits), model, signals, measured }. Removed:
      verdict, VERDICT_LABEL/THRESHOLDS, share (AI-share range), hard reasons, kindAccuracy, CANT_TELL
      (THIN in model.ts). aiShare's reason has no percentage any more. depth-check.ts prints the likelihood.
- [x] 4.2 Website: report/verdict-card.tsx -> report/likelihood-card.tsx ("AI likelihood: X%", one line of
      what it means, the thin-data line, "What moved it" up/down, then "Is this right?"); styles renamed
      .verdict -> .likelihood (blush pill and ring from 50%). Home ("Was this repo built with AI?", "Caught N% of
      AI-built test repos"), About (the AI likelihood section, held-out caught/flagged numbers), privacy, share
      panel, index.html meta, badge ("provably · AI likelihood 72%", colours by 70/50; KV key badge:v3),
      README, docs/idea.md, CLAUDE.md. train.ts keeps round-1 verdict words locally for its old tables only
      and writes its own models to .cache/ unless ROUND1_WRITE=1 (so it can't overwrite round 2's).
- [x] 3.2 (with step 4) src/engine/record.ts builds the summary; report.tsx posts it after a cache miss
      (lazy import); report/feedback.tsx = "Is this right?" (Yes / No, more AI / No, less AI + "I maintain
      this repo", once per repo+HEAD via localStorage). Privacy page has the required sentence plus what the
      summary holds.

## Round 2 additions (docs/plan/accuracy-round2-additions.md, received 2026-12-10 01:23)

Folded into the steps (new SIGNALS kept only if held-out improves; D, E, F always ship):
- [x] A (step 4) "Where to look": src/engine/leads.ts (top 5 unsigned commits / PRs by text-model score,
      reason from the strongest present style traits weighted by the head; placeholder comments from the
      code check). UI: report/leads.tsx, a section between the likelihood card and "Proof we found".
- [x] C (step 1) size noise: GitHub's commit history gives only TOTAL additions/deletions per commit (and
      for big repos none); per-file sizes need one REST call per commit (500+ calls, over the 40-call
      budget). So: dependency / lockfile / generated-file commits are spotted by their MESSAGE and left out
      of size signals and of the line weighting in aiShare (src/engine/housekeeping.ts). Retrained once
      (PU dump + repo model): same config chosen, held-out unchanged (79% / 22% / 35% / 0%); guard rails and
      depth check unchanged. It matters for small fully-sized repos with big lockfile commits only.
- [x] D (proof sweep) meta query also reads .gitignore (Worker keeps only lines naming AI tool files, max 20)
      and templateRepository (no extra call); the config-history calls also ask about every known config path
      NOT at HEAD (deleted files: newest commit = delete, oldest = add; same 2 calls, budget now 31/33 <= 40).
      Evidence kinds 'config-removed' (two linked items: add and delete commits) and 'config-ignored'
      (links the .gitignore). Estimate: counts like a config file (+0.25, once, only without a config file at
      HEAD), reason "CLAUDE.md was added to the repo and later deleted" / ".gitignore keeps AI tool files out
      of git". Scan cache key scan:v1r2 so cached scans refetch. NOT trained/validated (training scans
      predate it): it reuses the config-file weight, no new weight.
- [x] E guards: templateOrigin() = templateRepository, or a known starter first commit (Create Next/React
      App, create-t3/vite/expo/remix/svelte/astro/turbo, nuxi, Angular CLI, "from template"; AI builders like
      Lovable/Bolt/v0 deliberately NOT listed) -> fixed -0.4 with a "down" reason. Fixed, not fitted (no
      training repos carry the field). Forks: no effect (a fork's history is its parent's; lowering it would
      be wrong), the report's existing fork note stays.
- [x] F (step 4) src/engine/timeline.ts: markers (proof, "where to look" leads, config added/deleted,
      change point = the split of dated commits where the mean text score rises most, >= 15 commits each
      side and a rise of >= 0.15) -> Report.timeline. chart.tsx draws them under the bars as links (one per
      bucket and kind, "and N more"), a dashed line at the change point, legend entries, and a list in a
      <details>. Questions: up to 3 new ones tied to the top leads (1 PR + 2 commits), each with a link
      ("In commit abc1234 ("…"), walk through the main change…"); Question.link. Template-based, no AI.
- [x] B, G (step 5) measures written into scripts/estimate/code-eval.ts (cached in .cache/estimate/code-extra/):
      B per-author shift (authors with >= 8 sampled diffs; docUniform, tryShare, comments, line-length
      spread, guards; sample-weighted mean), G dupChange (4-line blocks repeated across files of one commit)
      and guardChange (broad catch/except + null checks + fallback defaults per 100 lines), recent minus
      older. Churn and test symmetry: not measurable from the corpus (added lines of non-test files only;
      collecting deletions/test files is another ~5 h of API calls). Result: no held-out gain -> switched off (see 5.2).

## Paused 2026-12-10 12:25 (owner asked)
- Code corpus (scripts/estimate/code-corpus.ts) was at 391/420 repos and still running on its own; it is resumable
  (re-run the same command and it skips repos already in .cache/estimate/code-corpus/).
- Next on resume: finish the corpus if needed, then step 5.2 (code-eval.ts out-of-fold, then TEST=1 once; keep code
  signals incl. B/G only if held-out improves), then the one final check round, then push. Don't deploy.
- Resumed 20:30: corpus complete (420/420); step 5.2 decided (code signals off). Next: the one final check round.

## Final check round (2026-12-10 evening)
- [x] typecheck, lint, tests (813 passed, 39 files), build (main JS 36.9 kB gzipped, under 44 kB).
- Fixed: leads.ts ScoredCommit clashed with score-dist's (renamed LeadCommit); configHistoryFor passed no absent
  paths; repo-level/code-eval typing; .gitignore path is now a query variable (graphql-schema rule); sendRecord moved
  to report/send-record.ts (lazy) so feedback.tsx is not both lazy and static; "Where to look" links use the site's
  link style; footer says "how likely".
- Tests updated for the new wording and shapes (verdict-card -> likelihood-card, badge "AI likelihood N%", scan
  fixtures + templateRepository/gitignoreAi, cache key scan:v1r2, one more config-history call: 30 calls worst case
  in the fake big repo). New tests: round-2 guards and hidden traces (estimate.test.ts), test/engine/round2.test.ts
  (housekeeping, hidden traces, where to look, timeline, anonymous record), test/worker/records.test.ts (D1 store,
  nothing about the visitor, size stop, .gitignore filter), test/web/round2.test.tsx (Where to look, Is this
  right?, timeline markers).
- Screenshots (npm run screenshots): 30 pages/states at 1280 and 390, 0 problems.
- Round 2 done. Pushed to origin/main; NOT deployed (the owner runs npm run deploy; D1 setup in docs/OWNER-SETUP.md).
