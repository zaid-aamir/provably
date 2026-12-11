# redirect-old

Everything here is deployed to the **old** Cloudflare Pages project `provably`, so old links and README badges
keep working: every address on https://provably.pages.dev is sent (301, permanent) to the same path on
https://merovi.pages.dev. For example `/facebook/react` and `/badge/facebook/react` both land on Merovi.

The only file that matters is `_redirects`. Deploy it once (docs/OWNER-SETUP.md, "Moving to Merovi", step 8):

```
npx wrangler pages deploy redirect-old --project-name provably --branch main
```

Do not add anything else to this folder: it is not part of the Merovi site, and `npm run deploy` never uploads it.
