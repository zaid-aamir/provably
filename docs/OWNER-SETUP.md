# Owner setup: from zero to a live Provably site

This guide is for you, the site owner. It walks you through every step that only you can do:
making accounts, making a GitHub token, and putting the site online.

Work through it top to bottom. Each part is short. Commands go in a terminal (PowerShell is fine)
opened in the project folder:

```
C:\Users\zaida\Desktop\College\Byline\byline
```

(The folder keeps its old name. That is fine: renaming it is optional and changes nothing online.)

> **Already live on the old Worker address?** Go straight to [Moving to Pages](#moving-to-pages) below.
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

This token lets Provably read public repos on GitHub. It cannot change anything.

1. Sign in at https://github.com
2. Click your **profile picture** (top right), then **Settings**.
3. In the left sidebar, scroll to the bottom and click **Developer settings**.
4. Click **Personal access tokens**, then **Fine-grained tokens**.
5. Click **Generate new token**. GitHub may ask for your password or a 2FA code.
6. Fill in the form:
   - **Token name**: `provably-read-only`
   - **Description**: `Provably: read public repos`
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

Provably stores finished scans in a small Cloudflare database called KV, so the same repo is not scanned twice.

1. Run:

   ```
   npx wrangler kv namespace create REPORTS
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

The site runs on **Cloudflare Pages** in a project called `provably`. Its free address is
https://provably.pages.dev

1. Run:

   ```
   npm run deploy
   ```

   This checks the code (typecheck and tests), builds the site, and uploads it. It takes a minute or two.
2. The first time, Wrangler says the project `provably` does not exist yet. Choose **Create a new project**
   (press Enter).
3. If it asks for the **production branch**, type `main` and press Enter.
4. At the end it prints an address with a random code in front, like `https://a1b2c3d4.provably.pages.dev`.
   That is this exact upload. The main address is https://provably.pages.dev (it can take a minute or two
   to start working the very first time).

Scans will not work yet: the site has no GitHub token. That is the next step.

## Step 7. Give the token to Cloudflare

1. Run:

   ```
   npx wrangler pages secret put GITHUB_TOKEN --project-name provably
   ```

2. When it says **Enter a secret value**, paste the token and press Enter.
   The token may not show on screen while you paste. That is normal.
3. It should say the secret was uploaded.

Now you can close the GitHub token page. The token lives in `.dev.vars` and in Cloudflare only.

## Step 8. Deploy again and try it

1. Run `npm run deploy` again (a new upload picks up the token).
2. Open https://provably.pages.dev, paste `facebook/react` into the box and press Enter.
   After a few seconds you should see a real report.

To update the live site later, run `npm run deploy` again.

**About the per-visitor scan limits.** Cloudflare Pages does not support the "Rate Limiting" feature
that the old Worker setup used, so it is no longer in `wrangler.jsonc`. You do not need to do anything:
the site uses its built-in fallback with the same numbers (10 scans a minute per visitor, 3 of them fresh).
It is a bit less exact, because each Cloudflare server counts on its own. The worst case: one busy visitor
uses up the GitHub token's hourly allowance faster, and Provably then shows a "try again in a few minutes"
message.

## Step 9. Reminder: `wrangler pages dev` does not run on this PC

Windows Smart App Control blocks `workerd.exe`, which `npm run dev` (`wrangler pages dev`) needs.
Do not try to turn Smart App Control off for this. Use these instead:

- `npm run dev:node`: the real site with real GitHub scans (needs `.dev.vars` from step 3).
- `npm run dev:demo`: the real site with example repos only (no token needed).

Both open at http://127.0.0.1:8787. Press `Ctrl+C` to stop.

`npm run deploy` does not need `workerd.exe`, so deploying works fine.

---

## Moving to Pages

Until now the site ran as a Cloudflare **Worker** called `byline`. It now runs on **Cloudflare Pages**
under the new name, at https://provably.pages.dev. The cache (KV) is the same one, so nothing is lost.
Do these steps in order. You only do them once.

1. **Deploy.** In the project folder, run:

   ```
   npm run deploy
   ```

   The first deploy creates the `provably` Pages project. If Wrangler asks, choose **Create a new project**
   and type `main` as the production branch (see step 6 above).
   **If it says the name `provably` is taken, or the address it prints does not end in
   `provably.pages.dev`, stop and tell Claude** (copy the message; it contains no secrets).
2. **Give the token to the new project.** Run this, then paste the token yourself when asked:

   ```
   npx wrangler pages secret put GITHUB_TOKEN --project-name provably
   ```

   Never paste the token into a chat. If you no longer have it, make a new one (step 2) and put it in
   `.dev.vars` too (step 3).
3. **Deploy again and test.** Run `npm run deploy` once more. Then open https://provably.pages.dev,
   paste `facebook/react` into the box and press Enter. You should see a real report.
   Also open https://provably.pages.dev/badge/facebook/react: it should show a short line of text starting
   with `{"schemaVersion":1,"label":"provably"`.
4. **Only after the new site works: delete the old Worker.**
   1. Go to https://dash.cloudflare.com and open **Workers & Pages** (left sidebar, under Compute).
   2. Click the Worker called **byline** (not `provably`).
   3. Open **Settings**, scroll to the bottom and click **Delete**. Type the name to confirm.

   This removes the old addresses (`byline.byline-check.workers.dev` and `byline.zaid-aamir1122.workers.dev`).
   Do **not** delete the KV namespace: the new site uses the same one.

### Optional: rename the GitHub repo to "provably"

Only if you want the repo name to match. GitHub redirects the old address, so nothing breaks.

1. Open https://github.com/zaid-aamir/byline
2. Click **Settings** (top bar of the repo).
3. Under **General**, in **Repository name**, type `provably` and click **Rename**.
4. Point your local copy at the new address. In the project folder, run:

   ```
   git remote set-url origin https://github.com/zaid-aamir/provably.git
   ```

5. Tell Claude, so the site's "GitHub" links and "view the code" links can be updated to the new address.
   (Until then they keep working through GitHub's redirect.)

---

## Renewing the token

When the token expires, scans show "This Provably server isn't set up yet". To fix it:

1. Make a new token (step 2). You can also click **Regenerate token** on the old one at
   GitHub > Settings > Developer settings > Personal access tokens > Fine-grained tokens.
2. Put the new token in `.dev.vars` (step 3, points 2 to 4).
3. Run `npx wrangler pages secret put GITHUB_TOKEN --project-name provably` and paste the new token (step 7).
4. Run `npm run deploy` again: Pages only uses a new secret after a new deploy.

If you ever think the token leaked, delete it on that same GitHub page right away, then make a new one.

## Learning from real scans (optional, free)

The site can keep a small anonymous summary of each public repo scanned fresh, and the answers people
give to "Is this right?", to improve accuracy later. Nothing about visitors is stored. It uses
Cloudflare D1 (free: 500 MB per database, 100,000 writes a day). Until you do these steps, nothing is
recorded and the site works as before.

1. In a terminal in the project folder, create the database:
   `npx wrangler d1 create provably-records`
   It prints a block with `"database_id": "…"`. Copy that id (it is not a secret).
2. Open `wrangler.jsonc`. Find the lines starting `// ,"d1_databases"`. Remove the `// ` at the start
   of those three lines, and replace `PASTE-ID-HERE` with the id from step 1. Save.
3. Create the tables: `npx wrangler d1 migrations apply provably-records --remote` (answer yes).
4. Deploy: `npm run deploy`.
5. Check it works: scan a repo you have never scanned on the site, wait for the report, then run
   `npx wrangler d1 execute provably-records --remote --command "SELECT repo, scanned_at, depth FROM scan_records ORDER BY rowid DESC LIMIT 5"`
   Your repo should be listed.

To download everything for training: `npx tsx scripts/records-export.ts` (writes
`.cache/records/records.jsonl` and `.cache/records/feedback.jsonl`, one repo + HEAD once).

## Troubleshooting

**"This Provably server isn't set up yet: it has no working GitHub token."**
- Locally: `.dev.vars` is missing, the line is not exactly `GITHUB_TOKEN=...`, or the token is wrong or expired.
  Check the file, then stop and restart `npm run dev:node`.
- Online: the secret was not set, or the token expired. Redo step 7, then run `npm run deploy` again.

**"Not available in demo mode" when you open a real repo**
- You started `npm run dev:demo`. Stop it and run `npm run dev:node` instead.

**"Port 8787 is busy."**
- Another server is still running. Close the other terminal window, or press `Ctrl+C` in it.
  Then start again.

**"Provably has used up its GitHub allowance for now."**
- The token can make about 5,000 GitHub "points" an hour, and a fresh scan uses about 30 to 40.
  Wait the number of minutes shown. Cached repos still load.

**"You're scanning a lot of repos quickly."**
- This is Provably's own per-visitor limit. Wait about a minute.

**"We couldn't find a public repo called ..."**
- The repo does not exist, is private, or is misspelled. Provably only reads public repos.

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

**Deploy says the project name `provably` is taken, or prints an address that does not end in `provably.pages.dev`**
- Stop and tell Claude (copy the message; it contains no secrets). The name in `wrangler.jsonc` and the
  site address in the docs need to change together.

**The site loads but every scan says the server is not set up**
- The token was given to the project after the last deploy. Run `npm run deploy` once more.
