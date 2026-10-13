import type { Prisma } from '@devdesk/database';
import {
  activityKinds,
  MAX_TRACKED_REPOSITORIES,
  trackRepositorySchema,
  type ActivityEvent,
  type AvailableRepositories,
  type Issue,
  type PullRequest,
  type Repository,
} from '@devdesk/shared';
import { Router } from 'express';
import { z } from 'zod';
import { eventKind, eventTypesFor, type StoredEvent } from '../activity';
import { recordAudit } from '../audit';
import type { GithubRepo } from '../github';
import {
  githubAccessFor,
  revokeGithubGrant,
  withGithub,
  type GithubAccess,
} from '../github-access';
import { currentUser, HttpError, idParam, notFound, parse, type Deps } from '../http';
import { requireAuth } from '../middleware';
import { baseCookieOptions, sessionCookieName } from '../sessions';

const SNAPSHOT_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
/** Issue and pull request lists are fetched live; this keeps page reloads off GitHub's quota. */
const LIST_CACHE_MS = 60_000;

const latestSnapshot = {
  snapshots: { orderBy: { capturedAt: 'desc' }, take: 1 },
} satisfies Prisma.RepositoryInclude;

type RepositoryRow = Prisma.RepositoryGetPayload<{ include: typeof latestSnapshot }>;

function toRepository(row: RepositoryRow): Repository {
  const snapshot = row.snapshots[0];
  return {
    id: row.id,
    owner: row.owner,
    name: row.name,
    description: row.description,
    private: row.private,
    defaultBranch: row.defaultBranch,
    language: row.language,
    openIssues: snapshot?.openIssues ?? 0,
    openPulls: snapshot?.openPulls ?? 0,
    stars: snapshot?.stars ?? 0,
    lastCommitAt: snapshot?.lastCommitAt?.toISOString() ?? null,
    htmlUrl: row.htmlUrl,
    syncedAt: snapshot?.capturedAt.toISOString() ?? null,
  };
}

/** The stored copy of what GitHub says about a repository. Names can change; the id cannot. */
const metadataFrom = (repo: GithubRepo) => ({
  owner: repo.owner,
  name: repo.name,
  description: repo.description,
  language: repo.language,
  private: repo.private,
  defaultBranch: repo.defaultBranch,
  htmlUrl: repo.htmlUrl,
});

const activityQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  repositoryId: z.uuid().optional(),
  kind: z.enum(activityKinds).optional(),
  /** Cursor for the next page: the time and id of the last event already shown. */
  before: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z_[0-9a-f-]{36}$/, 'That is not a valid cursor.')
    .optional(),
});

/** Every query here filters on the session's userId. Never trust an id alone. */
export function repositoryRoutes(deps: Deps): Router {
  const router = Router();
  const { prisma, config } = deps;
  // Mounted at /api beside public routes, so the paths it owns are guarded here.
  router.use(['/github', '/repositories', '/activity'], requireAuth);

  const listCache = new Map<string, { expires: number; value: unknown }>();

  async function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
    const hit = listCache.get(key);
    if (hit && hit.expires > Date.now()) return hit.value as T;
    const value = await load();
    if (listCache.size > 500) listCache.clear();
    listCache.set(key, { expires: Date.now() + LIST_CACHE_MS, value });
    return value;
  }

  async function ownedRepository(userId: string, id: string) {
    const row = await prisma.repository.findFirst({ where: { id, userId } });
    if (!row) throw notFound('That repository');
    return row;
  }

  /** Every repository the user has let the GitHub App read, across all installations. */
  async function readableRepos({ client, token }: GithubAccess, userId: string) {
    const installations = await client.listInstallations(token);
    const perInstallation = await Promise.all(
      installations.map((installation) => client.listInstallationRepos(token, installation.id)),
    );
    // Remember installations; a later stage uses them for webhooks.
    await prisma.$transaction([
      prisma.githubInstallation.deleteMany({
        where: { userId, installationId: { notIn: installations.map((i) => i.id) } },
      }),
      prisma.githubInstallation.createMany({
        data: installations.map((i) => ({
          userId,
          installationId: i.id,
          accountLogin: i.accountLogin,
        })),
        skipDuplicates: true,
      }),
    ]);
    return { installations, repos: perInstallation.flat() };
  }

  /** Reads current numbers and recent events from GitHub and stores them. */
  async function syncRepository(
    { client, token }: GithubAccess,
    row: { id: string; userId: string; owner: string; name: string },
  ) {
    const [repo, openPulls, commits, issues, pulls] = await Promise.all([
      client.getRepo(token, row.owner, row.name),
      client.countOpenPulls(token, row.owner, row.name),
      client.listRecentCommits(token, row.owner, row.name),
      client.listOpenIssues(token, row.owner, row.name),
      client.listOpenPulls(token, row.owner, row.name),
    ]);

    const event = (
      eventType: string,
      externalId: string,
      occurredAt: string,
      payload: StoredEvent,
    ) => ({
      userId: row.userId,
      repositoryId: row.id,
      eventType,
      externalId,
      occurredAt: new Date(occurredAt),
      // Only what the feed displays is kept: no bodies, diffs or file contents.
      payload: payload as unknown as Prisma.InputJsonValue,
    });
    const events = [
      ...commits.map((c) =>
        event('commit', c.sha, c.committedAt, {
          title: c.summary,
          detail: `Commit by ${c.author}`,
          url: c.htmlUrl,
        }),
      ),
      ...issues.map((i) =>
        event('issue_opened', i.id, i.createdAt, {
          title: `Issue #${i.number} opened`,
          detail: i.title,
          url: i.htmlUrl,
        }),
      ),
      ...pulls.map((p) =>
        event('pull_request_opened', p.id, p.createdAt, {
          title: `Pull request #${p.number} opened`,
          detail: p.title,
          url: p.htmlUrl,
        }),
      ),
    ].filter((item) => !Number.isNaN(item.occurredAt.getTime()));

    await prisma.$transaction([
      prisma.repository.update({ where: { id: row.id }, data: metadataFrom(repo) }),
      prisma.repositorySnapshot.create({
        data: {
          repositoryId: row.id,
          stars: repo.stars,
          openPulls,
          openIssues: Math.max(0, repo.openIssuesIncludingPulls - openPulls),
          lastCommitAt: repo.pushedAt,
        },
      }),
      prisma.repositorySnapshot.deleteMany({
        where: {
          repositoryId: row.id,
          capturedAt: { lt: new Date(Date.now() - SNAPSHOT_RETENTION_MS) },
        },
      }),
      // The unique key on (user, type, external id) makes re-syncing harmless.
      prisma.activityEvent.createMany({ data: events, skipDuplicates: true }),
    ]);
  }

  router.get('/github/available-repos', async (_req, res) => {
    const { userId } = currentUser(res);
    const access = await githubAccessFor(deps, userId);
    const { installations, repos } = await withGithub(() => readableRepos(access, userId));
    const tracked = await prisma.repository.findMany({
      where: { userId },
      select: { id: true, githubRepoId: true },
    });
    const trackedIds = new Map(tracked.map((row) => [row.githubRepoId, row.id]));
    const slug = config.githubAppSlug ?? installations[0]?.appSlug;
    const body: AvailableRepositories = {
      manageAccessUrl: slug
        ? `https://github.com/apps/${encodeURIComponent(slug)}/installations/new`
        : null,
      repositories: repos
        .map((repo) => ({
          githubRepoId: repo.id,
          owner: repo.owner,
          name: repo.name,
          description: repo.description,
          private: repo.private,
          trackedId: trackedIds.get(repo.id) ?? null,
        }))
        .sort((a, b) => `${a.owner}/${a.name}`.localeCompare(`${b.owner}/${b.name}`)),
    };
    res.json(body);
  });

  /**
   * Forgets everything DevDesk holds from GitHub and withdraws its access.
   * Projects and tasks stay; signing in again reconnects the same account.
   */
  router.delete('/github/connection', async (_req, res) => {
    const { userId } = currentUser(res);
    await revokeGithubGrant(deps, userId);
    await prisma.$transaction(async (tx) => {
      await tx.repository.deleteMany({ where: { userId } });
      await tx.githubInstallation.deleteMany({ where: { userId } });
      await tx.githubConnection.updateMany({
        where: { userId },
        data: {
          encryptedToken: '',
          expiresAt: null,
          encryptedRefreshToken: null,
          refreshExpiresAt: null,
        },
      });
      await tx.session.deleteMany({ where: { userId } });
      await recordAudit(tx, { userId, action: 'github.disconnect', resourceType: 'connection' });
    });
    res.clearCookie(sessionCookieName(config), baseCookieOptions(config));
    res.status(204).end();
  });

  router.get('/repositories', async (_req, res) => {
    const { userId } = currentUser(res);
    const rows = await prisma.repository.findMany({
      where: { userId },
      include: latestSnapshot,
      orderBy: [{ owner: 'asc' }, { name: 'asc' }],
    });
    res.json(rows.map(toRepository));
  });

  router.post('/repositories', async (req, res) => {
    const { userId } = currentUser(res);
    const { githubRepoId } = parse(trackRepositorySchema, req.body);
    const access = await githubAccessFor(deps, userId);

    // The client sends only an id. Everything else comes from GitHub, and only
    // if GitHub confirms this user's token can read that repository.
    const { repos } = await withGithub(() => readableRepos(access, userId));
    const repo = repos.find((candidate) => candidate.id === githubRepoId);
    if (!repo) throw notFound('That repository');

    const row = await prisma.$transaction(async (tx) => {
      const existing = await tx.repository.findUnique({
        where: { userId_githubRepoId: { userId, githubRepoId } },
      });
      if (existing) return existing;
      if ((await tx.repository.count({ where: { userId } })) >= MAX_TRACKED_REPOSITORIES) {
        throw new HttpError(
          409,
          'repository_limit',
          `You can track up to ${MAX_TRACKED_REPOSITORIES} repositories. Remove one first.`,
        );
      }
      const created = await tx.repository.create({
        data: { userId, githubRepoId, ...metadataFrom(repo) },
      });
      await recordAudit(tx, {
        userId,
        action: 'repository.add',
        resourceType: 'repository',
        resourceId: created.id,
      });
      return created;
    });

    // The repository is tracked even if this first read fails; it can be synced again.
    await syncRepository(access, row).catch((error: unknown) => {
      req.log.warn({ err: error }, 'First sync of a newly tracked repository failed');
    });
    const fresh = await prisma.repository.findFirstOrThrow({
      where: { id: row.id, userId },
      include: latestSnapshot,
    });
    res.status(201).json(toRepository(fresh));
  });

  router.get('/repositories/:id', async (req, res) => {
    const { userId } = currentUser(res);
    const row = await prisma.repository.findFirst({
      where: { id: idParam(req, 'That repository'), userId },
      include: latestSnapshot,
    });
    if (!row) throw notFound('That repository');
    res.json(toRepository(row));
  });

  router.delete('/repositories/:id', async (req, res) => {
    const { userId } = currentUser(res);
    const id = idParam(req, 'That repository');
    await prisma.$transaction(async (tx) => {
      const { count } = await tx.repository.deleteMany({ where: { id, userId } });
      if (count === 0) throw notFound('That repository');
      await recordAudit(tx, {
        userId,
        action: 'repository.remove',
        resourceType: 'repository',
        resourceId: id,
      });
    });
    res.status(204).end();
  });

  router.post('/repositories/:id/sync', async (req, res) => {
    const { userId } = currentUser(res);
    const row = await ownedRepository(userId, idParam(req, 'That repository'));
    const access = await githubAccessFor(deps, userId);
    await withGithub(() => syncRepository(access, row));
    const fresh = await prisma.repository.findFirstOrThrow({
      where: { id: row.id, userId },
      include: latestSnapshot,
    });
    res.json(toRepository(fresh));
  });

  router.get('/repositories/:id/issues', async (req, res) => {
    const { userId } = currentUser(res);
    const row = await ownedRepository(userId, idParam(req, 'That repository'));
    const issues = await cached(`${userId}:${row.id}:issues`, async () => {
      const { client, token } = await githubAccessFor(deps, userId);
      const items = await withGithub(() => client.listOpenIssues(token, row.owner, row.name));
      return items.map((item): Issue => ({
        id: item.id,
        repositoryId: row.id,
        number: item.number,
        title: item.title,
        state: 'open',
        author: item.author,
        labels: item.labels,
        comments: item.comments,
        updatedAt: item.updatedAt,
        htmlUrl: item.htmlUrl,
      }));
    });
    res.json(issues);
  });

  router.get('/repositories/:id/pulls', async (req, res) => {
    const { userId } = currentUser(res);
    const row = await ownedRepository(userId, idParam(req, 'That repository'));
    const pulls = await cached(`${userId}:${row.id}:pulls`, async () => {
      const { client, token } = await githubAccessFor(deps, userId);
      const items = await withGithub(() => client.listOpenPulls(token, row.owner, row.name));
      return items.map((item): PullRequest => ({
        id: item.id,
        repositoryId: row.id,
        number: item.number,
        title: item.title,
        state: 'open',
        draft: item.draft,
        author: item.author,
        // Reading review and check status needs permissions DevDesk does not request yet.
        review: null,
        checks: null,
        updatedAt: item.updatedAt,
        htmlUrl: item.htmlUrl,
      }));
    });
    res.json(pulls);
  });

  /**
   * The activity feed: GitHub events and the user's own task and project
   * events, newest first. Pass the last event as `before` to load older ones.
   */
  router.get('/activity', async (req, res) => {
    const { userId } = currentUser(res);
    const query = parse(activityQuery, req.query);
    let older: Prisma.ActivityEventWhereInput = {};
    if (query.before) {
      const [time = '', id = ''] = query.before.split('_');
      const at = new Date(time);
      // Events can share a timestamp, so the id breaks ties and none is skipped or repeated.
      older = { OR: [{ occurredAt: { lt: at } }, { occurredAt: at, id: { lt: id } }] };
    }
    const rows = await prisma.activityEvent.findMany({
      where: {
        userId,
        repositoryId: query.repositoryId,
        eventType: query.kind ? { in: eventTypesFor(query.kind) } : undefined,
        ...older,
      },
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      take: query.limit,
    });
    res.json(
      rows.map((row): ActivityEvent => {
        const payload = row.payload as unknown as StoredEvent;
        return {
          id: row.id,
          kind: eventKind[row.eventType] ?? 'commit',
          title: payload.title,
          detail: payload.detail,
          repositoryId: row.repositoryId,
          occurredAt: row.occurredAt.toISOString(),
          href: payload.url,
        };
      }),
    );
  });

  return router;
}
