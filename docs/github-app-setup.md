# Setting up the GitHub App for local development

DevDesk signs people in through a **GitHub App**. You create the app once under your own GitHub
account; it takes about five minutes. Until you do, DevDesk runs normally but the
"Sign in with GitHub" button stays switched off.

Use a separate GitHub App for production later, with its own secret. Never reuse the development
secret on a public deployment.

## 1. Create the app

1. Open <https://github.com/settings/apps> and choose **New GitHub App**.
2. Fill in the form:

| Field                                                  | Value                                               |
| ------------------------------------------------------ | --------------------------------------------------- |
| GitHub App name                                        | Anything unique, for example `DevDesk-yourname-dev` |
| Homepage URL                                           | `http://localhost:5173`                             |
| Callback URL                                           | `http://localhost:5173/api/auth/github/callback`    |
| Expire user authorization tokens                       | **Checked** (the default)                           |
| Request user authorization (OAuth) during installation | Unchecked                                           |
| Webhook → Active                                       | **Unchecked** (webhooks are a later stage)          |
| Where can this GitHub App be installed?                | Only on this account                                |

3. Under **Repository permissions**, set these four to **Read-only** and leave everything else at
   "No access":
   - Metadata (GitHub selects this for you)
   - Contents
   - Issues
   - Pull requests

   Leave **Account permissions** and **Organization permissions** untouched. DevDesk never needs
   write access.

4. Choose **Create GitHub App**.

## 2. Copy the credentials into `.env`

On the app's settings page:

1. Copy the **Client ID** (it starts with `Iv`).
2. Choose **Generate a new client secret** and copy it straight away. GitHub shows it only once.
3. Open the `.env` file in the project root and fill in:

```
GITHUB_APP_CLIENT_ID=<the client ID>
GITHUB_APP_CLIENT_SECRET=<the client secret>
```

`.env` is ignored by Git. Do not paste the secret anywhere else: not in chat, not in a commit, not
in a screenshot.

## 3. Restart and sign in

```bash
npm run dev
```

Open <http://localhost:5173/settings> and choose **Sign in with GitHub**. GitHub asks you to
authorize the app, then sends you back to DevDesk signed in.

## 4. Choose which repositories DevDesk can read

Signing in proves who you are. Reading repositories is a separate permission that you grant per
repository, by **installing** the app on your account.

1. On your GitHub App's settings page, choose **Install App** in the left menu, then **Install**
   next to your account.
2. Choose **Only select repositories**, pick the ones you want, and confirm. You can pick private
   repositories; DevDesk still only reads them.
3. Back in DevDesk, open **Settings**. The repositories you picked are listed; choose **Track** on
   the ones you want on your dashboard.

To make DevDesk link straight to that GitHub page, add the app's URL name to `.env`. It is the
last part of the app's public address, `https://github.com/apps/<this part>`, and is not a secret:

```
GITHUB_APP_SLUG=devdesk-yourname-dev
```

You can change the selection at any time at <https://github.com/settings/installations>.

## What DevDesk stores

- Your GitHub account id, username and display name.
- An access token and a refresh token, **encrypted** with `TOKEN_ENCRYPTION_KEY` before they reach
  the database. The access token expires after 8 hours.
- For each repository you track: its name, description, visibility and default branch, periodic
  counts (stars, open issues, open pull requests), and the titles and links of recent commits,
  issues and pull requests. No file contents, diffs, or issue and pull request bodies.
- A session record. The browser holds a random session id in an `HttpOnly` cookie; the database
  holds only a hash of it.

Disconnecting GitHub from Settings withdraws the authorization at GitHub and deletes the tokens
and repository data. Deleting your account removes everything. You can also revoke DevDesk at any time from
<https://github.com/settings/apps/authorizations>.

## If sign-in fails

| What you see                                   | Likely cause                                                      |
| ---------------------------------------------- | ----------------------------------------------------------------- |
| Button is greyed out                           | `.env` credentials missing, or the API was not restarted          |
| GitHub says the redirect URI is not associated | Callback URL in the app does not exactly match the value above    |
| "Sign-in did not complete"                     | Wrong client secret, or you waited more than 10 minutes on GitHub |
| "The DevDesk API is not answering"             | The API is not running: start the database, then `npm run dev`    |
