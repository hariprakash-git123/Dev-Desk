# Briefings

A briefing is a short summary of your day, built only from your own DevDesk records. It has two
parts, kept visibly separate on the page:

- **Facts**: what DevDesk's own records say, each with a link to the record. These are
  authoritative.
- **Summary**: a few sentences that restate those facts, each citing the facts it uses.

## Providers

| `AI_PROVIDER`   | Who writes the summary                                         | Network calls    | Label on the page                            |
| --------------- | -------------------------------------------------------------- | ---------------- | -------------------------------------------- |
| `off` (default) | Nobody: briefings are switched off                             | None             | "Briefings off"                              |
| `preview`       | DevDesk's own templates, restating the top facts word for word | None             | **"Preview — not AI-written"**               |
| `anthropic`     | Claude (`claude-sonnet-5-5`) through the official SDK          | One per briefing | **"AI-written summary — check the sources"** |

- **Preview is for local development.** The API refuses to start with `AI_PROVIDER=preview` when
  `NODE_ENV=production`, and the preview writer itself refuses to run there.
- **The real provider needs `ANTHROPIC_API_KEY`.** Without it, the API still starts and the
  Briefing page explains that AI briefings are not set up. Nothing is attempted.
- **There is no fallback between providers.** A missing key never turns into preview output, and
  preview never calls the real provider.

### Switching briefings on and off

Add one line to `.env` and restart the API:

```
AI_PROVIDER=preview      # local testing, no AI, no cost
AI_PROVIDER=anthropic    # real AI; also set ANTHROPIC_API_KEY
AI_PROVIDER=off          # or remove the line: briefings off
```

## How a briefing is made

1. **Facts are built on the server** from your records only, newest problems first: open
   incidents, failing or stale sites, recoveries in the last 24 hours, overdue tasks, tasks due
   today and this week, projects, repository counts, and GitHub activity from the last 24 hours.
   Numbers such as "2 days overdue" are worked out here, never by a model.
2. **Gaps are written by the server too**, for example "No sites are monitored" or "GitHub data
   for … was last read on …".
3. **If nothing has changed** since your last successful briefing from the same writer, that
   briefing is shown again. No new one is made, nothing is sent anywhere, and no allowance is used.
4. **Limits and the budget are checked** (below). Then the writer is asked for at most eight
   sentences, each citing one to five fact ids.
5. **Every sentence is checked against the facts it cites.** It is removed if it:
   - cites no fact, more than five, or an id that does not exist;
   - contains a number, date, weekday or relative day ("yesterday") that its facts do not state;
   - uses a status or judgement its facts do not support, such as "down", "overdue",
     "critical", "at risk" or "blocked";
   - quotes a title differently from the fact, or names a site, task, project or repository
     from a fact it does not cite;
   - contains a link, a web address or domain its facts do not contain, an email address,
     markup, or a line break;
   - is longer than 300 characters.

   The page says how many sentences were removed. If none survive, the briefing is marked failed
   and only the facts are shown.

6. **Text is shown as plain text.** Every link on the page comes from a server-built fact, never
   from the summary.

These checks catch invented numbers, dates, statuses, conclusions and links. They cannot prove
that free wording is faithful, which is why the Facts panel is authoritative and the summary is
labelled.

## Data sent to Anthropic (only with `AI_PROVIDER=anthropic`)

Sent, for each fact: its id, its label and its one-sentence statement. Plus the list of gaps and
fixed instructions.

That can include: your site names and their latest check results; your task titles, due dates,
priorities and statuses; your project names and counts; for **public** repositories, their names,
counts, and the titles of recent commits, issues and pull requests.

Never sent:

- **Anything identifying a private repository.** Private repositories appear only as "Private
  repository 1", "Private repository 2" and so on, with counts. No name, title or description of
  a private repository, commit, issue or pull request is included. Preview uses the same facts.
- Other users' data. Facts are built from the signed-in user's records only.
- Links, tokens, keys, session data, email addresses, or anything from your GitHub account other
  than the items above.

Anthropic states that "retained data is never used for model training without your express
permission". How long Anthropic keeps API inputs and outputs is set by its
[commercial data retention policy](https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data)
and [API data retention documentation](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention).
Read them before switching the real provider on.

## What DevDesk stores

| Table           | Contents                                                                         | Kept for                                                                  |
| --------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `ai_reports`    | Each briefing: facts snapshot, kept sentences, gaps, removed count, outcome      | Your last 30 briefings; deleted with your account                         |
| `ai_usage`      | Accounting only: provider, model, status, reserved and actual cost, token counts | Kept for the budget; your user id is removed when your account is deleted |
| `notifications` | Incident notifications                                                           | Read ones: 90 days; deleted with your account                             |

`ai_usage` holds no summary text and no facts.

## Limits and costs

| Setting                   | Default | Notes                                                              |
| ------------------------- | ------- | ------------------------------------------------------------------ |
| `AI_DAILY_LIMIT_PER_USER` | 3       | Per UTC day. Preview counts too, at $0.                            |
| `AI_DAILY_LIMIT_GLOBAL`   | 30      | All users together, per UTC day                                    |
| `AI_COOLDOWN_SECONDS`     | 600     | Between one user's briefings, preview included                     |
| `AI_MONTHLY_BUDGET_USD`   | 10      | Hard cap for real AI spend, per UTC month                          |
| `AI_MAX_CONCURRENT`       | 2       | Briefings being generated at once                                  |
| `AI_MAX_INPUT_CHARS`      | 24000   | Lower-priority facts beyond this are left out, and the gap says so |
| `AI_MAX_OUTPUT_TOKENS`    | 1500    |                                                                    |
| `AI_EFFORT`               | low     | Up-front thinking is always off (`between_tools`)                  |
| `AI_TIMEOUT_MS`           | 45000   |                                                                    |
| `AI_MAX_RETRIES`          | 0       | Each retry is another billed request                               |

**How the limits hold under load.** Every request takes one database lock, then checks: no
briefing already in progress for this user, the daily limits, the cooldown, the number in
progress, and the month's spend plus the **worst case** for this request against the budget. Only
then does it record a pending usage row holding that worst case. Simultaneous requests are
therefore checked one at a time and cannot exceed a limit together. After the call, the reservation
is replaced by the actual cost from the token counts the provider reports. If the cost cannot be
known (a timeout, a dropped connection), the worst case stays counted. A generation that never
finishes is marked failed after the timeout plus a minute, with its worst case kept.

Failed provider calls count toward the daily limits. Reused briefings do not.

**Cost estimate** (Claude Sonnet 5.5 list prices, verified 2026-10-15: $2 per million input
tokens, $10 per million output tokens): about 6,000 input tokens and a few hundred output tokens,
roughly **$0.02 per briefing**. Each request reserves its worst case, about $0.04, until it
settles. The $10 monthly cap stops spending well before it would be reached by the daily limits
over a month. DevDesk's cap is its own estimate, not Anthropic's invoice: also set a spending limit
in the Anthropic Console if your account offers one.

A different model needs its prices: set `AI_PRICE_INPUT_USD_PER_MTOK` and
`AI_PRICE_OUTPUT_USD_PER_MTOK`, or the API refuses to start, because the budget could not be
enforced.

## Failures

| What happened                         | What you see                                          |
| ------------------------------------- | ----------------------------------------------------- |
| Key rejected                          | "AI briefings are misconfigured on the server."       |
| Provider rate limit                   | "The AI service is busy. Try again later."            |
| Provider down, connection dropped     | "The AI service could not be reached."                |
| Timeout                               | "The AI service took too long to answer."             |
| Refusal, truncated or unusable output | "The AI service could not produce a usable briefing." |
| No sentence supported by the facts    | Facts shown, with an explanation; no summary          |
| A limit applies                       | Which limit, and when you can try again               |

Provider error details are logged on the server as a short code only. The key is never logged,
stored, returned, or sent to the browser.

## Testing

- **Automated tests never call an AI service.** They use a scripted fake writer, the preview
  writer, or the real writer driven by a fake SDK client. The real writer refuses to start in
  tests without a fake client, and the briefing tests fail if anything calls `fetch`.
- **Try it locally for free:** set `AI_PROVIDER=preview`, restart, open Briefing and choose
  Generate.
- **One real check, when you have a key:**

  ```bash
  AI_SMOKE=1 npm run ai:smoke
  ```

  It needs `AI_PROVIDER=anthropic` and `ANTHROPIC_API_KEY`. It sends invented facts (never your
  data), makes exactly one request with no retries, refuses to run if the monthly budget would be
  exceeded, records the cost in `ai_usage`, and prints the token counts and estimated cost.

## Incident notifications

When a monitored site's incident opens or resolves, its owner gets one in-app notification. The
bell in the sidebar shows the unread count, refreshed every minute while the tab is visible.

- One notification per event: a repeat of the same incident event is skipped, even when recorded
  at the same moment.
- Each notification links to the site's page, built by the server.
- Overdue-task and browser system notifications are not built yet.
