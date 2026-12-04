# SquashTrace check — does PR data reveal AI attribution that squash merges hide?

**Verdict: PASS.** PR data added AI evidence missing from the main branch in
**27 of 51 repos (53%)**. The pass bar was 20%.

Run on 4 Dec 2026 against the most recently updated ~100 closed PRs of 51 popular, actively
maintained GitHub repos that squash-merge.

## Headline numbers

| | All repos | General projects | AI-tool projects |
|---|---|---|---|
| Repos checked | 51 | 38 | 13 |
| Repos with any AI evidence | 41 | 32 | 9 |
| **Repos where PR data adds evidence** | **27 (53%)** | 22 (58%) | 5 (38%) |
| Repos that look AI-free to git but aren't | 6 | 5 | 1 |
| Squash-merged PRs analysed | 3182 | 2562 | 620 |
| PRs with AI evidence (anywhere) | 760 | 628 | 132 |
| …visible on the main branch | 571 | 466 | 105 |
| **…only visible in PR data** | **189 (25%)** | 162 (26%) | 27 (20%) |

**In short, a tool that reads only the main branch misses about 25% of AI-evidenced PRs,
and in 6 repos (denoland/deno, langchain-ai/langchain, microsoft/playwright, pydantic/pydantic, vitejs/vite, vuejs/core) it reports zero AI use when PRs show otherwise.**

### Where the hidden evidence lives
- **PR description or author only (needs the GitHub API): 129 PRs (68%)**. Examples: "🤖 Generated with Claude Code" footers, Devin session links, ticked "AI assistance was used" boxes, "Authored by an AI agent on behalf of…", `claude[bot]` as PR author.
- **PR branch commits only (plain git, via `refs/pull/N/head`): 32 PRs (17%)**. GitHub's squash dropped the `Co-authored-by: Claude …` / Copilot / Codex / Cursor trailers that were on the original commits.
- **Both: 28 PRs.**

Tools behind the recovered PRs: declared 107, Claude 83, Devin 4, Copilot 3, Cursor 3, Codex 1. ("declared" = the PR carries an explicit human declaration such as a ticked AI box; some of those also carry a tool signature, so the counts overlap.)

### Robustness
- **Counting only tool signatures** (dropping human declarations like ticked boxes): 26 of 51 repos (51%) still show recovery (92 PRs).
- **At least 2 recovered PRs per repo:** 18 of 51 (35%). **Strictest reading** (at least 2 *tool-signed* recovered PRs): 15 of 51 (29%). The effect is concentrated: a handful of repos account for most recovered PRs, sometimes one heavy AI user (in llama_index, 15 of the 16 are one contributor's PRs, and the 16th is a dependency-bot PR he pushed Claude-co-authored fixes onto). See the table.
- **Precision:** 34 recovered PRs were read by hand (22 sampled at random from the first 44 repos, plus 12 from the last 7), and all 34 were genuine AI evidence absent from the main-branch commit.
- **No leakage:** None of the 283 AI-evidence PR commits share a subject line with a main-branch commit. So these aren't main-branch commits leaking into PR branches.
- **Squash commits get full credit:** the squash message on main is scanned with the same text rules. If GitHub copied the PR description into it, the git-only side gets the credit.

## What this means for Byline
1. **SquashTrace is a real edge.** It's worth building, and it should be a headline feature.
2. **The API isn't optional.** About 68% of hidden evidence exists only in PR metadata. Use a GitHub token or GitHub App: unauthenticated access is 60 calls/hour, and this check ran out of it.
3. **Fetch `refs/pull/*/head` too.** It's cheap (plain git, no API quota) and recovers the trailers that squashes drop.
4. **Detector traps found in the real data** (all now covered by unit tests):
   - Humans named Claude or Devin, and human engineers with @anthropic.com / @cursor.com addresses. Match bot/no-reply identities only.
   - AI *review* bots write summaries into PR descriptions: CodeRabbit appears in 194 PR descriptions, Cursor Bugbot in 127, Greptile in 10. That's review, not authorship.
   - PR templates mention AI in text no one ticked ("- [ ] I did not use AI", "including any code generated with AI assistance"). Only count ticked boxes, and strip HTML comments.
   - Markdown italics (`_Authored by an AI agent…_`) defeated `\b` word boundaries.
5. **A "possible agent" bucket is needed.** 65 PRs carried only signs of company-internal agents I can't verify publicly (Databricks' "Isaac", "vllm-agent", sentry-junior, n8n-assistant). Show them in Patterns; don't count them.

## Limitations
- The sample is the latest ~100 closed PRs per repo on one day. It measures *recent* practice, not whole histories.
- I picked the repos (popular, active, squash-merging), so they don't represent GitHub as a whole. The AI-tools group is small.
- Precision was checked by hand. Recall wasn't: undeclared AI use is invisible to every method here, by design.
- 3182 PRs were squash-merged; PRs merged other ways were excluded.

## Example recovered PRs
- [facebook/react#37590](https://github.com/facebook/react/pull/37590) — PR commits only (git refs/pull): commit message co-author: Claude <noreply@anthropic.com>
- [vitejs/vite#24178](https://github.com/vitejs/vite/pull/24178) — PR commits only (git refs/pull): commit message co-author: OpenAI Codex <noreply@openai.com>
- [vuejs/core#16079](https://github.com/vuejs/core/pull/16079) — PR commits only (git refs/pull): commit message co-author: Claude Opus 5.5 <noreply@anthropic.com>
- [remix-run/react-router#15801](https://github.com/remix-run/react-router/pull/15801) — PR metadata only (API): PR description: …Authored by an AI agent…
- [denoland/deno#37128](https://github.com/denoland/deno/pull/37128) — PR commits only (git refs/pull): commit message co-author: Claude Opus 5.5 <noreply@anthropic.com>
- [oven-sh/bun#49834](https://github.com/oven-sh/bun/pull/49834) — PR commits + PR metadata: commit author: Claude <noreply@anthropic.com>
- [biomejs/biome#13575](https://github.com/biomejs/biome/pull/13575) — PR metadata only (API): PR description: …written with Claude Code…
- [pydantic/pydantic#14311](https://github.com/pydantic/pydantic/pull/14311) — PR commits only (git refs/pull): commit message co-author: Claude Opus 5.5 <noreply@anthropic.com>

## Per-repo results
Recovered split = PR commits only / PR metadata only / both. "C" = PRs with only unverified-agent signs (not counted).

| Repo | Group | Squash PRs | AI PRs | Visible on main | Only in PR data | Split | C |
|---|---|---|---|---|---|---|---|
| PostHog/posthog | general | 59 | 53 | 25 | **28** | 0 / 28 / 0 | 0 |
| gradio-app/gradio | general | 85 | 61 | 39 | **22** | 0 / 22 / 0 | 0 |
| biomejs/biome | general | 77 | 32 | 14 | **18** | 11 / 7 / 0 | 0 |
| remix-run/react-router | general | 90 | 24 | 6 | **18** | 1 / 17 / 0 | 0 |
| vllm-project/vllm | general | 61 | 56 | 38 | **18** | 0 / 17 / 1 | 4 |
| pola-rs/polars | general | 77 | 25 | 9 | **16** | 0 / 12 / 4 | 0 |
| run-llama/llama_index | ai-tools | 54 | 32 | 16 | **16** | 1 / 0 / 15 | 0 |
| mlflow/mlflow | general | 85 | 43 | 29 | **14** | 1 / 13 / 0 | 21 |
| BerriAI/litellm | ai-tools | 62 | 50 | 44 | **6** | 2 / 4 / 0 | 0 |
| pydantic/pydantic | general | 61 | 4 | 0 | **4** | 4 / 0 / 0 | 0 |
| grafana/grafana | general | 89 | 24 | 21 | **3** | 1 / 0 / 2 | 2 |
| langchain-ai/langchain | ai-tools | 42 | 3 | 0 | **3** | 2 / 1 / 0 | 0 |
| oven-sh/bun | general | 18 | 17 | 14 | **3** | 0 / 0 / 3 | 0 |
| vuejs/core | general | 70 | 3 | 0 | **3** | 3 / 0 / 0 | 0 |
| TanStack/query | general | 76 | 9 | 7 | **2** | 0 / 2 / 0 | 0 |
| denoland/deno | general | 36 | 2 | 0 | **2** | 1 / 0 / 1 | 0 |
| huggingface/transformers | general | 64 | 17 | 15 | **2** | 0 / 2 / 0 | 0 |
| vitejs/vite | general | 58 | 2 | 0 | **2** | 1 / 1 / 0 | 0 |
| cline/cline | ai-tools | 46 | 2 | 1 | **1** | 0 / 1 / 0 | 0 |
| excalidraw/excalidraw | general | 55 | 3 | 2 | **1** | 0 / 0 / 1 | 0 |
| facebook/react | general | 44 | 13 | 12 | **1** | 1 / 0 / 0 | 0 |
| getsentry/sentry | general | 84 | 12 | 11 | **1** | 1 / 0 / 0 | 23 |
| microsoft/TypeScript | general | 49 | 12 | 11 | **1** | 1 / 0 / 0 | 0 |
| microsoft/playwright | general | 62 | 1 | 0 | **1** | 0 / 0 / 1 | 0 |
| modelcontextprotocol/typescript-sdk | ai-tools | 36 | 18 | 17 | **1** | 0 / 1 / 0 | 0 |
| n8n-io/n8n | general | 89 | 31 | 30 | **1** | 0 / 1 / 0 | 15 |
| streamlit/streamlit | general | 86 | 6 | 5 | **1** | 1 / 0 / 0 | 0 |
| All-Hands-AI/OpenHands | ai-tools | 56 | 18 | 18 | **0** | 0 / 0 / 0 | 0 |
| astral-sh/ruff | general | 74 | 0 | 0 | **0** | 0 / 0 / 0 | 0 |
| astral-sh/uv | general | 63 | 0 | 0 | **0** | 0 / 0 / 0 | 0 |
| block/goose | ai-tools | 66 | 3 | 3 | **0** | 0 / 0 / 0 | 0 |
| electron/electron | general | 88 | 50 | 50 | **0** | 0 / 0 / 0 | 0 |
| google-gemini/gemini-cli | ai-tools | 16 | 0 | 0 | **0** | 0 / 0 / 0 | 0 |
| home-assistant/frontend | general | 95 | 20 | 20 | **0** | 0 / 0 / 0 | 0 |
| immich-app/immich | general | 74 | 0 | 0 | **0** | 0 / 0 / 0 | 0 |
| langchain-ai/langgraph | ai-tools | 24 | 1 | 1 | **0** | 0 / 0 / 0 | 0 |
| mastodon/mastodon | general | 83 | 0 | 0 | **0** | 0 / 0 / 0 | 0 |
| modelcontextprotocol/python-sdk | ai-tools | 3 | 0 | 0 | **0** | 0 / 0 / 0 | 0 |
| ollama/ollama | general | 41 | 0 | 0 | **0** | 0 / 0 / 0 | 0 |
| openai/codex | ai-tools | 100 | 0 | 0 | **0** | 0 / 0 / 0 | 0 |
| prisma/prisma | general | 83 | 43 | 43 | **0** | 0 / 0 / 0 | 0 |
| shadcn-ui/ui | general | 10 | 0 | 0 | **0** | 0 / 0 / 0 | 0 |
| sst/opencode | ai-tools | 39 | 0 | 0 | **0** | 0 / 0 / 0 | 0 |
| supabase/supabase | general | 82 | 4 | 4 | **0** | 0 / 0 / 0 | 0 |
| sveltejs/svelte | general | 64 | 3 | 3 | **0** | 0 / 0 / 0 | 0 |
| tauri-apps/tauri | general | 74 | 1 | 1 | **0** | 0 / 0 / 0 | 0 |
| trpc/trpc | general | 68 | 47 | 47 | **0** | 0 / 0 / 0 | 0 |
| vercel/ai | ai-tools | 76 | 5 | 5 | **0** | 0 / 0 / 0 | 0 |
| vercel/next.js | general | 49 | 3 | 3 | **0** | 0 / 0 / 0 | 0 |
| withastro/astro | general | 64 | 2 | 2 | **0** | 0 / 0 / 0 | 0 |
| zed-industries/zed | general | 75 | 5 | 5 | **0** | 0 / 0 / 0 | 0 |

## Method
1. **Repos:** 59 popular repos (45 general, 14 AI-tool projects). Kept those where ≥75% of main-branch commits since 1 Sep 2026 end in GitHub's squash marker `(#N)` and ≤10% are merge commits. Excluded: nuxt, tailwindcss, cal.com, fastapi, cli, open-webui, hono (merge style or low activity), continue (clone failed).
2. **PR metadata:** one unauthenticated REST call per repo, `pulls?state=closed&sort=updated&per_page=100`, merged PRs kept.
3. **Git:** commits-only clone of the default branch, plus `refs/pull/N/head` for each PR and each squash commit by SHA.
4. **PR-own commits:** branch commits not on main and not before the squash commit's parent. Also dropped: any commit ending in another PR's `(#M)`, and anything older than 30 days before the PR opened.
5. **Detection:** `scripts/detectors.py` (tiers A/B/C as described above), with unit tests in `scripts/test_detectors.py`.
6. **Recovered** = tier A/B evidence in PR commits or PR metadata, with none in the squash commit.

## Files
- `REPORT.md`: this report
- `results/repo_summary.csv`: per-repo numbers
- `results/pr_results.jsonl`: per-PR verdict and evidence
- `data/merged_prs.jsonl`: slim PR metadata, `data/prs/`: raw API responses
- `scripts/`: fetch, analysis and detector code (re-runnable)
