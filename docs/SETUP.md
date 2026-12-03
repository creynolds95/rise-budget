# Setting up your own Reserve

Reserve is single-user: each person runs their own copy on their own Cloudflare account, with
their own SimpleFIN subscription. Nothing is shared with the original deployment.

Cost: SimpleFIN Bridge is ~$15/yr. Cloudflare Workers, D1 and R2 fit the free tier at
personal-use volume, but **R2 asks for a payment method on file** before it can be enabled.

## Quick setup (one command)

You need Node 22+, pnpm (`corepack enable`), git, a Cloudflare account with R2 turned on, and
(optionally, for bank sync) a SimpleFIN setup token.

```sh
git clone <your fork> rise && cd rise
pnpm install
pnpm rise:setup              # add --dry-run first to see every step without changing anything
```

It signs you in to Cloudflare, creates the database and backup bucket, deploys, sets the
secrets, creates your account and prints a passkey link (open it on your phone within 10
minutes), then offers to connect SimpleFIN. Your real ids go in `apps/api/wrangler.local.toml`,
which git ignores; the tracked `wrangler.toml` keeps its placeholders, so your fork can stay public.

- **Link expired before you used it?** `pnpm rise:setup --new-link`.
- **Updating later:** press **Sync fork** on your fork's GitHub page, then `git pull` and
  `pnpm rise:update` (build, migrate, deploy with your local config). Deploying from GitHub
  Actions (below) makes Sync fork the whole update.
- **Is it all working?** Settings → Health lists the app version, bank connection, accounts,
  backup and database use, each with what to do when it isn't fine.
- **Safe to re-run:** each step skips what exists. It refuses to touch a Reserve that already
  has a signed-in user, so it can't disturb an install in use.

The numbered steps below are the same thing done by hand.

## 0. What you need

- Node 22+, pnpm (`corepack enable`), git
- A Cloudflare account
- A SimpleFIN Bridge account: <https://beta-bridge.simplefin.org>

```sh
git clone <your fork> rise && cd rise
pnpm install
cd apps/api
npx wrangler login
```

All commands below run from `apps/api` unless noted.

## 1. Create the database and backup bucket

```sh
npx wrangler d1 create rise
npx wrangler r2 bucket create rise-backups   # enable R2 in the dashboard first; retry once if it errors
```

`d1 create` prints a `database_id`. Put it in `wrangler.toml`.

## 2. Point the config at your domain

`apps/api/wrangler.toml` ships with placeholders (`00000000-…` and `rise.example.workers.dev`).
Replace them locally:

| Field | Set to |
|---|---|
| `database_id` | the id from step 1 |
| `RP_ID` | your Worker's host, e.g. `rise.<your-subdomain>.workers.dev` |
| `RP_ORIGIN` | `https://` + the same host |

The deploy workflow names the Worker after the first label of `RISE_HOST`, so the host decides the Worker name. Your workers.dev subdomain is shown in the Cloudflare dashboard under Workers & Pages.
Passkeys only work on the exact domain in `RP_ID`; get this wrong and sign-in fails.

If your fork is public, don't commit these values. Deploy from GitHub Actions instead (below),
which fills them in from secrets at deploy time.

## 3. Secrets

```sh
openssl rand -hex 32 | npx wrangler secret put JWT_SECRET    # keep a copy for step 5
openssl rand -base64 32 | npx wrangler secret put TOTP_KEY
echo -n you@example.com | npx wrangler secret put SIMPLEFIN_OWNER_EMAIL
```

`SIMPLEFIN_OWNER_EMAIL` must match the email you seed in step 5. If it's missing or
different, the scheduled sync silently does nothing.

Simplest way to keep `JWT_SECRET` for step 5: generate it into a shell variable first
(`JWT_SECRET=$(openssl rand -hex 32)`), then `printf '%s' "$JWT_SECRET" | npx wrangler secret put JWT_SECRET`.

Optional: `ANTHROPIC_API_KEY` turns on the Monthly report's written summary; see [ANTHROPIC-KEY.md](ANTHROPIC-KEY.md).

## 4. Build and deploy

From the repo root:

```sh
pnpm --filter @rise/web build
pnpm --filter @rise/api migrate:remote
pnpm --filter @rise/api run deploy     # `run` matters: plain `deploy` is a pnpm built-in
```

The cron schedule (sync on the hours you choose, nightly housekeeping) deploys with it. The nightly backup is
the `backup` GitHub workflow; it uses the same repo secrets, so it needs nothing extra.

## 5. Create your user and passkey

There is no sign-up page. On **your own machine** (never in CI; the link is a live login):

```sh
JWT_SECRET=<the value from step 3> pnpm seed:user \
  --email you@example.com --name "Your Name" \
  --remote --origin https://<your RP_ID>
```

It prints a link valid for 10 minutes. Open it on your phone and register Face ID / Touch ID.
Whoever opens it first owns the account.

New users start in `America/Chicago`. Change the timezone in Settings if needed.

## 6. Connect SimpleFIN

1. In SimpleFIN Bridge, connect your banks, then create a new app connection and copy its
   setup token.
2. From `apps/api`:

   ```sh
   pnpm simplefin:claim --yes      # paste the setup token when asked
   ```

   This exchanges the single-use token for an access URL and saves it straight into the
   `SIMPLEFIN_ACCESS_URL` Worker secret. The URL is never printed. If the claim fails, make a
   new token; a token is burned once claimed or opened in a browser.
3. In Reserve: Accounts → **Sync**. Accounts appear on first sync. Check each account's kind
   (loans are not always detected; set Account → Kind → Loan by hand).

Notes:

- SimpleFIN refreshes each bank about once a day. "Nothing new" right after a sync is
  normal.
- History depth varies by bank (often ~90 days on first connect).
- If a bank shows "Auth required", re-link it inside SimpleFIN Bridge, not in Reserve.

## 7. A second person (partner, same account)

1. You: Settings → Backup sign-in → set up an authenticator app (or recovery codes).
2. Them, on their phone: Login → "Use an authenticator code" → sign in.
3. Them: Settings → Passkeys → "Add a passkey on this device".

## Optional: let Claude review your activity on request

One-time, about two minutes. After this, asking Claude "review the last week" reads the log
directly (no export).

1. In Reserve: Settings › Your data › Claude › turn it on. Confirm with your passkey and copy the
   link (shown once; turning it on again replaces it).
2. In claude.ai: Settings › Connectors › Add custom connector. Name it `Reserve`, paste the link
   as the URL, leave sign-in empty (the link is the secret), Add.
3. Allow it where you want it: in a chat or project, open the connectors menu and switch Reserve
   on. A project's threads can use it once it is enabled in that project; a cloud coding
   session only sees connectors enabled for that session.
4. Ask: "Review my Reserve activity for the last 7 days." Claude calls `review_activity`
   (summary); say "go into detail" for every edit and sync decision.

The connector is read-only and redacted (no names, merchants, notes or account numbers).
Turn it off any time in Settings, which deletes the link.

## Optional: deploy from GitHub Actions

`ci.yml` + `deploy.yml` deploy on every push to `main`. Add these repo secrets
(Settings → Secrets and variables → Actions):

| Secret | Value |
|---|---|
| `CLOUDFLARE_ACCOUNT_ID` | from the Cloudflare dashboard |
| `CLOUDFLARE_API_TOKEN` | permissions: Workers Scripts, D1, Workers R2 Storage (all Edit) |
| `D1_DATABASE_ID` | the id from step 1 |
| `RISE_HOST` | your Worker's host, e.g. `rise.<your-subdomain>.workers.dev` |

The deploy job swaps the last two into `wrangler.toml` and GitHub masks them in logs.
Actions on a private repo use paid minutes once the free allowance runs out.

### Your own name and icon (optional)

By default the app is "Reserve" with a neutral crest. To put your name and initial on the installed
app (home-screen name, icons, favicon, boot and welcome screens), set two repository **variables**
(Settings → Secrets and variables → Actions → Variables, not secrets):

| Variable | Example |
|---|---|
| `APP_NAME` | `Acme Reserve` |
| `APP_INITIAL` | `A` (optional; defaults to the first letter of the name) |
| `APP_EST` | `2022` (optional; shows "Est. 2022" under the name on the boot and welcome screens) |

The build generates the icons from them into a git-ignored folder, so nothing personal is committed.
For a local build, set the same two as environment variables before `pnpm --filter @rise/web build`.
iOS caches home-screen icons: remove the app from the Home Screen and add it again to see a new one.
The welcome screen's Name field in Settings still overrides the name.

Never create your user (step 5) from Actions: in a public repo the log would expose your
passkey-registration link.

## Local development

```sh
cp apps/api/.dev.vars.example apps/api/.dev.vars
pnpm --filter @rise/api migrate:local
pnpm dev
```

`.dev.vars` uses the built-in mock bank data (`SIMPLEFIN_MOCK=1`). Remove that line before
running `pnpm test`, or two sync tests fail.
