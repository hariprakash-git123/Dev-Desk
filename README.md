# DevDesk

A developer command center: GitHub activity, your own projects and tasks, and website health
checks in one dashboard, with an optional AI briefing.

## Status

**Phases 1 to 4 of 7 are built.**

| Works now                                                       | Not built yet                            |
| --------------------------------------------------------------- | ---------------------------------------- |
| Sign-in with GitHub, sessions, sign-out, account deletion       | Real health checks (Phase 5)             |
| Choosing repositories; live issues and pull requests            | AI briefings (Phase 6)                   |
| Projects and tasks, saved to the database, with linked repos    | Deployment (Phase 7)                     |
| Activity feed: GitHub events plus projects and tasks you create | Review and check status on pull requests |
| Today page built from your real tasks and pull requests         | End-to-end browser tests (Phase 7)       |
| Tests proving two users cannot reach each other's data          |                                          |

Three things to know:

- **Monitoring and Briefing still show sample data**, and say so in a banner. Every other page
  shows your own data and asks you to sign in first.
- **Sign-in needs a GitHub App that you create.** Follow
  [docs/github-app-setup.md](docs/github-app-setup.md). Until then the sign-in button is switched
  off.
- **DevDesk only reads from GitHub.** It asks for read-only access to metadata, contents, issues
  and pull requests, on the repositories you pick.

The full plan is in [docs/architecture.md](docs/architecture.md).

## Run it locally

You need [Node.js 22](https://nodejs.org) or newer and
[Docker Desktop](https://www.docker.com/products/docker-desktop/) (for the database).

```bash
npm install
```

Create your local settings file, then put a fresh encryption key in it:

```bash
cp .env.example .env
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Paste the printed value after `TOKEN_ENCRYPTION_KEY=` in `.env`. Then start the database, create
its tables, and run the app:

```bash
npm run db:up
npm run db:deploy
npm run dev
```

Open http://localhost:5173. The API runs on port 4000, and the page reaches it through `/api`.

## Commands

| Command                | What it does                                            |
| ---------------------- | ------------------------------------------------------- |
| `npm run dev`          | Start the API and the frontend together                 |
| `npm run dev:web`      | Start only the frontend                                 |
| `npm run dev:api`      | Start only the API                                      |
| `npm run db:up`        | Start the local PostgreSQL container                    |
| `npm run db:deploy`    | Apply existing migrations to the database               |
| `npm run db:migrate`   | Create a new migration after editing the schema         |
| `npm run test`         | Run all tests (the API tests need the database running) |
| `npm run typecheck`    | Check TypeScript types                                  |
| `npm run lint`         | Run ESLint                                              |
| `npm run format`       | Format every file with Prettier                         |
| `npm run format:check` | Check formatting without changing files                 |
| `npm run build`        | Build the frontend for production                       |

The API tests use a separate database, `devdesk_test`, which they create and erase themselves.
They refuse to run against any database whose name does not end in `_test`.

## Layout

```
apps/web/            React + Vite + Tailwind frontend
apps/api/            Express API: sign-in, sessions, projects, tasks
packages/database/   Prisma schema, migrations and database client
packages/shared/     Types and Zod validation shared by the frontend and the API
docs/                Architecture plan and GitHub App setup
.github/workflows/   Continuous integration
```

`apps/worker` and `packages/monitoring` are added in Phase 5.

## How your data is protected

- The browser never holds a GitHub token. It holds one `HttpOnly` session cookie.
- GitHub tokens are encrypted (AES-256-GCM) before they are stored. The key lives in `.env`, not
  in the database.
- A repository is tracked only after GitHub confirms that your own token can read it. The page
  sends an id; every other detail comes from GitHub.
- Every query for user-owned data filters on the signed-in user's id. Asking for someone else's
  record gets the same "not found" answer as asking for one that does not exist.
- Requests that change data must come from the DevDesk page itself (origin check plus a custom
  header), which blocks cross-site request forgery.

## Where data comes from

| Module in `apps/web/src/lib` | Used by                                | Source                        |
| ---------------------------- | -------------------------------------- | ----------------------------- |
| `workspace-api.ts`           | Today, Projects, Tasks, Activity       | DevDesk API and database      |
| `github-api.ts`              | Repositories, Issues and pull requests | DevDesk API, read from GitHub |
| `api.ts` and `mock-data.ts`  | Monitoring, Briefing                   | Invented sample records       |

The activity feed records three things you do in DevDesk: creating a project, creating a task and
completing a task. Other edits are not recorded. GitHub events arrive when a repository is read,
which happens when you open it or choose **Refresh from GitHub**.
