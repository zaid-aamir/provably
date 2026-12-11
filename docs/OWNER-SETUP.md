# Owner setup: from zero to a live Merovi site

This guide is for you, the site owner. It walks you through every step that only you can do:
making accounts, making a GitHub token, and putting the site online.

Work through it top to bottom. Each part is short. Commands go in a terminal (PowerShell is fine)
opened in the project folder:

```
C:\Users\zaida\Desktop\College\Byline\byline
```

(The folder keeps its old name. That is fine: renaming it is optional and changes nothing online.)

> **Already live under the old name?** Go straight to [Moving to Merovi](#moving-to-merovi-one-time) below.
> Steps 0 to 9 are for setting the site up from zero.

## What costs money: nothing on this path

- The Cloudflare **Free** plan needs no credit card. Do not add one.
- Free limits are 100,000 server-function requests a day (scans and badges; ordinary page visits are free
  and unlimited) and 1,000 cache (KV) writes a day.
  If the site ever goes over, requests start failing for the rest of the day. You are not billed.
- The GitHub token is free.
- Nothing in this guide asks you to buy anything. If a screen asks for payment, stop: you took a wrong turn.

## Rules for the token (read once)

- The token is like a password. Treat it like one.
- Never commit it to git. Never paste it into a chat (including with Claude). Never put it in a screenshot.
- It only ever goes in two places: the `.dev.vars` file on your laptop, and Cloudflare (step 7).
- `.dev.vars` is already in `.gitignore`, so git will not pick it up.

---

## Step 0. Install the project (first time only)

1. Check Node.js: run `node --version`. You need version 22.22.2 or newer.
2. In the project folder, run:

   ```
   npm ci
   ```

3. Optional: try the site with no token at all:

   ```
   npm run dev:demo
   ```

   Open http://127.0.0.1:8787/example-org/widget in your browser. Press `Ctrl+C` in the terminal to stop.

## Step 1. Create a free Cloudflare account

1. Go to https://dash.cloudflare.com/sign-up
2. Enter your email and a password. Click **Sign up**.
3. Open the email from Cloudflare and click the link to verify your address.
4. If Cloudflare asks what you want to do first, you can skip it. You do not need to add a website or domain.
5. If it offers paid plans, pick **Free**. Do not enter a card.

## Step 2. Create a read-only GitHub token

This token lets Merovi read public repos on GitHub. It cannot change anything.

1. Sign in at https://github.com
2. Click your **profile picture** (top right), then **Settings**.
3. In the left sidebar, scroll to the bottom and click **Developer settings**.
4. Click **Personal access tokens**, then **Fine-grained tokens**.
5. Click **Generate new token**. GitHub may ask for your password or a 2FA code.
6. Fill in the form:
   - **Token name**: `merovi-read-only`
   - **Description**: `Merovi: read public repos`
   - **Resource owner**: your own account.
   - **Expiration**: pick **30 days** or **60 days**. Short is safer. (Step "Renewing the token" below shows how to swap in a new one.)
   - **Repository access**: choose **Public repositories**. This gives read-only access to public repos.
   - **Permissions**: do not add any. Leave everything as it is.
7. Click **Generate token** at the bottom.
8. Copy the token now (it starts with `github_pat_`). GitHub only shows it once.
   Keep this page open until you have finished step 3 and step 7.

## Step 3. Put the token on your laptop and try a real scan

1. In the project folder, make your own copy of the example file:

   ```
   Copy-Item .dev.vars.example .dev.vars
   ```

2. Open it in Notepad:

   ```
   notepad .dev.vars
   ```

3. Find the line `GITHUB_TOKEN=`. Paste your token right after the `=`, with no spaces and no quotes:

   ```
   GITHUB_TOKEN=github_pat_xxxxxxxx
   ```

4. Save the file (`Ctrl+S`) and close Notepad.
5. Start the local server:

   ```
   npm run dev:node
   ```

   The terminal should say `GITHUB_TOKEN loaded from .dev.vars (value not shown)`.
6. Open http://127.0.0.1:8787/facebook/react in your browser. After a few seconds you should see a real report.
7. Press `Ctrl+C` in the terminal to stop the server.

> Why not `npm run dev`? That command uses `wrangler pages dev`, which needs a program called `workerd.exe`.
> Windows Smart App Control blocks it on this PC. Use `npm run dev:node` (real GitHub, needs the token)
> or `npm run dev:demo` (example data, no token). They run the same server code.

## Step 4. Log Wrangler in to Cloudflare

Wrangler is Cloudflare's command-line tool. It is already installed in the project.

1. Run:

   ```
   npx wrangler login
   ```

2. Your browser opens a Cloudflare page. Sign in if asked.
3. Click **Allow**.
4. Go back to the terminal. It should say you are logged in.
5. Optional check: `npx wrangler whoami` shows your email and account.

## Step 5. Create the cache (KV namespace)

Merovi stores finished scans in a small Cloudflare database called KV, so the same repo is not scanned twice.

1. Run:

   ```
   npx wrangler kv namespace create merovi-reports
   ```

2. If Wrangler asks **"Would you like Wrangler to add it on your behalf?"**, answer **No** (type `n`, press Enter).
   The project's config already has a `REPORTS` entry; you will just fill in its id.
3. The output shows an `id`: a long string of 32 letters and numbers. Copy it.
4. Open `wrangler.jsonc` in the project folder (Notepad or VS Code).
5. Find this line:

   ```
   { "binding": "REPORTS", "id": "00000000000000000000000000000000" }
   ```

6. Replace the zeros with your id. Keep the quotes. For example:

   ```
   { "binding": "REPORTS", "id": "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4" }
   ```

7. Save the file. This id is not a secret, so it is fine to commit it.

## Step 6. Put the site online (first deploy)

The site runs on **Cloudflare Pages** in a project called `merovi`. Its free address is
https://merovi.pages.dev

1. Run:

   ```
   npm run deploy
   ```

   This checks the code (typecheck and tests), builds the site, and uploads it. It takes a minute or two.
2. The first time, Wrangler says the project `merovi` does not exist yet. Choose **Create a new project**
   (press Enter).
3. If it asks for the **production branch**, type `main` and press Enter.
4. At the end it prints an address with a random code in front, like `https://a1b2c3d4.merovi.pages.dev`.
   That is this exact upload. The main address is https://merovi.pages.dev (it can take a minute or two
   to start working the very first time).

Scans will not work yet: the site has no GitHub token. That is the next step.

## Step 7. Give the token to Cloudflare

1. Run:

   ```
   npx wrangler pages secret put GITHUB_TOKEN --project-name merovi
   ```

2. When it says **Enter a secret value**, paste the token and press Enter.
   The token may not show on screen while you paste. That is normal.
3. It should say the secret was uploaded.

Now you can close the GitHub token page. The token lives in `.dev.vars` and in Cloudflare only.

## Step 8. Deploy again and try it

1. Run `npm run deploy` again (a new upload picks up the token).
2. Open https://merovi.pages.dev, paste `facebook/react` into the box and press Enter.
   After a few seconds you should see a real report.

To update the live site later, run `npm run deploy` again.

**About the per-visitor scan limits.** Cloudflare Pages does not support the "Rate Limiting" feature
that the old Worker setup used, so it is no longer in `wrangler.jsonc`. You do not need to do anything:
the site uses its built-in fallback with the same numbers (10 scans a minute per visitor, 3 of them fresh).
It is a bit less exact, because each Cloudflare server counts on its own. The worst case: one busy visitor
uses up the GitHub token's hourly allowance faster, and Merovi then shows a "try again in a few minutes"
message.

## Step 9. Reminder: `wrangler pages dev` does not run on this PC

Windows Smart App Control blocks `workerd.exe`, which `npm run dev` (`wrangler pages dev`) needs.
Do not try to turn Smart App Control off for this. Use these instead:

- `npm run dev:node`: the real site with real GitHub scans (needs `.dev.vars` from step 3).
- `npm run dev:demo`: the real site with example repos only (no token needed).

Both open at http://127.0.0.1:8787. Press `Ctrl+C` to stop.

`npm run deploy` does not need `workerd.exe`, so deploying works fine.

---

## Moving to Merovi (one time)

The site used to have a different name and address. These steps move it to its new name, Merovi, at
https://merovi.pages.dev, and keep the old address working by sending visitors on to the new one.
Do them in this order, in a terminal opened in the project folder. You only do them once.

1. **Rename the GitHub repo.** Open the repo on GitHub, click **Settings**, and under **General**, in
   **Repository name**, type `merovi` and click **Rename**. GitHub forwards the old address, so nothing breaks.
   Then point your local copy at the new address:

   ```
   git remote set-url origin https://github.com/zaid-aamir/merovi.git
   ```

2. **Storage and database (already done).** You already made the new cache `merovi-reports` and the new
   database `merovi-records`. Their ids are already in `wrangler.jsonc`. Nothing to do here.
3. **Create the database tables**, if you have not done it yet. Run this and answer `y`:

   ```
   npx wrangler d1 migrations apply merovi-records --remote
   ```

4. **Create the new Pages project:**

   ```
   npx wrangler pages project create merovi --production-branch main
   ```

5. **Give the new project the GitHub token.** Run this, then paste the same token you use now when it
   asks. It does not show on screen while you paste; that is normal. Never paste the token into a chat.

   ```
   npx wrangler pages secret put GITHUB_TOKEN --project-name merovi
   ```

6. **Deploy the site:**

   ```
   npm run deploy
   ```

7. **Check it.** Open https://merovi.pages.dev. The page title and logo should say Merovi. Scan a repo
   you have not scanned before and wait for the report. Then check that the scan was recorded, with the
   command from step 3 of [Learning from real scans](#learning-from-real-scans-optional-free):

   ```
   npx wrangler d1 execute merovi-records --remote --command "SELECT repo, scanned_at, depth FROM scan_records ORDER BY rowid DESC LIMIT 5"
   ```

   Your repo should be listed.
8. **Send the old address to the new one.** This uploads the small `redirect-old` folder to the old
   Pages project, so old links and README badges land on Merovi:

   ```
   npx wrangler pages deploy redirect-old --project-name provably --branch main
   ```

9. **Delete the old, empty storage.** Only after step 7 works. Deleting is permanent, but these hold
   nothing. Run each one and confirm when asked:

   ```
   npx wrangler d1 delete provably-records
   ```

   ```
   npx wrangler kv namespace delete --namespace-id cb9b8b0276f746bc88130c9dece46d2a
   ```

10. **Tell Google about the site.**
    1. Open Google Search Console (https://search.google.com/search-console), sign in, and click
       **Add property**.
    2. Choose **URL prefix** and type `https://merovi.pages.dev/`. Click **Continue**.
    3. Under **Other verification methods**, open **HTML tag** and copy the code inside `content="…"`.
    4. Open `src/web/index.html`. Find the line
       `<!-- <meta name="google-site-verification" content="PASTE-CODE-HERE"> -->`.
       Replace `PASTE-CODE-HERE` with your code, and remove the `<!-- ` at the start and ` -->` at the end.
       Save.
    5. Run `npm run deploy`, wait a minute, then click **Verify** in Search Console.
    6. In Search Console, open **Sitemaps** (left side), type `sitemap.xml` and click **Submit**.
    7. Optional: open Bing Webmaster Tools (https://www.bing.com/webmasters) and choose
       **Import from Google Search Console**, so Bing lists the site too.

    It can take a few days to a few weeks before searching "Merovi" shows the site. Report pages
    (`/owner/repo`) are kept out of Google on purpose; the home, About and Privacy pages are listed.

---

## The old Worker (if it is still there)

Before Pages, the site ran as a Cloudflare **Worker** called `byline`. If it still shows up, delete it:

1. Go to https://dash.cloudflare.com and open **Workers & Pages** (left sidebar, under Compute).
2. Click the Worker called **byline** (not a Pages project).
3. Open **Settings**, scroll to the bottom and click **Delete**. Type the name to confirm.

This removes the old addresses (`byline.byline-check.workers.dev` and `byline.zaid-aamir1122.workers.dev`).

---

## Renewing the token

When the token expires, scans show "This Merovi server isn't set up yet". To fix it:

1. Make a new token (step 2). You can also click **Regenerate token** on the old one at
   GitHub > Settings > Developer settings > Personal access tokens > Fine-grained tokens.
2. Put the new token in `.dev.vars` (step 3, points 2 to 4).
3. Run `npx wrangler pages secret put GITHUB_TOKEN --project-name merovi` and paste the new token (step 7).
4. Run `npm run deploy` again: Pages only uses a new secret after a new deploy.

If you ever think the token leaked, delete it on that same GitHub page right away, then make a new one.

## Learning from real scans (optional, free)

The site can keep a small anonymous summary of each public repo scanned fresh, and the answers people
give to "Is this right?", to improve accuracy later. Nothing about visitors is stored. It uses
Cloudflare D1 (free: 500 MB per database, 100,000 writes a day).

The database `merovi-records` already exists and its id is in `wrangler.jsonc`, so it is switched on.

1. Create the tables (once): `npx wrangler d1 migrations apply merovi-records --remote` (answer yes).
2. Deploy: `npm run deploy`.
3. Check it works: scan a repo you have never scanned on https://merovi.pages.dev, wait for the report,
   then run
   `npx wrangler d1 execute merovi-records --remote --command "SELECT repo, scanned_at, depth FROM scan_records ORDER BY rowid DESC LIMIT 5"`
   Your repo should be listed.

To download everything for training: `npx tsx scripts/records-export.ts` (writes
`.cache/records/records.jsonl` and `.cache/records/feedback.jsonl`, one repo + HEAD once).

## Troubleshooting

**"This Merovi server isn't set up yet: it has no working GitHub token."**
- Locally: `.dev.vars` is missing, the line is not exactly `GITHUB_TOKEN=...`, or the token is wrong or expired.
  Check the file, then stop and restart `npm run dev:node`.
- Online: the secret was not set, or the token expired. Redo step 7, then run `npm run deploy` again.

**"Not available in demo mode" when you open a real repo**
- You started `npm run dev:demo`. Stop it and run `npm run dev:node` instead.

**"Port 8787 is busy."**
- Another server is still running. Close the other terminal window, or press `Ctrl+C` in it.
  Then start again.

**"Merovi has used up its GitHub allowance for now."**
- The token can make about 5,000 GitHub "points" an hour, and a fresh scan uses about 30 to 40.
  Wait the number of minutes shown. Cached repos still load.

**"You're scanning a lot of repos quickly."**
- This is Merovi's own per-visitor limit. Wait about a minute.

**"We couldn't find a public repo called ..."**
- The repo does not exist, is private, or is misspelled. Merovi only reads public repos.

**`npm run deploy` stops before uploading**
- The deploy runs the typecheck and the tests first. If either fails, nothing is uploaded.
  Copy the error message and ask for help (it contains no secrets).

**Deploy error about the KV namespace or `id`**
- The id in `wrangler.jsonc` is still all zeros, or it was pasted wrong. Redo step 5.
  To see your namespaces and their ids: `npx wrangler kv namespace list`.

**"Not logged in" or "Authentication error" from Wrangler**
- Run `npx wrangler login` again (step 4).

**`npx wrangler login` opens no browser**
- Copy the long link it prints in the terminal and paste it into your browser by hand.

**Deploy says the project name `merovi` is taken, or prints an address that does not end in `merovi.pages.dev`**
- Stop and tell Claude (copy the message; it contains no secrets). The name in `wrangler.jsonc` and the
  site address in the docs need to change together.

**The site loads but every scan says the server is not set up**
- The token was given to the project after the last deploy. Run `npm run deploy` once more.
