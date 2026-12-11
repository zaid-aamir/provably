# Rename progress: Provably → Merovi

Checkpoint for docs/plan/rename-merovi-prompt.md (in the parent folder). Resume from the first step not marked done.

- [x] Step 1 — Renamed all visible text, internal names, `provably.pages.dev`, repo links (`zaid-aamir/merovi`), package/wrangler names and test expectations to Merovi; logo letter P → M (logo, favicon, design.md); trimmed OWNER-SETUP's finished "Moving to Pages" and "rename to provably" sections into a short "old Worker" note.
- [x] Step 2 — D1 `merovi-records` (id 1e013ff7-…) and KV (id 1d89ef62…) in wrangler.jsonc, D1 now on; `provably-records`/`provably-cache` → `merovi-records`/`merovi-cache` everywhere; migration comments; config test checks both ids; OWNER-SETUP D1 section says the database exists; plan.md rename line.
- [x] Step 3 — index.html: new title, description, canonical, Open Graph/Twitter tags, JSON-LD WebApplication, commented Search Console tag; robots.txt with Sitemap; sitemap.xml (/, /about, /privacy); og.png 1200×630 from new scripts/og-image.ts; per-page titles; noindex on report (and not-found) pages, canonical per page (SITE_URL in site.ts); tests updated/added.
- [x] Step 4 — redirect-old/_redirects (301 to merovi.pages.dev/:splat) and README; not deployed.
- [x] Step 5 — OWNER-SETUP: new "Moving to Merovi (one time)" section (10 steps), intro link points to it, "Learning from real scans" uses merovi-records; .gitattributes keeps _redirects and .xml as LF.
- [x] Step 6 — Sweep clean: remaining "provably" only in historical docs, redirect-old/, OWNER-SETUP "Moving to Merovi" steps 8 (deploy redirect to the old project) and 9 (delete commands), and this file.
- [x] Step 7 — typecheck, lint, 815 tests and build pass (fixed a DOM type in scripts/og-image.ts). Local check: titles, wordmark, badge label "merovi", robots.txt, sitemap.xml, og.png load; report page has noindex, home does not; wrangler.jsonc has no provably and the new D1/KV ids.
