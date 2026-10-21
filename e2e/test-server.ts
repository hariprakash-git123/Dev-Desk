import express, { type Request, type Response, type NextFunction } from 'express';
import http from 'node:http';
import { resolveTarget, UnsafeTargetError } from '@devdesk/monitoring';

export interface UserState {
  id: string;
  name: string;
  githubLogin: string | null;
  projects: Array<{
    id: string;
    userId: string;
    name: string;
    description: string | null;
    status: 'active' | 'paused' | 'done';
    repositoryIds: string[];
    createdAt: string;
    updatedAt: string;
  }>;
  tasks: Array<{
    id: string;
    userId: string;
    projectId: string;
    repositoryId: string | null;
    title: string;
    status: 'todo' | 'in_progress' | 'done';
    priority: 'low' | 'medium' | 'high' | 'urgent';
    dueAt: string | null;
    createdAt: string;
    updatedAt: string;
  }>;
  trackedRepos: Array<{
    id: string;
    userId: string;
    githubRepoId: string;
    owner: string;
    name: string;
    description: string | null;
    private: boolean;
    defaultBranch: string;
    htmlUrl: string;
    language: string | null;
    stars: number;
    openIssues: number;
    openPulls: number;
    lastCommitAt: string | null;
    syncedAt: string;
  }>;
  monitors: Array<{
    id: string;
    userId: string;
    name: string;
    url: string;
    projectId: string | null;
    intervalSeconds: number;
    enabled: boolean;
    createdAt: string;
    updatedAt: string;
    lastCheckedAt: string | null;
    lastStatus: number | null;
    lastResponseMs: number | null;
    consecutiveFailures: number;
    recentChecks: Array<{
      id: string;
      outcome: 'up' | 'down';
      statusCode: number | null;
      responseMs: number;
      failureReason: string | null;
      checkedAt: string;
    }>;
  }>;
  activity: Array<{
    id: string;
    userId: string;
    repositoryId: string | null;
    kind: 'commit' | 'issue' | 'pull_request' | 'task' | 'project' | 'incident';
    title: string;
    summary: string | null;
    externalId: string | null;
    occurredAt: string;
    data: Record<string, unknown>;
  }>;
  aiReports: Array<{
    id: string;
    userId: string;
    provider: 'preview' | 'anthropic';
    model: string | null;
    status: 'succeeded' | 'failed';
    createdAt: string;
    errorMessage: string | null;
    items: Array<{ text: string; sourceIds: string[] }>;
    facts: Array<{ id: string; kind: string; statement: string; href: string }>;
    notCovered: string[];
    droppedItems: number;
  }>;
  aiUsageToday: number;
}

interface CustomRequest extends Request {
  parsedCookies?: Record<string, string>;
  user?: UserState;
}

function getCookies(req: Request): Record<string, string> {
  return (req as CustomRequest).parsedCookies ?? {};
}

function getUser(req: Request): UserState {
  const user = (req as CustomRequest).user;
  if (!user) {
    throw new Error('Unauthenticated request passed to route handler requiring auth');
  }
  return user;
}

const defaultAvailableRepos = [
  {
    githubRepoId: '101',
    owner: 'alice',
    name: 'devdesk',
    description: 'Developer command center dashboard',
    private: false,
    defaultBranch: 'main',
    htmlUrl: 'https://github.com/alice/devdesk',
    language: 'TypeScript',
    stars: 42,
    openIssuesIncludingPulls: 3,
    pushedAt: new Date(Date.now() - 3600_000).toISOString(),
  },
  {
    githubRepoId: '102',
    owner: 'alice',
    name: 'api-service',
    description: 'Internal microservice API',
    private: true,
    defaultBranch: 'main',
    htmlUrl: 'https://github.com/alice/api-service',
    language: 'TypeScript',
    stars: 8,
    openIssuesIncludingPulls: 1,
    pushedAt: new Date(Date.now() - 7200_000).toISOString(),
  },
];

let users: Record<string, UserState> = {};
let sessions: Record<string, string> = {}; // token -> userId

export function resetState() {
  users = {
    'u-alice': {
      id: 'u-alice',
      name: 'Alice Developer',
      githubLogin: 'alice',
      projects: [],
      tasks: [],
      trackedRepos: [],
      monitors: [],
      activity: [],
      aiReports: [],
      aiUsageToday: 0,
    },
    'u-bob': {
      id: 'u-bob',
      name: 'Bob Reviewer',
      githubLogin: 'bob',
      projects: [],
      tasks: [],
      trackedRepos: [],
      monitors: [],
      activity: [],
      aiReports: [],
      aiUsageToday: 0,
    },
  };
  sessions = {
    'alice-token': 'u-alice',
    'bob-token': 'u-bob',
  };
}

resetState();

export function createTestApp() {
  const app = express();

  app.use(express.json());

  // Parse cookies manually
  app.use((req: Request, _res: Response, next: NextFunction) => {
    const raw = req.headers.cookie ?? '';
    const parsed: Record<string, string> = {};
    for (const pair of raw.split(';')) {
      const [key, val] = pair.trim().split('=');
      if (key && val) parsed[key] = decodeURIComponent(val);
    }
    (req as CustomRequest).parsedCookies = parsed;
    next();
  });

  // CSRF verification for state-changing endpoints
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method)) {
      if (req.path.startsWith('/api/test/')) return next();
      const origin = req.headers.origin;
      const customHeader = req.headers['x-devdesk-request'];
      if (!origin && !req.headers.referer && !customHeader) {
        return res
          .status(403)
          .json({ error: { code: 'csrf_rejected', message: 'Missing origin' } });
      }
    }
    next();
  });

  function getAuthUser(req: Request): UserState | null {
    const token = getCookies(req)['devdesk_session'];
    if (!token) return null;
    const userId = sessions[token];
    if (!userId) return null;
    return users[userId] ?? null;
  }

  function requireAuth(req: Request, res: Response, next: NextFunction) {
    const user = getAuthUser(req);
    if (!user) {
      return res
        .status(401)
        .json({ error: { code: 'unauthenticated', message: 'Sign in to continue.' } });
    }
    (req as CustomRequest).user = user;
    next();
  }

  // --- Test Helpers ---
  app.post('/api/test/reset', (_req, res) => {
    resetState();
    res.json({ ok: true });
  });

  app.post('/api/test/login', (req, res) => {
    const target = req.query.user === 'bob' ? 'u-bob' : 'u-alice';
    const token = target === 'u-bob' ? 'bob-token' : 'alice-token';
    res.setHeader('Set-Cookie', `devdesk_session=${token}; Path=/; HttpOnly; SameSite=Lax`);
    res.json({ ok: true, user: users[target] });
  });

  // --- Auth & Session ---
  app.get('/api/session', (req, res) => {
    const user = getAuthUser(req);
    res.json({
      user: user ? { id: user.id, name: user.name, githubLogin: user.githubLogin } : null,
      signInAvailable: true,
    });
  });

  app.get('/api/auth/github/start', (req, res) => {
    const userParam = req.query.user === 'bob' ? 'bob' : 'alice';
    res.setHeader(
      'Set-Cookie',
      `devdesk_oauth=state_${userParam}; Path=/api/auth/github; HttpOnly; SameSite=Lax`,
    );
    res.redirect(`/api/auth/github/callback?code=mock_code&state=state_${userParam}`);
  });

  app.get('/api/auth/github/callback', (req, res) => {
    const state = String(req.query.state ?? '');
    const isBob = state.includes('bob');
    const token = isBob ? 'bob-token' : 'alice-token';
    res.setHeader('Set-Cookie', `devdesk_session=${token}; Path=/; HttpOnly; SameSite=Lax`);
    res.redirect('/');
  });

  app.post('/api/auth/logout', requireAuth, (req, res) => {
    const token = getCookies(req)['devdesk_session'];
    if (token) delete sessions[token];
    res.setHeader('Set-Cookie', 'devdesk_session=; Path=/; Max-Age=0');
    res.status(204).end();
  });

  app.get('/api/me', requireAuth, (req, res) => {
    const user = getUser(req);
    res.json({ id: user.id, name: user.name, githubLogin: user.githubLogin });
  });

  app.delete('/api/me', requireAuth, (req, res) => {
    const user = getUser(req);
    delete users[user.id];
    const token = getCookies(req)['devdesk_session'];
    if (token) delete sessions[token];
    res.setHeader('Set-Cookie', 'devdesk_session=; Path=/; Max-Age=0');
    res.status(204).end();
  });

  // --- Repositories ---
  app.get('/api/github/available-repos', requireAuth, (req, res) => {
    const user = getUser(req);
    const list = defaultAvailableRepos.map((repo) => {
      const tracked = user.trackedRepos.find((tr) => tr.githubRepoId === repo.githubRepoId);
      return {
        ...repo,
        trackedId: tracked?.id ?? null,
      };
    });
    res.json({
      manageAccessUrl: 'https://github.com/settings/installations',
      repositories: list,
    });
  });

  app.get('/api/repositories', requireAuth, (req, res) => {
    const user = getUser(req);
    res.json(user.trackedRepos);
  });

  app.post('/api/repositories', requireAuth, (req, res) => {
    const user = getUser(req);
    const { githubRepoId } = req.body;
    const meta = defaultAvailableRepos.find((r) => r.githubRepoId === githubRepoId);
    if (!meta) {
      return res
        .status(404)
        .json({ error: { code: 'not_found', message: 'Repository not found' } });
    }
    const existing = user.trackedRepos.find((r) => r.githubRepoId === githubRepoId);
    if (existing) return res.json(existing);

    const record = {
      id: `repo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      userId: user.id,
      githubRepoId: meta.githubRepoId,
      owner: meta.owner,
      name: meta.name,
      description: meta.description,
      private: meta.private,
      defaultBranch: meta.defaultBranch,
      htmlUrl: meta.htmlUrl,
      language: meta.language,
      stars: meta.stars,
      openIssues: 1,
      openPulls: 1,
      lastCommitAt: meta.pushedAt,
      syncedAt: new Date().toISOString(),
    };
    user.trackedRepos.push(record);
    user.activity.unshift({
      id: `act-${Date.now()}`,
      userId: user.id,
      repositoryId: record.id,
      kind: 'commit',
      title: `Tracked repository ${record.owner}/${record.name}`,
      summary: null,
      externalId: null,
      occurredAt: new Date().toISOString(),
      data: { repositoryName: `${record.owner}/${record.name}` },
    });
    res.status(201).json(record);
  });

  app.get('/api/repositories/:id', requireAuth, (req, res) => {
    const user = getUser(req);
    const repo = user.trackedRepos.find((r) => r.id === req.params.id);
    if (!repo)
      return res
        .status(404)
        .json({ error: { code: 'not_found', message: 'Repository not found' } });
    res.json(repo);
  });

  app.delete('/api/repositories/:id', requireAuth, (req, res) => {
    const user = getUser(req);
    const idx = user.trackedRepos.findIndex((r) => r.id === req.params.id);
    if (idx === -1)
      return res
        .status(404)
        .json({ error: { code: 'not_found', message: 'Repository not found' } });
    user.trackedRepos.splice(idx, 1);
    res.status(204).end();
  });

  app.get('/api/repositories/:id/issues', requireAuth, (req, res) => {
    const user = getUser(req);
    const repo = user.trackedRepos.find((r) => r.id === req.params.id);
    if (!repo)
      return res
        .status(404)
        .json({ error: { code: 'not_found', message: 'Repository not found' } });
    res.json([
      {
        id: `issue-${repo.id}-1`,
        repositoryId: repo.id,
        number: 42,
        title: 'Fix edge case in authentication handler',
        state: 'open',
        author: 'alice',
        labels: ['bug', 'security'],
        comments: 2,
        updatedAt: new Date().toISOString(),
        htmlUrl: `${repo.htmlUrl}/issues/42`,
      },
    ]);
  });

  app.get('/api/repositories/:id/pulls', requireAuth, (req, res) => {
    const user = getUser(req);
    const repo = user.trackedRepos.find((r) => r.id === req.params.id);
    if (!repo)
      return res
        .status(404)
        .json({ error: { code: 'not_found', message: 'Repository not found' } });
    res.json([
      {
        id: `pr-${repo.id}-1`,
        repositoryId: repo.id,
        number: 88,
        title: 'Implement safe URL checking policy',
        state: 'open',
        author: 'bob',
        draft: false,
        updatedAt: new Date().toISOString(),
        htmlUrl: `${repo.htmlUrl}/pull/88`,
      },
    ]);
  });

  app.get('/api/repositories/:id/activity', requireAuth, (req, res) => {
    const user = getUser(req);
    const repo = user.trackedRepos.find((r) => r.id === req.params.id);
    if (!repo)
      return res
        .status(404)
        .json({ error: { code: 'not_found', message: 'Repository not found' } });
    res.json([
      {
        id: `act-commit-${repo.id}`,
        repositoryId: repo.id,
        kind: 'commit',
        title: 'feat: add deployment and backup scripts',
        summary: 'Commit 9e6c340 by Hariprakash',
        externalId: '9e6c340',
        occurredAt: new Date(Date.now() - 3600_000).toISOString(),
        data: { commitSha: '9e6c340' },
      },
    ]);
  });

  app.post('/api/repositories/:id/sync', requireAuth, (req, res) => {
    const user = getUser(req);
    const repo = user.trackedRepos.find((r) => r.id === req.params.id);
    if (!repo)
      return res
        .status(404)
        .json({ error: { code: 'not_found', message: 'Repository not found' } });
    repo.syncedAt = new Date().toISOString();
    res.json(repo);
  });

  // --- Projects ---
  app.get('/api/projects', requireAuth, (req, res) => {
    const user = getUser(req);
    res.json(user.projects);
  });

  app.post('/api/projects', requireAuth, (req, res) => {
    const user = getUser(req);
    const { name, description, repositoryIds = [] } = req.body;
    if (!name || typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({
        error: {
          code: 'validation_error',
          message: 'Name is required',
          fields: { name: 'Name is required' },
        },
      });
    }
    const project = {
      id: `proj-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      userId: user.id,
      name: name.trim(),
      description: description?.trim() || null,
      status: 'active' as const,
      repositoryIds,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    user.projects.push(project);
    user.activity.unshift({
      id: `act-${Date.now()}`,
      userId: user.id,
      repositoryId: null,
      kind: 'project',
      title: `Created project ${project.name}`,
      summary: null,
      externalId: null,
      occurredAt: new Date().toISOString(),
      data: { projectId: project.id },
    });
    res.status(201).json(project);
  });

  app.get('/api/projects/:id', requireAuth, (req, res) => {
    const user = getUser(req);
    const project = user.projects.find((p) => p.id === req.params.id);
    if (!project)
      return res.status(404).json({ error: { code: 'not_found', message: 'Project not found' } });
    res.json(project);
  });

  app.patch('/api/projects/:id', requireAuth, (req, res) => {
    const user = getUser(req);
    const project = user.projects.find((p) => p.id === req.params.id);
    if (!project)
      return res.status(404).json({ error: { code: 'not_found', message: 'Project not found' } });
    const { name, description, status, repositoryIds } = req.body;
    if (name !== undefined) project.name = name;
    if (description !== undefined) project.description = description;
    if (status !== undefined) project.status = status;
    if (repositoryIds !== undefined) project.repositoryIds = repositoryIds;
    project.updatedAt = new Date().toISOString();
    res.json(project);
  });

  app.delete('/api/projects/:id', requireAuth, (req, res) => {
    const user = getUser(req);
    const idx = user.projects.findIndex((p) => p.id === req.params.id);
    if (idx === -1)
      return res.status(404).json({ error: { code: 'not_found', message: 'Project not found' } });
    user.projects.splice(idx, 1);
    // clear project reference on tasks
    for (const t of user.tasks) {
      if (t.projectId === req.params.id) t.projectId = '';
    }
    res.status(204).end();
  });

  // --- Tasks ---
  app.get('/api/tasks', requireAuth, (req, res) => {
    const user = getUser(req);
    let list = [...user.tasks];
    if (req.query.projectId) {
      // If project belongs to someone else, returns empty list
      const ownsProject = user.projects.some((p) => p.id === req.query.projectId);
      if (!ownsProject) return res.json([]);
      list = list.filter((t) => t.projectId === req.query.projectId);
    }
    if (req.query.status) {
      list = list.filter((t) => t.status === req.query.status);
    }
    res.json(list);
  });

  app.post('/api/tasks', requireAuth, (req, res) => {
    const user = getUser(req);
    const { title, projectId, repositoryId, priority = 'medium', dueAt } = req.body;
    if (!title || typeof title !== 'string' || !title.trim()) {
      return res.status(400).json({
        error: {
          code: 'validation_error',
          message: 'Title is required',
          fields: { title: 'Title is required' },
        },
      });
    }
    if (!projectId || !user.projects.some((p) => p.id === projectId)) {
      return res.status(404).json({ error: { code: 'not_found', message: 'Project not found' } });
    }
    const task = {
      id: `task-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      userId: user.id,
      projectId,
      repositoryId: repositoryId || null,
      title: title.trim(),
      status: 'todo' as const,
      priority,
      dueAt: dueAt || null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    user.tasks.push(task);
    user.activity.unshift({
      id: `act-${Date.now()}`,
      userId: user.id,
      repositoryId: null,
      kind: 'task',
      title: `Added task "${task.title}"`,
      summary: null,
      externalId: null,
      occurredAt: new Date().toISOString(),
      data: { taskId: task.id },
    });
    res.status(201).json(task);
  });

  app.get('/api/tasks/:id', requireAuth, (req, res) => {
    const user = getUser(req);
    const task = user.tasks.find((t) => t.id === req.params.id);
    if (!task)
      return res.status(404).json({ error: { code: 'not_found', message: 'Task not found' } });
    res.json(task);
  });

  app.patch('/api/tasks/:id', requireAuth, (req, res) => {
    const user = getUser(req);
    const task = user.tasks.find((t) => t.id === req.params.id);
    if (!task)
      return res.status(404).json({ error: { code: 'not_found', message: 'Task not found' } });
    const { title, status, priority, dueAt, projectId, repositoryId } = req.body;
    if (title !== undefined) task.title = title;
    if (priority !== undefined) task.priority = priority;
    if (dueAt !== undefined) task.dueAt = dueAt;
    if (projectId !== undefined) task.projectId = projectId;
    if (repositoryId !== undefined) task.repositoryId = repositoryId;
    if (status !== undefined && status !== task.status) {
      task.status = status;
      if (status === 'done') {
        user.activity.unshift({
          id: `act-${Date.now()}`,
          userId: user.id,
          repositoryId: null,
          kind: 'task',
          title: `Completed task "${task.title}"`,
          summary: null,
          externalId: null,
          occurredAt: new Date().toISOString(),
          data: { taskId: task.id },
        });
      }
    }
    task.updatedAt = new Date().toISOString();
    res.json(task);
  });

  app.delete('/api/tasks/:id', requireAuth, (req, res) => {
    const user = getUser(req);
    const idx = user.tasks.findIndex((t) => t.id === req.params.id);
    if (idx === -1)
      return res.status(404).json({ error: { code: 'not_found', message: 'Task not found' } });
    user.tasks.splice(idx, 1);
    res.status(204).end();
  });

  // --- Monitoring ---
  app.get('/api/monitors', requireAuth, (req, res) => {
    const user = getUser(req);
    res.json(user.monitors);
  });

  app.post('/api/monitors', requireAuth, async (req, res) => {
    const user = getUser(req);
    const { name, url, projectId, intervalSeconds = 300 } = req.body;
    if (!name || !name.trim()) {
      return res.status(400).json({
        error: {
          code: 'validation_error',
          message: 'Name is required',
          fields: { name: 'Name is required' },
        },
      });
    }
    if (!url || !url.trim()) {
      return res.status(400).json({
        error: {
          code: 'validation_error',
          message: 'URL is required',
          fields: { url: 'URL is required' },
        },
      });
    }

    try {
      await resolveTarget(url);
    } catch (error) {
      if (error instanceof UnsafeTargetError) {
        return res.status(400).json({
          error: {
            code: 'unsafe_target',
            message: error.message,
            fields: { url: error.message },
          },
        });
      }
      return res.status(400).json({
        error: {
          code: 'invalid_url',
          message: 'Please enter a valid URL.',
          fields: { url: 'Please enter a valid URL.' },
        },
      });
    }

    const monitor = {
      id: `mon-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      userId: user.id,
      name: name.trim(),
      url: url.trim(),
      projectId: projectId || null,
      intervalSeconds,
      enabled: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      lastCheckedAt: null,
      lastStatus: null,
      lastResponseMs: null,
      consecutiveFailures: 0,
      recentChecks: [],
    };
    user.monitors.push(monitor);
    res.status(201).json(monitor);
  });

  app.get('/api/monitors/:id', requireAuth, (req, res) => {
    const user = getUser(req);
    const monitor = user.monitors.find((m) => m.id === req.params.id);
    if (!monitor)
      return res.status(404).json({ error: { code: 'not_found', message: 'Site not found' } });
    res.json(monitor);
  });

  app.patch('/api/monitors/:id', requireAuth, (req, res) => {
    const user = getUser(req);
    const monitor = user.monitors.find((m) => m.id === req.params.id);
    if (!monitor)
      return res.status(404).json({ error: { code: 'not_found', message: 'Site not found' } });
    const { name, intervalSeconds, enabled, projectId } = req.body;
    if (name !== undefined) monitor.name = name;
    if (intervalSeconds !== undefined) monitor.intervalSeconds = intervalSeconds;
    if (enabled !== undefined) monitor.enabled = enabled;
    if (projectId !== undefined) monitor.projectId = projectId;
    monitor.updatedAt = new Date().toISOString();
    res.json(monitor);
  });

  app.delete('/api/monitors/:id', requireAuth, (req, res) => {
    const user = getUser(req);
    const idx = user.monitors.findIndex((m) => m.id === req.params.id);
    if (idx === -1)
      return res.status(404).json({ error: { code: 'not_found', message: 'Site not found' } });
    user.monitors.splice(idx, 1);
    res.status(204).end();
  });

  app.post('/api/monitors/:id/check', requireAuth, (req, res) => {
    const user = getUser(req);
    const monitor = user.monitors.find((m) => m.id === req.params.id);
    if (!monitor)
      return res.status(404).json({ error: { code: 'not_found', message: 'Site not found' } });
    const now = new Date().toISOString();
    monitor.lastCheckedAt = now;
    monitor.lastStatus = 200;
    monitor.lastResponseMs = 115;
    monitor.consecutiveFailures = 0;
    const check = {
      id: `chk-${Date.now()}`,
      outcome: 'up' as const,
      statusCode: 200,
      responseMs: 115,
      failureReason: null,
      checkedAt: now,
    };
    monitor.recentChecks.unshift(check);
    res.json(check);
  });

  app.get('/api/monitors/:id/checks', requireAuth, (req, res) => {
    const user = getUser(req);
    const monitor = user.monitors.find((m) => m.id === req.params.id);
    if (!monitor)
      return res.status(404).json({ error: { code: 'not_found', message: 'Site not found' } });
    res.json(monitor.recentChecks);
  });

  app.get('/api/monitors/:id/incidents', requireAuth, (req, res) => {
    const user = getUser(req);
    const monitor = user.monitors.find((m) => m.id === req.params.id);
    if (!monitor)
      return res.status(404).json({ error: { code: 'not_found', message: 'Site not found' } });
    res.json([]);
  });

  // --- Activity Feed ---
  app.get('/api/activity', requireAuth, (req, res) => {
    const user = getUser(req);
    let list = [...user.activity];
    if (req.query.kind) {
      list = list.filter((a) => a.kind === req.query.kind);
    }
    res.json(list);
  });

  // --- Notifications ---
  app.get('/api/notifications', requireAuth, (_req, res) => {
    res.json([]);
  });

  // --- Briefings ---
  app.get('/api/briefings/status', requireAuth, (req, res) => {
    const user = getUser(req);
    res.json({
      usedToday: user.aiUsageToday,
      dailyLimit: 3,
      monthlyCapReached: false,
      cooldownSeconds: 0,
      nextAllowedAt: null,
      available: true,
      provider: 'preview',
      model: null,
      generating: false,
      reason: null,
    });
  });

  app.get('/api/briefings/latest', requireAuth, (req, res) => {
    const user = getUser(req);
    const latest = user.aiReports[0] ?? null;
    res.json(latest);
  });

  app.get('/api/briefings', requireAuth, (req, res) => {
    const user = getUser(req);
    res.json(
      user.aiReports.map((r) => ({
        id: r.id,
        createdAt: r.createdAt,
        status: r.status,
        itemCount: r.items.length,
        provider: r.provider,
        model: r.model,
      })),
    );
  });

  app.get('/api/briefings/:id', requireAuth, (req, res) => {
    const user = getUser(req);
    const report = user.aiReports.find((r) => r.id === req.params.id);
    if (!report)
      return res.status(404).json({ error: { code: 'not_found', message: 'Briefing not found' } });
    res.json(report);
  });

  app.post('/api/briefings', requireAuth, (req, res) => {
    const user = getUser(req);
    if (user.aiUsageToday >= 3) {
      return res.status(429).json({
        error: {
          code: 'quota_exceeded',
          message: 'You have reached your limit of 3 briefings today.',
        },
      });
    }

    const facts = [
      {
        id: 'f-1',
        kind: 'projects',
        statement: `You have ${user.projects.length} active project(s) in DevDesk.`,
        href: '/projects',
      },
      {
        id: 'f-2',
        kind: 'tasks',
        statement: `You have ${user.tasks.filter((t) => t.status !== 'done').length} open task(s) needing attention.`,
        href: '/tasks',
      },
      {
        id: 'f-3',
        kind: 'monitors',
        statement: `All ${user.monitors.length} monitored website(s) are reporting healthy.`,
        href: '/monitoring',
      },
    ];

    const report = {
      id: `rep-${Date.now()}`,
      userId: user.id,
      provider: 'preview' as const,
      model: null,
      status: 'succeeded' as const,
      createdAt: new Date().toISOString(),
      errorMessage: null,
      items: [
        {
          text: `You currently have ${user.projects.length} active project(s) tracked.`,
          sourceIds: ['f-1'],
        },
        {
          text: `${user.tasks.filter((t) => t.status !== 'done').length} task(s) are waiting to be worked on.`,
          sourceIds: ['f-2'],
        },
      ],
      facts,
      notCovered: [],
      droppedItems: 0,
    };

    user.aiUsageToday += 1;
    user.aiReports.unshift(report);
    res.status(201).json({ briefing: report, reused: false });
  });

  return app;
}

const PORT = Number(process.env.PORT || 4000);

if (process.argv[1] && process.argv[1].endsWith('test-server.ts')) {
  const app = createTestApp();
  const server = http.createServer(app);
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`[E2E API] DevDesk mock test API server listening on http://127.0.0.1:${PORT}`);
  });
}
