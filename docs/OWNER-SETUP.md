# Owner setup: from zero to a live Byline site

This guide is for you, the site owner. It walks you through every step that only you can do:
making accounts, making a GitHub token, and putting the site online.

Work through it top to bottom. Each part is short. Commands go in a terminal (PowerShell is fine)
opened in the project folder:

```
C:\Users\zaida\Desktop\College\Byline\byline
```

## What costs money: nothing on this path

- The Cloudflare **Free** plan needs no credit card. Do not add one.
- Free limits are 100,000 Worker requests a day and 1,000 cache (KV) writes a day.
  If the site ever goes over, requests start failing for the rest of the day. You are not billed.
- The GitHub token is free.
- Nothing in this guide asks you to buy anything. If a screen asks for payment, stop: you took a wrong turn.

## Rules for the token (read once)

- The token is like a password. Treat it like one.
- Never commit it to git. Never paste it into a chat (including with Claude). Never put it in a screenshot.
- It only ever goes in two places: the `.dev.vars` file on your laptop, and Cloudflare (step 6).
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

This token lets Byline read public repos on GitHub. It cannot change anything.

1. Sign in at https://github.com
2. Click your **profile picture** (top right), then **Settings**.
3. In the left sidebar, scroll to the bottom and click **Developer settings**.
4. Click **Personal access tokens**, then **Fine-grained tokens**.
5. Click **Generate new token**. GitHub may ask for your password or a 2FA code.
6. Fill in the form:
   - **Token name**: `byline-read-only`
   - **Description**: `Byline: read public repos`
   - **Resource owner**: your own account.
   - **Expiration**: pick **30 days** or **60 days**. Short is safer. (Step "Renewing the token" below shows how to swap in a new one.)
   - **Repository access**: choose **Public repositories**. This gives read-only access to public repos.
   - **Permissions**: do not add any. Leave everything as it is.
7. Click **Generate token** at the bottom.
8. Copy the token now (it starts with `github_pat_`). GitHub only shows it once.
   Keep this page open until you have finished step 3 and step 6.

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

> Why not `npm run dev`? That command uses `wrangler dev`, which needs a program called `workerd.exe`.
> Windows Smart App Control blocks it on this PC. Use `npm run dev:node` (real GitHub, needs the token)
> or `npm run dev:demo` (example data, no token). They run the same Worker code.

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

Byline stores finished scans in a small Cloudflare database called KV, so the same repo is not scanned twice.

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

## Step 6. Give the token to Cloudflare

1. Run:

   ```
   npx wrangler secret put GITHUB_TOKEN
   ```

2. If it asks whether to create a new Worker called `byline`, answer **Yes** (`y`).
3. When it says **Enter a secret value**, paste the token and press Enter.
   The token may not show on screen while you paste. That is normal.
4. It should say the secret was uploaded.

Now you can close the GitHub token page. The token lives in `.dev.vars` and in Cloudflare only.

## Step 7. Put the site online

1. Run:

   ```
   npm run deploy
   ```

   This checks the code (typecheck and tests), builds the site, and then uploads it. It takes a minute or two.
2. If Wrangler asks you to pick a **workers.dev subdomain**, type a name you like (for example your
   username) and press Enter. You only do this once per account.
3. At the end it prints your site address, like:

   ```
   https://byline.<your-subdomain>.workers.dev
   ```

4. Open that address. Paste a public repo (for example `facebook/react`) into the box and press Enter.

To update the live site later, run `npm run deploy` again.

## Step 8. If deploy complains about "ratelimits"

`wrangler.jsonc` has two per-visitor limits (`SCAN_LIMITER` and `SCAN_MISS_LIMITER`). They should work on
the Free plan. If `npm run deploy` fails with an error that mentions `ratelimits`, `rate limiting`, or
`namespace_id`:

1. First try changing the two numbers `"1001"` and `"1002"` to other numbers, for example `"4801"` and `"4802"`.
   (They only need to be unique within your Cloudflare account.) Run `npm run deploy` again.
2. If it still fails, remove the limits. In `wrangler.jsonc`, delete this whole block,
   including the comment lines just above it:

   ```
   "ratelimits": [
     { "name": "SCAN_LIMITER", "namespace_id": "1001", "simple": { "limit": 10, "period": 60 } },
     { "name": "SCAN_MISS_LIMITER", "namespace_id": "1002", "simple": { "limit": 3, "period": 60 } }
   ]
   ```

3. Then remove the comma at the end of the `kv_namespaces` line just above (the `],` becomes `]`).
4. Run `npm run deploy` again.

The site still works without these limits. The only difference: one busy visitor could use up the
GitHub token's hourly allowance faster. Byline then shows a "try again in a few minutes" message.

## Step 9. Reminder: `wrangler dev` does not run on this PC

Windows Smart App Control blocks `workerd.exe`, which `npm run dev` needs. Do not try to turn
Smart App Control off for this. Use these instead:

- `npm run dev:node`: the real site with real GitHub scans (needs `.dev.vars` from step 3).
- `npm run dev:demo`: the real site with example repos only (no token needed).

Both open at http://127.0.0.1:8787. Press `Ctrl+C` to stop.

`npm run deploy` does not need `workerd.exe`, so deploying works fine.

---

## Renewing the token

When the token expires, scans show "This Byline server isn't set up yet". To fix it:

1. Make a new token (step 2). You can also click **Regenerate token** on the old one at
   GitHub > Settings > Developer settings > Personal access tokens > Fine-grained tokens.
2. Put the new token in `.dev.vars` (step 3, points 2 to 4).
3. Run `npx wrangler secret put GITHUB_TOKEN` and paste the new token (step 6).
   No redeploy is needed.

If you ever think the token leaked, delete it on that same GitHub page right away, then make a new one.

## Troubleshooting

**"This Byline server isn't set up yet: it has no working GitHub token."**
- Locally: `.dev.vars` is missing, the line is not exactly `GITHUB_TOKEN=...`, or the token is wrong or expired.
  Check the file, then stop and restart `npm run dev:node`.
- Online: the secret was not set, or the token expired. Redo step 6.

**"Not available in demo mode" when you open a real repo**
- You started `npm run dev:demo`. Stop it and run `npm run dev:node` instead.

**"Port 8787 is busy."**
- Another server is still running. Close the other terminal window, or press `Ctrl+C` in it.
  Then start again.

**"Byline has used up its GitHub allowance for now."**
- The token can make about 5,000 GitHub "points" an hour, and a fresh scan uses about 30 to 40.
  Wait the number of minutes shown. Cached repos still load.

**"You're scanning a lot of repos quickly."**
- This is Byline's own per-visitor limit. Wait about a minute.

**"We couldn't find a public repo called ..."**
- The repo does not exist, is private, or is misspelled. Byline only reads public repos.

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

**Deploy asks to register a workers.dev subdomain and the name is taken**
- Try another name. It only has to be unique on Cloudflare.
