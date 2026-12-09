# Provably

Paste a public GitHub repo and get its **AI likelihood**: how likely it is that the repo was built with
substantial AI help, worked out from patterns across hundreds of commits and pull requests, with the reasons
that moved it, plus every piece of proof (AI signatures and declarations), each linked to GitHub.

Live at **https://provably.pages.dev** (Cloudflare Pages, free plan).

Add a badge to your README (replace `owner/repo`):

```md
[![Provably report](https://img.shields.io/endpoint?url=https%3A%2F%2Fprovably.pages.dev%2Fbadge%2Fowner%2Frepo)](https://provably.pages.dev/owner/repo)
```

It shows the AI likelihood, for example `provably · AI likelihood 72%`, and links to the full report.

Work in progress. Start with `CLAUDE.md`, `docs/idea.md` and `docs/plan.md`.

```sh
npm ci
npm test
npm run dev:demo   # local site with example repos, no token needed
```

Deploying and setup steps for the owner: `docs/OWNER-SETUP.md`.
