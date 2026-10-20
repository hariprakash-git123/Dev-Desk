# DevDesk — Phase 0 architecture plan

Status: **approved**. Phases 1 and 2 are built; see the README for what works today.

## 1. The system in plain language

DevDesk has four moving parts:

| Part          | What it is                           | Job                                                                                              |
| ------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------ |
| `apps/web`    | React + TypeScript + Vite + Tailwind | What you see. Holds no secrets. Talks only to our API.                                           |
| `apps/api`    | Node.js + Express + TypeScript       | The gatekeeper. Checks who you are, checks you own what you ask for, talks to GitHub and Claude. |
| `apps/worker` | Node.js script                       | Runs website health checks on a schedule.                                                        |
| PostgreSQL    | Database (Prisma ORM)                | Stores everything.                                                                               |

Shared code lives in packages:

| Package               | Contents                                                                         |
| --------------------- | -------------------------------------------------------------------------------- |
| `packages/database`   | Prisma schema, migrations, client, seed script                                   |
| `packages/shared`     | Zod schemas and TypeScript types used by both web and API                        |
| `packages/monitoring` | The health-check and SSRF-guard logic, used by both API ("Check now") and worker |

`packages/monitoring` is one addition to the structure in the brief. It exists so the
security-critical URL-checking code is written once and tested once.

```
Browser ──► apps/web (static files)
   │
   └──/api/*──► apps/api ──► PostgreSQL
                   │  ├──► GitHub API
                   │  └──► Claude API (Phase 6)
                   ▲
apps/worker ───────┘ (or a scheduled trigger, see section 7)
```

## 2. Sign-in and authorization

**Sign-in: GitHub only, through a GitHub App.** There are no passwords in DevDesk.

1. User clicks "Sign in with GitHub". The API redirects to GitHub with a random `state` value and PKCE challenge.
2. GitHub redirects back with a code. The API checks `state`, exchanges the code for a user token, and creates or finds the user.
3. The API creates a session row and sets a cookie containing only a random session ID.
4. Separately, the user installs the DevDesk GitHub App on the repositories they choose. This is how private-repository access is granted, and the user controls the list on GitHub's side.

**GitHub App permissions (read-only):** Metadata, Contents, Issues, Pull requests. Nothing with write access.

**Session cookie:** `HttpOnly`, `Secure`, `SameSite=Lax`, 7-day expiry, rotated on sign-in. Sessions are stored in PostgreSQL so they can be revoked.

**CSRF:** `SameSite=Lax` plus an `Origin` header check on every state-changing request, plus a required custom header (`X-DevDesk-Request`) that a cross-site form cannot send.

**Same-origin deployment:** the frontend host proxies `/api/*` to the API host. The browser therefore sees one origin, which keeps the cookie first-party and avoids CORS entirely.

**Authorization rule:** every database query for user-owned data includes `userId` from the session, never from the request body or URL. A resource owned by someone else returns `404`, not `403`, so IDs cannot be probed. This is enforced in a small data-access layer and proven by cross-user tests.

**Row-level security:** not used in v1. Prisma connects with one database role, so RLS would not add protection without significant extra work. Ownership is enforced in the API and tested.

**Token storage:** GitHub user tokens expire after 8 hours and are refreshed with a refresh token. Both are encrypted with AES-256-GCM before being saved. The encryption key is an environment variable on the API host, never in the database or the repository.

## 3. Database schema

The tables from the brief, with these changes:

| Change                                                                        | Reason                                                 |
| ----------------------------------------------------------------------------- | ------------------------------------------------------ |
| Add `sessions` (id, user_id, expires_at, created_at)                          | Revocable server-side sessions                         |
| Add `github_installations` (id, user_id, installation_id, account_login)      | A GitHub App grants repository access per installation |
| `github_connections` gains `encrypted_refresh_token`, `refresh_expires_at`    | Short-lived tokens need refreshing                     |
| Add `ai_usage` (id, user_id, period_start, report_count)                      | Enforce the per-user AI quota                          |
| Add `webhook_deliveries` (delivery_id unique, received_at) — **Stage 2 only** | Reject replayed webhooks                               |

Unchanged from the brief: `users`, `repositories`, `repository_snapshots`, `activity_events`, `projects`, `tasks`, `monitored_urls`, `health_checks`, `incidents`, `ai_reports`, `notifications`, `audit_logs`.

Key constraints:

- `repositories`: unique on (`user_id`, `github_repo_id`).
- `activity_events`: unique on (`repository_id`, `event_type`, `external_id`) so re-syncing never creates duplicates.
- `monitored_urls`: unique on (`user_id`, `url`).
- `incidents`: at most one open incident per monitored URL.
- Deleting a user cascades to all of their data.
- Indexes on `user_id`, `repository_id`, `created_at`, `checked_at`, and task `status` / `due_at`.

## 4. API endpoints

All under `/api`. All require a session except the ones marked public. All input is validated with Zod.

| Area            | Endpoints                                                                                                                                                                                                                                                     |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Health (public) | `GET /health/live`, `GET /health/ready`                                                                                                                                                                                                                       |
| Auth            | `GET /auth/github/start` (public), `GET /auth/github/callback` (public), `POST /auth/logout`, `GET /me`                                                                                                                                                       |
| Account         | `DELETE /me` (delete account and data), `DELETE /github/connection` (disconnect GitHub)                                                                                                                                                                       |
| GitHub          | `GET /github/available-repos`, `POST /repositories`, `GET /repositories`, `GET /repositories/:id`, `DELETE /repositories/:id`, `GET /repositories/:id/issues`, `GET /repositories/:id/pulls`, `GET /repositories/:id/activity`, `POST /repositories/:id/sync` |
| Projects        | `GET/POST /projects`, `GET/PATCH/DELETE /projects/:id`                                                                                                                                                                                                        |
| Tasks           | `GET/POST /tasks` (filter by project, status, priority, due date, search), `GET/PATCH/DELETE /tasks/:id`                                                                                                                                                      |
| Monitoring      | `GET/POST /monitors`, `GET/PATCH/DELETE /monitors/:id`, `POST /monitors/:id/check`, `GET /monitors/:id/checks`, `GET /monitors/:id/incidents`                                                                                                                 |
| Feed            | `GET /activity` (paginated, filterable), `GET /notifications`, `POST /notifications/:id/read`                                                                                                                                                                 |
| AI              | `POST /ai/reports`, `GET /ai/reports`, `GET /ai/reports/:id`, `GET /ai/usage`                                                                                                                                                                                 |
| Internal        | `POST /internal/monitoring/run` (shared-secret header, not a session)                                                                                                                                                                                         |

## 5. Risks and how each is handled

| Risk                                   | Mitigation                                                                                                                                                                                                                                                                                                                                                                                                           |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **SSRF through the URL monitor**       | Only `http`/`https` on ports 80 and 443. Resolve DNS first, reject if any resolved address is loopback, private, link-local, CGNAT, multicast, reserved, or a cloud metadata address (IPv4 and IPv6). Connect to the exact address that was validated, so DNS cannot change between check and request. Redirects followed manually, at most 3, each one revalidated. 10-second timeout. Response body is not stored. |
| **Monitor used to attack other sites** | 5 URLs per user, minimum interval 5 minutes, global concurrency cap, rate limit on "Check now".                                                                                                                                                                                                                                                                                                                      |
| **GitHub token theft**                 | Tokens never sent to the browser, encrypted at rest, short-lived, redacted from logs. Read-only permissions limit the damage if one leaks.                                                                                                                                                                                                                                                                           |
| **Cross-user data access**             | `userId` from the session in every query; `404` for other users' resources; a dedicated test suite with two users.                                                                                                                                                                                                                                                                                                   |
| **Webhook replay (Stage 2)**           | Verify the HMAC signature against the raw body, store delivery IDs, reject duplicates, process asynchronously. Webhooks are not in Stage 1.                                                                                                                                                                                                                                                                          |
| **AI cost**                            | On demand only. 3 reports per user per day by default, capped input size, capped output tokens, a global on/off switch, enforced on the server.                                                                                                                                                                                                                                                                      |
| **AI inventing events**                | The model receives only records fetched from the database, each with an ID. Its output is validated: every cited ID must exist in the input, or the report is rejected. Missing data is stated as missing.                                                                                                                                                                                                           |
| **Free hosting sleeps**                | See section 7. The UI shows the last successful check time and flags stale data.                                                                                                                                                                                                                                                                                                                                     |
| **Secrets in Git**                     | `.env` ignored, `.env.example` committed with placeholders only, secret scanning in CI.                                                                                                                                                                                                                                                                                                                              |

## 6. MVP and acceptance tests

Version 1 ships three working features — GitHub repository tracking, projects and tasks, website monitoring — followed by AI briefings.

| Phase                   | Acceptance test                                                                                                                                                                                                                                                       |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 Scaffold and UI       | `npm install` then `npm run dev` shows the dashboard. `format:check`, `lint`, `typecheck`, `test`, `build` all pass. Mock data is visibly labelled as sample data.                                                                                                    |
| 2 Database and accounts | Migrations apply to an empty database. Automated test: user B gets `404` for every one of user A's resources. Unauthenticated requests get `401`.                                                                                                                     |
| 3 GitHub                | A real GitHub account signs in, installs the app, and sees its real repositories, issues and pull requests. The token is not present in any API response or log line.                                                                                                 |
| 4 Projects and tasks    | A task created in one browser session is present after signing out and back in. Filters and search return correct results.                                                                                                                                            |
| 5 Monitoring            | A real public site is checked and its history shown. `http://localhost`, `http://169.254.169.254`, `http://10.0.0.1`, and a public hostname that redirects to a private address are all rejected. Three consecutive failures open an incident; a success resolves it. |
| 6 AI                    | A report is generated from real data, every claim links to a source record, and the fourth request in a day is refused.                                                                                                                                               |
| 7 Release               | CI is green on a clean push. The deployed app works end to end from a separate browser with a second account. Account deletion removes all rows for that user.                                                                                                        |

## 7. Deployment and its limits

| Piece            | Host                                                        | Limitation                                                                                                                                                        |
| ---------------- | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Frontend         | Vercel Hobby                                                | Personal, non-commercial use only.                                                                                                                                |
| API              | Render Free                                                 | Sleeps after 15 minutes idle; the first request afterwards takes up to about a minute.                                                                            |
| Database         | Supabase Free                                               | Project pauses after a period of inactivity; limited backups.                                                                                                     |
| Scheduled checks | GitHub Actions cron calling `POST /internal/monitoring/run` | Runs at best every 5 minutes and is often delayed. GitHub disables schedules on repositories with no activity for 60 days. Each call also wakes the sleeping API. |

This is suitable for a personal tool and a portfolio preview. It is **not** reliable uptime alerting. `apps/worker` will also run as a normal long-lived process, so moving to a paid always-on host later needs no code changes.

Local development uses Docker Compose for PostgreSQL, with a separate database for tests.

**Update (Phase 7):** a single Oracle Cloud Always Free VM is now the proposed host for everything above, with the worker running as a service instead of a cron trigger. See [deploy-oracle.md](deploy-oracle.md). The table above is kept as the original plan.

## 8. Decisions needing approval

1. Sign-in is GitHub-only through a GitHub App, with read-only permissions.
2. Server-side sessions in PostgreSQL; ownership enforced in the API rather than with RLS.
3. Frontend host proxies `/api/*` so web and API share one origin.
4. Scheduled checks are triggered by GitHub Actions cron on the free tier.
5. Add `packages/monitoring`, and the tables listed in section 3.
6. Default limits: 5 monitored URLs per user, 5-minute minimum interval, 3 AI reports per day.

## 9. Changes made while building Phase 2

- `users.email` is optional. GitHub shares an email only with an extra permission, which DevDesk
  does not request.
- `sessions` stores a SHA-256 hash of the cookie value, never the value itself.
- `project_repositories` links projects to repositories (a project can span several).
- `tasks` references `(project_id, user_id)` together, so the database itself refuses a task that
  points at another user's project, independently of the API check.
- Monitoring, AI and notification tables are created by later migrations, with their phases.

## 10. Changes made while building Phase 3

- Repository access uses the signed-in user's own GitHub token, limited by GitHub to the
  repositories where the app is installed. The app's private key is not needed and not stored.
- Issue and pull request lists are read live from GitHub and cached in memory for 60 seconds.
  Repository counts and recent events are stored on each sync; snapshots older than 90 days are
  deleted.
- Pull request review and check status are not shown. Reading them needs the Checks and Commit
  statuses permissions, which the app does not request.
- A user may track up to 20 repositories.
- "Disconnect GitHub" keeps the account, projects and tasks, because GitHub is also the sign-in
  method: signing in again reconnects the same account.

## 11. Changes made while building Phase 4

- No migration and no new dependency were needed.
- `POST` and `PATCH /api/projects` accept `repositoryIds`. On update the list replaces the
  existing links; leaving it out keeps them. The project, its links, its feed entry and its audit
  entry are saved in one transaction.
- Creating a project, creating a task and completing a task each write an `activity_events` row in
  the same transaction as the change. "Completed" is recorded only when the status actually moves
  to done; the status check is part of the update statement, so repeated or simultaneous requests
  produce one event. Reopening and completing again is a new event.
- `GET /api/activity` gained `kind` and `before`. The cursor is the time and id of the last event
  shown, so events sharing a timestamp are neither skipped nor repeated. Search runs in the browser
  over the events already loaded.
- Feed entries keep their title after the task or project is deleted, but their link then leads to
  a "not found" page.
- Task and project lists are not paginated. That is acceptable for one person's data and is on the
  Phase 7 review list.
- The Today page no longer shows sites. Pull requests cannot raise an alert there yet, because
  review and check status are not read (see section 10).
- The Today page's due panel lists overdue tasks first (longest overdue at the top), then tasks due
  today, then the coming week. Due dates are calendar dates compared in the viewer's own timezone
  and never converted through UTC.

## 12. Changes made while building Phase 5

- One migration adds `monitored_urls`, `health_checks` and `incidents`. No third-party package
  was added: address checks use Node's built-in `net.BlockList`, and requests use `node:http`
  and `node:https` with a pinned DNS lookup.
- `packages/monitoring` holds the address policy, the checker and the scheduler. The API (for
  "Check now" and the scheduler endpoint) and `apps/worker` both use it.
- Due sites are claimed with `UPDATE … FOR UPDATE SKIP LOCKED`, so several runners never check
  the same site twice. Recording a result locks the site's row first, so at most one incident is
  open per site.
- Node's `BlockList` checks an IPv4 address against IPv6 rules in its `::ffff:` form, so the IPv4
  and IPv6 rules are kept in separate lists. Without that, blocking IPv4-mapped IPv6 blocked every
  IPv4 address.
- A site's project link is checked by the API rather than a composite foreign key, because
  deleting the project must keep the site and only clear the link.
- Paused sites are not checked on schedule and never raise a "needs you" item; "Check now" still
  works on them.
- Details for operators, including free-tier limits: [monitoring.md](monitoring.md).

## 13. Changes made while building Phase 6

- One additive migration (`ai_briefings`) creates `ai_reports`, `ai_usage` and `notifications`
  and three enum types. Nothing existing was altered or dropped. The `ai_usage` table planned in
  section 3 had never been created; it now exists as a content-free accounting ledger.
- `AI_PROVIDER` is `off`, `preview` or `anthropic`, defaulting to `off`. Preview is refused in
  production. The real provider is disabled without `ANTHROPIC_API_KEY`, and the key is kept out
  of the configuration object.
- The real provider uses `claude-sonnet-5-5` (ID and prices verified 2026-10-15) with
  `thinking: between_tools`, effort `low`, structured output, no tools and no fallback.
- Facts and source links are built on the server from the user's own rows; private repositories
  appear only as numbered placeholders with counts. Summary sentences are validated against the
  facts they cite before they are stored.
- Limits are enforced under a PostgreSQL transaction lock with worst-case reservations, settled to
  the reported cost afterwards. Unchanged facts reuse the last briefing at no cost.
- Incident notifications are written in the same transaction as the incident, deduplicated by a
  unique `(user_id, dedupe_key)`.
- The last sample data (the Briefing page's) was removed.
- Operator details: [ai-briefings.md](ai-briefings.md).
