# Deploying DevDesk on Render

This puts DevDesk on [Render](https://render.com) using `render.yaml` in the repository root.
Render runs **one web service**: the API, which also serves the built web app. It also runs
**one Postgres database**. Page and API share one address, so the sign-in cookie stays first-party
and no CORS setup is needed.

Website checks run from a scheduled GitHub Action that calls the API every 5 minutes, because
Render's free plan has no background worker.

## What the free plan means

| Limit           | What happens                                                                                                                                             |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sleep when idle | The service sleeps after 15 minutes without traffic. The next visit waits up to about a minute. The website-check schedule wakes it every 5 minutes.     |
| Free database   | **Expires 30 days after creation**, then is deleted unless you upgrade it. Upgrade `devdesk-db` to a paid plan before then if you want to keep the data. |
| No backups      | The free database has no backups. The paid plans do.                                                                                                     |
| Instance hours  | 750 free hours a month per workspace. One service awake all month uses about 744, so do not run a second free service alongside it.                      |

For anything you rely on, use paid plans for both the service and the database.

## 1. Create the Blueprint

1. Sign in at <https://dashboard.render.com> with GitHub, and allow Render to read the
   `Dev-Desk` repository.
2. Choose **New → Blueprint**, pick `hariprakash-git123/Dev-Desk`, branch `main`. Render reads
   `render.yaml` and lists the `devdesk` service and the `devdesk-db` database.
3. Render asks for the secret values:

   | Variable                   | Value now                                                   |
   | -------------------------- | ----------------------------------------------------------- |
   | `TOKEN_ENCRYPTION_KEY`     | **Required.** Generate it with the command below.           |
   | `MONITORING_RUN_SECRET`    | Generate it with the command below. Keep a copy for step 3. |
   | `GITHUB_APP_CLIENT_ID`     | Leave empty for now (step 2).                               |
   | `GITHUB_APP_CLIENT_SECRET` | Leave empty for now.                                        |
   | `GITHUB_APP_SLUG`          | Leave empty for now.                                        |

   ```bash
   # TOKEN_ENCRYPTION_KEY: a new key, never the one from your local .env
   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
   # MONITORING_RUN_SECRET
   node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
   ```

   Keep `TOKEN_ENCRYPTION_KEY` safe. If it changes, everyone has to sign in again.

4. Choose **Apply**. The first build takes a few minutes. Each start applies any new database
   migrations first, then starts the API.
5. Open the service. Its address is shown at the top, for example
   `https://devdesk-xxxx.onrender.com`. Opening it shows DevDesk with sign-in switched off.
   `https://<your address>/api/health/ready` should answer `{"status":"ok"}`.

## 2. Turn on sign-in with GitHub

Create a **separate GitHub App for production**. Follow
[github-app-setup.md](github-app-setup.md), but with your Render address:

| Field        | Value                                             |
| ------------ | ------------------------------------------------- |
| Homepage URL | `https://<your address>`                          |
| Callback URL | `https://<your address>/api/auth/github/callback` |

Then, in Render, open the `devdesk` service → **Environment**, fill in `GITHUB_APP_CLIENT_ID`,
`GITHUB_APP_CLIENT_SECRET` and `GITHUB_APP_SLUG`, and choose **Save, rebuild and deploy**.

## 3. Turn on website checks

In GitHub, open the repository → **Settings → Secrets and variables → Actions**:

1. **Secrets** tab → **New repository secret**: name `MONITORING_RUN_SECRET`, value exactly as
   set on Render.
2. **Variables** tab → **New repository variable**: name `DEVDESK_URL`, value
   `https://<your address>`.

Then open **Actions → Website checks → Run workflow** once to test it. A successful run prints a
summary such as `{"checked":0,...}`. After that it runs every 5 minutes on its own.

Know its limits before relying on it for alerts: GitHub often starts scheduled runs late, and it
pauses them after 60 days without a commit. Sites then show as **stale**, not down. See
[monitoring.md](monitoring.md).

## Updating

Every push to `main` deploys again automatically. Migrations run at start, so a new migration
reaches the database on the next deploy.

## Custom domain

Add the domain under the service's **Settings → Custom Domains**. Then set `WEB_ORIGIN` to
`https://<your domain>`, change the GitHub App's URLs to match, and update the `DEVDESK_URL`
variable. Until `WEB_ORIGIN` is set, the API uses the `onrender.com` address that Render provides.

## When something goes wrong

| Symptom                                              | Cause and fix                                                                                                        |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Deploy fails with `TOKEN_ENCRYPTION_KEY must decode` | The key is not 32 bytes of base64. Generate it again with the command in step 1.                                     |
| Sign-in says the redirect URI is not valid           | The GitHub App's Callback URL must match your address exactly, including `https://` and `/api/auth/github/callback`. |
| Requests fail with `bad_origin`                      | `WEB_ORIGIN` does not match the address in the browser. Remove it, or set it to the address you actually open.       |
| The Action fails with 401                            | The GitHub secret and the Render value of `MONITORING_RUN_SECRET` differ.                                            |
| The Action fails with 404                            | `MONITORING_RUN_SECRET` is not set on Render, so the endpoint is off.                                                |
| Build fails at `prisma` or `vite`                    | The build command must keep `--include=dev`; `NODE_ENV=production` otherwise skips the build tools.                  |
