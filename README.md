# Provably

See how much of a public GitHub repo is *declared* AI work, with every claim linked to its proof.

Live at **https://provably.pages.dev** (Cloudflare Pages, free plan).

Add a badge to your README (replace `owner/repo`):

```md
[![Provably report](https://img.shields.io/endpoint?url=https%3A%2F%2Fprovably.pages.dev%2Fbadge%2Fowner%2Frepo)](https://provably.pages.dev/owner/repo)
```

It reads `provably · X% AI-declared`, and the number counts only declared AI use.

Work in progress. Start with `CLAUDE.md`, `docs/idea.md` and `docs/plan.md`.

```sh
npm ci
npm test
npm run dev:demo   # local site with example repos, no token needed
```

Deploying and setup steps for the owner: `docs/OWNER-SETUP.md`.
