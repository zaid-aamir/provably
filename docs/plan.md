Renamed from Provably to Merovi on 11 Dec 2026.

# Provably: plan to get the website live (Cloudflare version)

**Me** = Claude can do it alone. **You** = needs you (an account, a payment or a click), usually 5–10 minutes.
**People** = needs real users or testers.

## How the site works (simple version)
- **The pages** (home page, report page, About page) are plain files. Cloudflare serves these free with no limit.
- **A small program (a Cloudflare Pages Function, a kind of "Worker")** runs on Cloudflare when someone pastes a repo link. It asks GitHub for the repo's commits and PRs and sends that data back.
- **The browser** (the visitor's own computer) runs the AI-detection rules on that data and draws the report. This keeps us inside Cloudflare's free limit of 10 ms of computer time per visit.
- **A cache** (Cloudflare KV) saves each report, so popular repos aren't re-fetched from GitHub every time.

## Step 1: Accounts (day 1)
- [ ] **You:** Make a free Cloudflare account (no credit card needed)
- [ ] **You:** Create an empty GitHub repo (made as `byline`; renaming it to `provably` is optional, see docs/OWNER-SETUP.md)
- [ ] **You:** Create a read-only GitHub token (I'll give exact clicks) and paste it into Cloudflare yourself. I never handle the token.
- [ ] **Me:** Set up the project files so it can be deployed to Cloudflare

## Step 2: The detection rules (week 1)
- [ ] **Me:** Rewrite the detection rules from the research in TypeScript (the language browsers and Workers run)
- [ ] **Me:** Copy over all the tests (humans named Claude, review bots, unticked boxes, …) and make them pass
- [ ] **Me:** Add the check for AI config files (CLAUDE.md, AGENTS.md, .cursor/, …)
- [ ] **Me:** Write the scoring rule (only proof counts toward the %)

## Step 3: Talking to GitHub (week 1–2)
- [ ] **Me:** Write the Worker that fetches main-branch commits and merged PRs with their original commits (this is SquashTrace)
- [ ] **Me:** Handle problems: private repos, renamed repos, empty repos, GitHub limits
- [ ] **Me:** Save reports in the cache and re-fetch only when the repo changes
- [ ] **Me:** Test it on 10 real repos and check speed

## Step 4: The pages (week 2)
- [ ] **Me:** Home page with one box: paste a repo link
- [ ] **Me:** Report page: headline "at least X% declared", evidence list with links, Patterns section, "Questions to ask" panel
- [ ] **Me:** About page (how it works, limits), works on phones too
- [ ] **You:** Look at it and tell me what feels off

## Step 5: Go live (week 2)
- [ ] **You:** Run one command I give you and click "Allow" to connect your laptop to Cloudflare
- [ ] **Me:** Deploy. The site is live at https://provably.pages.dev (Cloudflare Pages; it started as a Worker and moved, see "Moving to Pages" in docs/OWNER-SETUP.md)

## Step 6: Check it's right (week 3)
- [ ] **Me:** Old repos (before mid-2021, before AI coding tools) must all show 0%
- [ ] **Me:** Repos known to use AI must show evidence
- [ ] **People:** Show it to 5 people; fix wording until nobody misreads it

## Step 7: Badge and launch (week 3–4)
- [ ] **Me:** README badge (`provably · 40% AI-declared`) and a small GitHub Action to update it
- [ ] **Me:** Simple abuse limits and a privacy note
- [ ] **Me:** README with screenshots
- [ ] **Me:** Draft launch posts (Show HN, Reddit, X/Bluesky)
- [ ] **You / People:** Post them and reply to comments

## Step 8: Ads (only when you have steady visitors)
- [ ] **You:** Buy a real domain, e.g. `provably.dev` (about $10–15/year; Cloudflare sells domains at cost). Google AdSense won't approve a `pages.dev` address.
- [ ] **Me:** Connect the domain, add About/Privacy/Contact pages AdSense expects, add `ads.txt`
- [ ] **You:** Apply to AdSense (needs your identity and payment details)
- [ ] **Me:** Place ads where they don't sit next to the score (ads beside a trust score look bad)

## Free-plan limits (Cloudflare Workers/Pages Free)
- 100,000 Pages Function requests per day (pages themselves are unlimited)
- 10 ms of computer time per request (waiting for GitHub doesn't count)
- 50 outside requests per visit (a scan must stay under 50 calls to GitHub)
- Cache: 100,000 reads and 1,000 new saves per day, so up to ~1,000 *new* repo scans a day
1,000 users is well inside all of these.
