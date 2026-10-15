# Website monitoring

DevDesk requests each monitored URL on a schedule and records whether it answered. This shows
**reachability**: that the server answered with a success status. It does not show whether every
feature of the site works.

## What counts as up or down

| Result                                   | Recorded as | Reason shown                                        |
| ---------------------------------------- | ----------- | --------------------------------------------------- |
| Final answer 200–399                     | Up          | –                                                   |
| Final answer 400–599                     | Down        | "Server responded with 503 Service Unavailable."    |
| No answer within 10 seconds              | Down        | "No response within 10 seconds."                    |
| Name does not resolve                    | Down        | "The address could not be found."                   |
| Connection refused, reset or unreachable | Down        | A short description of which                        |
| TLS certificate not valid for the name   | Down        | "The site's TLS certificate could not be verified." |
| Redirect to a blocked address            | Down        | "Redirected to an address DevDesk does not check…"  |
| More than 3 redirects                    | Down        | "Redirected more than 3 times."                     |

Only the status line is read. The response body is never read or stored.

An **incident** opens after **3 failed checks in a row** and is dated from the first of them. The
next successful check resolves it. There is never more than one open incident per site. Opening
and resolving both appear in the Activity feed.

**Stale** is different from down: it means no check has been recorded for more than two intervals,
so DevDesk cannot say whether the site is up. The usual cause is that the worker is not running.

## Limits

| Limit                      | Value                           |
| -------------------------- | ------------------------------- |
| Sites per user             | 5                               |
| Shortest interval          | every 5 minutes                 |
| "Check now"                | once a minute per site          |
| Requests in flight at once | 5, across all users             |
| Timeout per check          | 10 seconds, including redirects |
| Check history kept         | 30 days                         |

## Why some addresses are refused

Every check is a request sent **from DevDesk's server**. Without limits, anyone could use it to
reach things only that server can reach: its own admin ports, the private network it sits on, or
the cloud provider's metadata service, which can hand out credentials. This is called server-side
request forgery (SSRF).

DevDesk therefore:

1. Accepts only `http` and `https`, only ports 80 and 443, and no usernames or passwords in URLs.
2. Resolves the name and refuses it if **any** answer is a loopback, private, link-local,
   carrier-grade NAT, documentation, multicast or reserved address, IPv4 or IPv6. That includes
   `169.254.169.254` and IPv6 forms that wrap an IPv4 address.
3. Connects to the exact address it just validated, so the name cannot be switched to a private
   address between the check and the connection (DNS rebinding).
4. Repeats all of this for every redirect, so a public site cannot redirect the checker inward.
5. Repeats it on every scheduled check, not only when the site is added, because DNS can change.

The rules live in `packages/monitoring/src/address.ts` and `check.ts`, with tests beside them.

## Running the checks

### Locally

`npm run dev` starts the worker along with the API and the web app. The worker looks for due
checks every 30 seconds. To run it on its own:

```bash
npm run dev:worker
```

### In production

There are two ways, depending on the host.

**A worker process (reliable).** Run `npm run start -w @devdesk/worker` on a host that keeps
processes awake. It needs only `DATABASE_URL`. Several workers can run at once; they never check
the same site twice.

**A scheduler calling the API (free hosting).** Free hosts such as Render's free tier put idle
services to sleep, which stops a worker. Instead:

1. Set `MONITORING_RUN_SECRET` on the API host to a random value of at least 32 characters:

   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
   ```

2. Have a scheduler send, every 5 minutes:

   ```
   POST https://<your-api>/api/internal/monitoring/run
   Authorization: Bearer <MONITORING_RUN_SECRET>
   ```

The endpoint does not exist unless the secret is set, and it accepts no browser session.

Know the limits of this approach before relying on it for alerts:

- A sleeping API takes up to about a minute to wake, so checks start late.
- Scheduled GitHub Actions run at best every 5 minutes, are often delayed, and stop after 60 days
  without repository activity.
- If the scheduler stops, sites show as **stale**, not down. Nothing alerts you that monitoring
  itself has stopped.

Setting up the scheduler is part of Phase 7 (deployment).
