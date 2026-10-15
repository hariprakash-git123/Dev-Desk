import type { SessionInfo } from '@devdesk/shared';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { toDateKey } from './lib/format';

// ---- A scripted stand-in for the DevDesk API ----

/** What /session answers. Null simulates the API being down. */
let sessionResponse: SessionInfo | null;
/**
 * Answers keyed by "METHOD /path". A value is sent as JSON; a function gets the
 * request body and may return a Response for errors. Anything else is a 404.
 */
let api: Record<string, unknown>;
/** Every request made, in order, as "METHOD /path". */
let calls: string[];
/** The JSON body of the most recent request for each key. */
let bodies: Record<string, unknown>;

const signedIn: SessionInfo = {
  user: { id: 'u1', name: 'Asha Rao', githubLogin: 'asha' },
  signInAvailable: true,
};

const fail = (status: number, code: string, message: string, fields?: Record<string, string>) =>
  Response.json({ error: { code, message, fields } }, { status });

beforeEach(() => {
  sessionResponse = { user: null, signInAvailable: false };
  api = {};
  calls = [];
  bodies = {};
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      if (!sessionResponse) throw new TypeError('Failed to fetch');
      const key = (init?.method ?? 'GET') + ' ' + input.replace(/^\/api/, '');
      const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push(key);
      bodies[key] = body;
      if (key === 'GET /session') return Response.json(sessionResponse);
      if (!(key in api)) return fail(404, 'not_found', 'That repository was not found.');
      const answer = api[key];
      const value: unknown = typeof answer === 'function' ? answer(body) : answer;
      if (value instanceof Response) return value;
      return value === undefined ? new Response(null, { status: 204 }) : Response.json(value);
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

const day = (offset: number) => toDateKey(new Date(Date.now() + offset * 86_400_000));

const repository = {
  id: 'r1',
  owner: 'asha',
  name: 'storefront',
  description: 'The shop',
  private: true,
  defaultBranch: 'main',
  language: 'TypeScript',
  openIssues: 1,
  openPulls: 1,
  stars: 4,
  lastCommitAt: null,
  htmlUrl: 'https://github.com/asha/storefront',
  syncedAt: new Date().toISOString(),
};
const issue = {
  id: 'i1',
  repositoryId: 'r1',
  number: 7,
  title: 'Cart total is wrong',
  state: 'open',
  author: 'sam',
  labels: ['bug'],
  comments: 0,
  updatedAt: new Date().toISOString(),
  htmlUrl: 'https://github.com/asha/storefront/issues/7',
};
const pull = {
  id: 'p1',
  repositoryId: 'r1',
  number: 8,
  title: 'Fix cart total',
  state: 'open',
  draft: true,
  author: 'sam',
  review: null,
  checks: null,
  updatedAt: new Date().toISOString(),
  htmlUrl: 'https://github.com/asha/storefront/pull/8',
};
const project = {
  id: 'pr1',
  name: 'Checkout rebuild',
  description: 'Fix pricing before the sale',
  status: 'active',
  repositoryIds: [],
};
const task = {
  id: 't1',
  projectId: 'pr1',
  repositoryId: null,
  title: 'Write the release notes',
  priority: 'medium',
  status: 'todo',
  dueAt: null,
  createdAt: new Date().toISOString(),
};
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const checkAt = (minutes: number, outcome: 'up' | 'down' = 'up') => ({
  id: `c${minutes}`,
  monitorId: 'm1',
  outcome,
  statusCode: outcome === 'up' ? 200 : 503,
  responseMs: outcome === 'up' ? 140 : 90,
  failureReason: outcome === 'up' ? null : 'Server responded with 503 Service Unavailable.',
  checkedAt: minutesAgo(minutes),
});
const site = (overrides: Record<string, unknown> = {}) => ({
  id: 'm1',
  projectId: null,
  name: 'Shop',
  url: 'https://shop.example.com/health',
  intervalSeconds: 300,
  enabled: true,
  lastCheckedAt: minutesAgo(2),
  recentChecks: [checkAt(2), checkAt(7)],
  openIncident: null,
  ...overrides,
});
const briefingStatus = (overrides: Record<string, unknown> = {}) => ({
  provider: 'preview',
  available: true,
  reason: null,
  model: null,
  usedToday: 0,
  dailyLimit: 3,
  nextAllowedAt: null,
  monthlyCapReached: false,
  generating: false,
  ...overrides,
});
const facts = [
  {
    id: 'F1',
    kind: 'task',
    label: 'Task: Write release notes',
    statement:
      'Task “Write release notes” in project Main is 1 day overdue: it was due on 2026-10-14.',
    href: '/projects/pr1',
    numbers: [1],
    dates: [],
    statuses: ['overdue'],
    names: [],
  },
  {
    id: 'F2',
    kind: 'activity',
    label: 'Activity: octo/site',
    statement: 'In octo/site, Pull request #2 opened: “Fix footer” on 2026-10-15.',
    href: 'https://github.com/octo/site/pull/2',
    numbers: [2],
    dates: [],
    statuses: [],
    names: [],
  },
];
const briefingReport = (overrides: Record<string, unknown> = {}) => ({
  id: 'b1',
  provider: 'preview',
  model: null,
  status: 'succeeded',
  createdAt: new Date().toISOString(),
  facts,
  items: [{ text: facts[0]!.statement, sourceIds: ['F1'] }],
  notCovered: ['No sites are monitored, so site health is not covered.'],
  droppedItems: 0,
  errorMessage: null,
  ...overrides,
});
const event = (id: string, kind: string, title: string, minutesAgo: number) => ({
  id,
  kind,
  title,
  detail: `detail of ${title}`,
  repositoryId: null,
  occurredAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
  href: '/projects/pr1',
});

/** Signs in and scripts the lists most pages load. Tests override what they need. */
function signInWith(overrides: Record<string, unknown> = {}) {
  sessionResponse = signedIn;
  api = {
    'GET /repositories': [],
    'GET /projects': [],
    'GET /tasks': [],
    'GET /activity?limit=30': [],
    'GET /activity?limit=6': [],
    'GET /monitors': [],
    'GET /notifications/unread-count': { count: 0 },
    ...overrides,
  };
}

describe('signed out', () => {
  it.each([
    ['/', 'Sign in to see your day'],
    ['/projects', 'Sign in to see your projects'],
    ['/projects/pr1', 'Sign in to see your projects'],
    ['/tasks', 'Sign in to see your tasks'],
    ['/activity', 'Sign in to see your activity'],
    ['/repositories', 'Sign in to see your repositories'],
    ['/issues', 'Sign in to see your issues and pull requests'],
    ['/monitoring', 'Sign in to see your monitored sites'],
    ['/monitoring/m1', 'Sign in to see your monitored sites'],
    ['/briefing', 'Sign in to see your briefing'],
  ])('%s asks the visitor to sign in and requests no private data', async (path, message) => {
    renderAt(path);
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(calls).toEqual(['GET /session']);
    expect(screen.queryByText('Sample data.')).not.toBeInTheDocument();
  });

  it('says so when the API is not answering', async () => {
    sessionResponse = null;
    renderAt('/tasks');
    expect(await screen.findByText('The DevDesk API is not answering')).toBeInTheDocument();
  });
});

describe('sample data banner', () => {
  it.each([
    '/',
    '/projects',
    '/tasks',
    '/activity',
    '/repositories',
    '/issues',
    '/monitoring',
    '/briefing',
    '/settings',
  ])('is not shown on %s, which shows real data', async (path) => {
    signInWith({
      'GET /github/available-repos': { manageAccessUrl: null, repositories: [] },
      'GET /briefings/status': briefingStatus(),
      'GET /briefings/latest': null,
      'GET /briefings': [],
    });
    renderAt(path);
    await waitFor(() => expect(calls.length).toBeGreaterThan(1));
    expect(screen.queryByText('Sample data.')).not.toBeInTheDocument();
  });
});

describe('Today', () => {
  it('lists overdue tasks before tasks due today, from real data', async () => {
    signInWith({
      'GET /projects': [project],
      'GET /tasks': [
        { ...task, id: 't-today', title: 'Due today task', dueAt: day(0) },
        { ...task, id: 't-late', title: 'Late task', dueAt: day(-2) },
        { ...task, id: 't-done', title: 'Finished late', dueAt: day(-5), status: 'done' },
        { ...task, id: 't-soon', title: 'Soon task', dueAt: day(3) },
      ],
    });
    renderAt('/');
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent(
      '2 things need you today.',
    );
    const items = within(screen.getByRole('region', { name: 'Needs attention' })).getAllByRole(
      'listitem',
    );
    expect(items.map((item) => item.textContent)).toEqual([
      expect.stringContaining('Late task'),
      expect.stringContaining('Due today task'),
    ]);
    expect(screen.queryByText('Finished late')).not.toBeInTheDocument();
    expect(screen.getByText('No sites monitored yet')).toBeInTheDocument();
  });

  it('lists the overdue task above today’s task in the due panel, with no-date tasks left out', async () => {
    signInWith({
      'GET /projects': [project],
      // Deliberately out of order, as an API could return them.
      'GET /tasks': [
        { ...task, id: 't-none', title: 'No due date task', dueAt: null },
        { ...task, id: 't-soon', title: 'Soon task', dueAt: day(3) },
        { ...task, id: 't-today', title: 'Due today task', dueAt: day(0) },
        { ...task, id: 't-done', title: 'Finished late', dueAt: day(-5), status: 'done' },
        { ...task, id: 't-late', title: 'Late task', dueAt: day(-1) },
        { ...task, id: 't-far', title: 'Far away task', dueAt: day(30) },
      ],
    });
    renderAt('/');
    const heading = await screen.findByRole('heading', { name: 'Overdue and due this week' });
    const panel = heading.closest('section')!;
    const rows = within(panel).getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining('Late task'),
      expect.stringContaining('Due today task'),
      expect.stringContaining('Soon task'),
    ]);
    expect(rows[0]).toHaveTextContent('Due yesterday');
    expect(rows[1]).toHaveTextContent('Due today');
  });

  it('shows a calm empty state for a new account', async () => {
    signInWith();
    renderAt('/');
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent(
      'Nothing needs you right now.',
    );
    expect(screen.getByText('Nothing overdue or due this week')).toBeInTheDocument();
    expect(screen.getByText('No activity yet')).toBeInTheDocument();
  });

  it('counts open pull requests and still loads when GitHub fails for one repository', async () => {
    signInWith({
      'GET /repositories': [repository, { ...repository, id: 'r2', name: 'docs' }],
      'GET /repositories/r1/pulls': [pull],
      'GET /repositories/r2/pulls': () =>
        fail(502, 'github_unreachable', 'GitHub could not be reached.'),
      'GET /activity?limit=6': [event('e1', 'task', 'Task created', 5)],
    });
    renderAt('/');
    expect(await screen.findByText(/across 2 tracked repositories/)).toBeInTheDocument();
    expect(screen.getByText(/this may be low/)).toBeInTheDocument();
    expect(screen.getByText('Task created')).toBeInTheDocument();
  });

  it('shows an error with a retry when the API fails', async () => {
    signInWith({
      'GET /tasks': () => fail(500, 'internal_error', 'Something went wrong on the server.'),
    });
    renderAt('/');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Something went wrong on the server.',
    );
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

describe('Projects', () => {
  it('invites a new user to create the first project', async () => {
    signInWith();
    renderAt('/projects');
    expect(await screen.findByText('No projects yet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create your first project' })).toBeInTheDocument();
  });

  it('validates, then creates a project with its linked repositories', async () => {
    signInWith({
      'GET /repositories': [repository],
      'POST /projects': { ...project, id: 'new1', repositoryIds: ['r1'] },
      'GET /projects/new1': { ...project, id: 'new1', repositoryIds: ['r1'] },
      'GET /tasks?projectId=new1': [],
    });
    const user = userEvent.setup();
    renderAt('/projects');
    await user.click(await screen.findByRole('button', { name: 'Create your first project' }));

    await user.click(screen.getByRole('button', { name: 'Create project' }));
    expect(screen.getByText('Enter a project name.')).toBeInTheDocument();
    expect(calls).not.toContain('POST /projects');

    await user.type(screen.getByLabelText('Project name'), '  Checkout rebuild ');
    await user.click(screen.getByLabelText('asha/storefront'));
    await user.click(screen.getByRole('button', { name: 'Create project' }));

    await waitFor(() => expect(calls).toContain('POST /projects'));
    expect(bodies['POST /projects']).toEqual({
      name: 'Checkout rebuild',
      description: '',
      status: 'active',
      repositoryIds: ['r1'],
    });
    // Lands on the new project's page.
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Checkout rebuild' }),
    ).toBeInTheDocument();
    expect(calls).toContain('GET /projects/new1');
  });

  it('keeps what was typed and shows the server’s message when a save fails', async () => {
    signInWith({
      'POST /projects': () =>
        fail(400, 'invalid_input', 'Some fields are not valid.', {
          name: 'That name is already taken.',
        }),
    });
    const user = userEvent.setup();
    renderAt('/projects');
    await user.click(await screen.findByRole('button', { name: 'Create your first project' }));
    await user.type(screen.getByLabelText('Project name'), 'Docs refresh');
    await user.type(screen.getByLabelText('Description (optional)'), 'Bring docs up to date');
    await user.click(screen.getByRole('button', { name: 'Create project' }));

    expect(await screen.findByText('That name is already taken.')).toBeInTheDocument();
    expect(screen.getByLabelText('Project name')).toHaveValue('Docs refresh');
    expect(screen.getByLabelText('Project name')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Description (optional)')).toHaveValue('Bring docs up to date');
  });

  it('shows a general error beside the button and keeps the form', async () => {
    signInWith({
      'POST /projects': () => fail(500, 'internal_error', 'Something went wrong on the server.'),
    });
    const user = userEvent.setup();
    renderAt('/projects');
    await user.click(await screen.findByRole('button', { name: 'Create your first project' }));
    await user.type(screen.getByLabelText('Project name'), 'Docs refresh');
    await user.click(screen.getByRole('button', { name: 'Create project' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Something went wrong on the server.',
    );
    expect(screen.getByLabelText('Project name')).toHaveValue('Docs refresh');
  });

  it('lists projects with task progress', async () => {
    signInWith({
      'GET /projects': [project],
      'GET /tasks': [task, { ...task, id: 't2', status: 'done' }],
    });
    renderAt('/projects');
    expect(await screen.findByText('Checkout rebuild')).toBeInTheDocument();
    expect(screen.getByText('1 of 2 tasks done')).toBeInTheDocument();
  });

  const projectPage = (overrides: Record<string, unknown> = {}) =>
    signInWith({
      'GET /repositories': [repository],
      'GET /projects': [project],
      'GET /projects/pr1': project,
      'GET /tasks?projectId=pr1': [task],
      ...overrides,
    });

  it('edits a project, sending the changed fields and links', async () => {
    projectPage({ 'PATCH /projects/pr1': { ...project, status: 'paused' } });
    const user = userEvent.setup();
    renderAt('/projects/pr1');
    await user.click(await screen.findByRole('button', { name: 'Edit project' }));
    expect(screen.getByLabelText('Project name')).toHaveValue('Checkout rebuild');
    await user.selectOptions(screen.getByLabelText('Status'), 'paused');
    await user.click(screen.getByLabelText('asha/storefront'));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(calls).toContain('PATCH /projects/pr1'));
    expect(bodies['PATCH /projects/pr1']).toMatchObject({
      status: 'paused',
      repositoryIds: ['r1'],
    });
  });

  it('deletes a project only after confirmation', async () => {
    projectPage({ 'DELETE /projects/pr1': undefined });
    const user = userEvent.setup();
    renderAt('/projects/pr1');
    await user.click(await screen.findByRole('button', { name: 'Delete project' }));
    expect(calls).not.toContain('DELETE /projects/pr1');

    await user.click(screen.getByRole('button', { name: 'Delete project and its 1 task' }));
    await waitFor(() => expect(calls).toContain('DELETE /projects/pr1'));
    expect(await screen.findByRole('heading', { level: 1, name: 'Projects' })).toBeInTheDocument();
  });

  it('can back out of deleting', async () => {
    projectPage();
    const user = userEvent.setup();
    renderAt('/projects/pr1');
    await user.click(await screen.findByRole('button', { name: 'Delete project' }));
    await user.click(screen.getByRole('button', { name: 'Keep project' }));
    expect(screen.getByRole('button', { name: 'Edit project' })).toBeInTheDocument();
    expect(calls).not.toContain('DELETE /projects/pr1');
  });

  it('shows not found for a project that does not exist or is not yours', async () => {
    signInWith({
      'GET /projects/other': () => fail(404, 'not_found', 'That project was not found.'),
    });
    renderAt('/projects/other');
    expect(await screen.findByRole('alert')).toHaveTextContent('That project was not found.');
  });

  it('lists only the sites linked to this project', async () => {
    projectPage({
      'GET /monitors': [
        site({ id: 'm1', name: 'Shop', projectId: 'pr1' }),
        site({ id: 'm2', name: 'Unrelated blog', projectId: null }),
      ],
    });
    renderAt('/projects/pr1');
    expect(await screen.findByText('Shop')).toBeInTheDocument();
    expect(screen.queryByText('Unrelated blog')).not.toBeInTheDocument();
  });
});

describe('Tasks', () => {
  it('asks for a project before a task can be added', async () => {
    signInWith();
    renderAt('/tasks');
    expect(await screen.findByText('Create a project first')).toBeInTheDocument();
    expect(screen.getByText('No tasks yet')).toBeInTheDocument();
  });

  it('rejects an empty title, then saves a valid task to the API', async () => {
    signInWith({ 'GET /projects': [project], 'POST /tasks': task });
    const user = userEvent.setup();
    renderAt('/tasks');
    const add = await screen.findByRole('button', { name: 'Add task' });

    await user.click(add);
    expect(screen.getByText('Enter a task title.')).toBeInTheDocument();
    expect(screen.getByLabelText('Task')).toHaveAttribute('aria-invalid', 'true');
    expect(calls).not.toContain('POST /tasks');

    await user.type(screen.getByLabelText('Task'), 'Write the release notes');
    await user.selectOptions(screen.getByLabelText('Priority'), 'high');
    api['GET /tasks'] = [task];
    await user.click(add);

    await waitFor(() => expect(calls).toContain('POST /tasks'));
    expect(bodies['POST /tasks']).toEqual({
      title: 'Write the release notes',
      projectId: 'pr1',
      repositoryId: null,
      priority: 'high',
      dueAt: null,
    });
    // The list is re-read from the API, and the title field is cleared for the next task.
    expect(await screen.findByText('Write the release notes')).toBeInTheDocument();
    expect(screen.getByLabelText('Task')).toHaveValue('');
    expect(screen.queryByText('Enter a task title.')).not.toBeInTheDocument();
  });

  it('keeps the typed task when the save fails', async () => {
    signInWith({
      'GET /projects': [project],
      'POST /tasks': () => fail(404, 'not_found', 'That project was not found.'),
    });
    const user = userEvent.setup();
    renderAt('/tasks');
    await user.type(await screen.findByLabelText('Task'), 'Do not lose me');
    await user.click(screen.getByRole('button', { name: 'Add task' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That project was not found.');
    expect(screen.getByLabelText('Task')).toHaveValue('Do not lose me');
  });

  const taskPage = (overrides: Record<string, unknown> = {}) =>
    signInWith({ 'GET /projects': [project], 'GET /tasks': [task], ...overrides });

  it('changes a task’s status through the API', async () => {
    taskPage({ 'PATCH /tasks/t1': { ...task, status: 'done' } });
    const user = userEvent.setup();
    renderAt('/tasks');
    await user.selectOptions(
      await screen.findByLabelText('Status of "Write the release notes"'),
      'done',
    );
    await waitFor(() => expect(calls).toContain('PATCH /tasks/t1'));
    expect(bodies['PATCH /tasks/t1']).toEqual({ status: 'done' });
  });

  it('reports a failed status change on the task itself', async () => {
    taskPage({
      'PATCH /tasks/t1': () => fail(500, 'internal_error', 'Something went wrong on the server.'),
    });
    const user = userEvent.setup();
    renderAt('/tasks');
    await user.selectOptions(
      await screen.findByLabelText('Status of "Write the release notes"'),
      'done',
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Something went wrong on the server.',
    );
    expect(screen.getByText('Write the release notes')).toBeInTheDocument();
  });

  it('edits a task in place', async () => {
    taskPage({ 'PATCH /tasks/t1': { ...task, title: 'Publish the release notes' } });
    const user = userEvent.setup();
    renderAt('/tasks');
    await user.click(await screen.findByRole('button', { name: 'Edit "Write the release notes"' }));

    const row = screen.getByRole('button', { name: 'Save changes' }).closest('li')!;
    const title = within(row).getByLabelText('Task');
    expect(title).toHaveValue('Write the release notes');
    await user.clear(title);
    await user.type(title, 'Publish the release notes');
    await user.click(within(row).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(calls).toContain('PATCH /tasks/t1'));
    expect(bodies['PATCH /tasks/t1']).toMatchObject({
      title: 'Publish the release notes',
      status: 'todo',
    });
  });

  it('deletes a task only after confirmation', async () => {
    taskPage({ 'DELETE /tasks/t1': undefined });
    const user = userEvent.setup();
    renderAt('/tasks');
    await user.click(
      await screen.findByRole('button', { name: 'Delete "Write the release notes"' }),
    );
    expect(calls).not.toContain('DELETE /tasks/t1');
    await user.click(screen.getByRole('button', { name: 'Delete task' }));
    await waitFor(() => expect(calls).toContain('DELETE /tasks/t1'));
  });

  it('filters by status and searches by title', async () => {
    taskPage({
      'GET /tasks': [task, { ...task, id: 't2', title: 'Old finished thing', status: 'done' }],
    });
    const user = userEvent.setup();
    renderAt('/tasks');
    expect(await screen.findByText('Write the release notes')).toBeInTheDocument();
    expect(screen.queryByText('Old finished thing')).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Filter by status'), 'all');
    expect(screen.getByText('Old finished thing')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Search tasks'), 'nothing like this');
    expect(screen.getByText('No tasks match')).toBeInTheDocument();
  });

  it('switches to the sign-in prompt when the session has expired', async () => {
    signInWith({
      'GET /projects': [project],
      'GET /tasks': () => {
        // From now on the API no longer recognises the session.
        sessionResponse = { user: null, signInAvailable: true };
        return fail(401, 'unauthenticated', 'Sign in to continue.');
      },
    });
    renderAt('/tasks');
    expect(await screen.findByText('Sign in to see your tasks')).toBeInTheDocument();
  });
});

describe('Activity', () => {
  it('explains what will appear when there is nothing yet', async () => {
    signInWith();
    renderAt('/activity');
    expect(await screen.findByText('No activity yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Choose repositories in Settings' })).toBeVisible();
  });

  it('shows events, linking GitHub events out and DevDesk events in', async () => {
    signInWith({
      'GET /repositories': [repository],
      'GET /activity?limit=30': [
        event('e1', 'task', 'Task created', 1),
        {
          ...event('e2', 'commit', 'Recalculate totals', 5),
          repositoryId: 'r1',
          href: 'https://github.com/asha/storefront/commit/abc',
        },
      ],
    });
    renderAt('/activity');
    const inApp = (await screen.findByText('Task created')).closest('a')!;
    expect(inApp).toHaveAttribute('href', '/projects/pr1');
    const external = screen.getByText('Recalculate totals').closest('a')!;
    expect(external).toHaveAttribute('href', 'https://github.com/asha/storefront/commit/abc');
    expect(external).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByText('That is everything recorded so far.')).toBeInTheDocument();
  });

  it('asks the server for one type when the filter changes', async () => {
    signInWith({
      'GET /activity?limit=30': [
        event('e1', 'task', 'Task created', 1),
        event('e2', 'project', 'Project created', 2),
      ],
      'GET /activity?limit=30&kind=project': [event('e2', 'project', 'Project created', 2)],
    });
    const user = userEvent.setup();
    renderAt('/activity');
    await screen.findByText('Task created');
    await user.selectOptions(screen.getByLabelText('Filter by type'), 'project');
    await waitFor(() => expect(calls).toContain('GET /activity?limit=30&kind=project'));
    await waitFor(() => expect(screen.queryByText('Task created')).not.toBeInTheDocument());
    expect(screen.getByText('Project created')).toBeInTheDocument();
  });

  it('loads older events from the cursor of the last one shown', async () => {
    const firstPage = Array.from({ length: 30 }, (_, i) =>
      event(`00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, 'task', `Event ${i}`, i),
    );
    const last = firstPage[29]!;
    const cursor = encodeURIComponent(`${last.occurredAt}_${last.id}`);
    signInWith({
      'GET /activity?limit=30': firstPage,
      [`GET /activity?limit=30&before=${cursor}`]: [event('older', 'task', 'An older event', 99)],
    });
    const user = userEvent.setup();
    renderAt('/activity');
    await user.click(await screen.findByRole('button', { name: 'Load more' }));

    expect(await screen.findByText('An older event')).toBeInTheDocument();
    expect(screen.getByText('Event 0')).toBeInTheDocument();
    expect(screen.getByText('31 loaded')).toBeInTheDocument();
    // A short page means the end was reached.
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });

  it('searches only the events already loaded, and says so', async () => {
    signInWith({
      'GET /activity?limit=30': [
        event('e1', 'task', 'Task created', 1),
        event('e2', 'project', 'Project created', 2),
      ],
    });
    const user = userEvent.setup();
    renderAt('/activity');
    await screen.findByText('Task created');
    const before = calls.length;

    await user.type(screen.getByLabelText('Search loaded activity'), 'project');
    expect(screen.queryByText('Task created')).not.toBeInTheDocument();
    expect(screen.getByText('Project created')).toBeInTheDocument();
    expect(calls.length).toBe(before);

    await user.clear(screen.getByLabelText('Search loaded activity'));
    await user.type(screen.getByLabelText('Search loaded activity'), 'zzz');
    expect(screen.getByText(/Search covers the 2 events loaded so far/)).toBeInTheDocument();
  });

  it('refreshes stale repositories from GitHub, then re-reads the feed', async () => {
    signInWith({
      'GET /repositories': [{ ...repository, syncedAt: null }],
      'POST /repositories/r1/sync': repository,
    });
    const user = userEvent.setup();
    renderAt('/activity');
    await user.click(await screen.findByRole('button', { name: 'Refresh from GitHub' }));
    await waitFor(() => expect(calls).toContain('POST /repositories/r1/sync'));
    await waitFor(() =>
      expect(calls.filter((key) => key === 'GET /activity?limit=30')).toHaveLength(2),
    );
  });

  it('reports a GitHub rate limit without losing the events already shown', async () => {
    signInWith({
      'GET /repositories': [{ ...repository, syncedAt: null }],
      'GET /activity?limit=30': [event('e1', 'task', 'Task created', 1)],
      'POST /repositories/r1/sync': () =>
        fail(503, 'github_rate_limited', 'GitHub is limiting requests for now.'),
    });
    const user = userEvent.setup();
    renderAt('/activity');
    await user.click(await screen.findByRole('button', { name: 'Refresh from GitHub' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'GitHub is limiting requests for now.',
    );
    expect(screen.getByText('Task created')).toBeInTheDocument();
  });
});

describe('GitHub pages (Phase 3 regression)', () => {
  it('points a signed-in user with no repositories to Settings', async () => {
    signInWith();
    renderAt('/repositories');
    expect(await screen.findByText('No repositories tracked yet')).toBeInTheDocument();
  });

  it('lists tracked repositories from the API', async () => {
    signInWith({ 'GET /repositories': [repository] });
    renderAt('/repositories');
    expect(await screen.findByText('storefront')).toBeInTheDocument();
    expect(screen.getByText('Private')).toBeInTheDocument();
    expect(screen.getByText('no pushes yet')).toBeInTheDocument();
  });

  const repositoryPage = (overrides: Record<string, unknown> = {}) =>
    signInWith({
      'GET /repositories/r1': repository,
      'GET /repositories/r1/issues': [issue],
      'GET /repositories/r1/pulls': [pull],
      'GET /activity?repositoryId=r1&limit=15': [],
      ...overrides,
    });

  it('shows a repository with issues and pull requests that link to GitHub', async () => {
    repositoryPage();
    renderAt('/repositories/r1');
    const link = await screen.findByRole('link', { name: /Cart total is wrong/ });
    expect(link).toHaveAttribute('href', issue.htmlUrl);
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByText('Draft')).toBeInTheDocument();
    // Review and check status are unknown, so no badge claims either way.
    expect(screen.queryByText(/Needs review|Checks/)).not.toBeInTheDocument();
    // Fresh data is not re-synced on open.
    expect(calls).not.toContain('POST /repositories/r1/sync');
  });

  it('refreshes from GitHub once when the stored data is stale', async () => {
    repositoryPage({
      'GET /repositories/r1': { ...repository, syncedAt: null },
      'GET /repositories/r1/issues': [],
      'POST /repositories/r1/sync': repository,
    });
    renderAt('/repositories/r1');
    await screen.findByText('No open issues');
    await waitFor(() => expect(calls).toContain('POST /repositories/r1/sync'));
    expect(calls.filter((key) => key === 'POST /repositories/r1/sync')).toHaveLength(1);
  });

  it('shows an error with a retry for an unknown repository', async () => {
    signInWith();
    renderAt('/repositories/does-not-exist');
    expect(await screen.findByRole('alert')).toHaveTextContent('That repository was not found.');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('combines issues and pull requests across repositories', async () => {
    signInWith({
      'GET /repositories': [repository],
      'GET /repositories/r1/issues': [issue],
      'GET /repositories/r1/pulls': [pull],
    });
    const user = userEvent.setup();
    renderAt('/issues');
    expect(await screen.findByText('Fix cart total')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: /Issues/ }));
    expect(screen.getByText('Cart total is wrong')).toBeInTheDocument();
  });

  it('lets a signed-in user track a repository from Settings', async () => {
    signInWith({
      'GET /github/available-repos': {
        manageAccessUrl: 'https://github.com/apps/devdesk/installations/new',
        repositories: [
          {
            githubRepoId: '501',
            owner: 'asha',
            name: 'storefront',
            description: null,
            private: false,
            trackedId: null,
          },
        ],
      },
      'POST /repositories': repository,
    });
    const user = userEvent.setup();
    renderAt('/settings');
    await user.click(await screen.findByRole('button', { name: 'Track asha/storefront' }));
    await waitFor(() => expect(calls).toContain('POST /repositories'));
    expect(bodies['POST /repositories']).toEqual({ githubRepoId: '501' });
    expect(
      screen.getByRole('link', { name: /Change which repositories DevDesk can read/ }),
    ).toHaveAttribute('href', 'https://github.com/apps/devdesk/installations/new');
  });

  it('explains how to share repositories when GitHub has shared none', async () => {
    signInWith({ 'GET /github/available-repos': { manageAccessUrl: null, repositories: [] } });
    renderAt('/settings');
    expect(
      await screen.findByText('GitHub has not shared any repositories with DevDesk yet'),
    ).toBeInTheDocument();
  });
});

describe('Settings and sign-in (Phase 2 regression)', () => {
  it('keeps sign-in switched off until the API has GitHub credentials', async () => {
    renderAt('/settings');
    expect(await screen.findByRole('button', { name: 'Sign in with GitHub' })).toBeDisabled();
    expect(screen.getByText(/no GitHub App credentials yet/)).toBeInTheDocument();
  });

  it('links to the API sign-in endpoint once sign-in is available', async () => {
    sessionResponse = { user: null, signInAvailable: true };
    renderAt('/settings');
    const link = await screen.findByRole('link', { name: 'Sign in with GitHub' });
    expect(link).toHaveAttribute('href', '/api/auth/github/start');
  });

  it('shows the signed-in user with sign-out and a confirmed account deletion', async () => {
    signInWith({ 'GET /github/available-repos': { manageAccessUrl: null, repositories: [] } });
    const user = userEvent.setup();
    renderAt('/settings');
    expect(await screen.findByText(/Signed in with GitHub as @asha/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'Delete account' }));
    expect(screen.getByRole('button', { name: 'Delete everything' })).toBeInTheDocument();
    expect(calls).not.toContain('DELETE /me');
  });

  it('explains how to start the API when it is not answering', async () => {
    sessionResponse = null;
    renderAt('/settings');
    expect(await screen.findByText('The DevDesk API is not answering')).toBeInTheDocument();
  });

  it('explains a failed sign-in', async () => {
    renderAt('/settings?signin=failed');
    expect(await screen.findByRole('alert')).toHaveTextContent('Sign-in did not complete');
  });

  it('shows a not-found page for an unknown address', () => {
    renderAt('/nope');
    expect(screen.getByText('This page does not exist')).toBeInTheDocument();
  });
});

describe('Monitoring', () => {
  it('explains how to start when no site is monitored', async () => {
    signInWith();
    renderAt('/monitoring');
    expect(await screen.findByText('No sites monitored yet')).toBeInTheDocument();
    expect(screen.getByText('Sites (0 of 5)')).toBeInTheDocument();
  });

  it('refuses a private network address in the browser, before asking the server', async () => {
    signInWith();
    const user = userEvent.setup();
    renderAt('/monitoring');
    await user.type(await screen.findByLabelText('Name'), 'Router');
    await user.type(screen.getByLabelText('URL'), 'http://192.168.1.1');
    await user.click(screen.getByRole('button', { name: 'Add site' }));
    expect(
      screen.getByText('Local and private network addresses cannot be monitored.'),
    ).toBeInTheDocument();
    expect(calls).not.toContain('POST /monitors');
  });

  it('adds a site through the API with the chosen project and interval', async () => {
    signInWith({ 'GET /projects': [project], 'POST /monitors': site() });
    const user = userEvent.setup();
    renderAt('/monitoring');
    await user.type(await screen.findByLabelText('Name'), 'Shop');
    await user.type(screen.getByLabelText('URL'), 'https://shop.example.com/health');
    await user.selectOptions(screen.getByLabelText('Project (optional)'), 'pr1');
    await user.selectOptions(screen.getByLabelText('Check'), '900');
    await user.click(screen.getByRole('button', { name: 'Add site' }));
    await waitFor(() => expect(calls).toContain('POST /monitors'));
    expect(bodies['POST /monitors']).toEqual({
      name: 'Shop',
      url: 'https://shop.example.com/health',
      projectId: 'pr1',
      intervalSeconds: 900,
    });
  });

  it('shows the server’s reason under the URL and keeps what was typed', async () => {
    signInWith({
      'POST /monitors': () =>
        fail(400, 'invalid_input', 'Some fields are not valid.', {
          url: 'Local and private network addresses cannot be monitored.',
        }),
    });
    const user = userEvent.setup();
    renderAt('/monitoring');
    await user.type(await screen.findByLabelText('Name'), 'Sneaky');
    await user.type(screen.getByLabelText('URL'), 'https://points-inside.example.com');
    await user.click(screen.getByRole('button', { name: 'Add site' }));
    expect(
      await screen.findByText('Local and private network addresses cannot be monitored.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('URL')).toHaveValue('https://points-inside.example.com');
    expect(screen.getByLabelText('URL')).toHaveAttribute('aria-invalid', 'true');
  });

  it('hides the form at the five-site limit', async () => {
    signInWith({
      'GET /monitors': Array.from({ length: 5 }, (_, i) =>
        site({ id: `m${i}`, name: `Site ${i}`, url: `https://s${i}.example.com/` }),
      ),
    });
    renderAt('/monitoring');
    expect(
      await screen.findByText('You are monitoring the maximum of 5 sites'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add site' })).not.toBeInTheDocument();
  });

  it.each([
    ['up', site(), 'Up'],
    ['down', site({ recentChecks: [checkAt(2, 'down'), checkAt(7)] }), 'Down'],
    ['stale', site({ recentChecks: [checkAt(60)], lastCheckedAt: minutesAgo(60) }), 'Stale'],
    ['not checked yet', site({ recentChecks: [], lastCheckedAt: null }), 'No checks yet'],
    ['paused', site({ enabled: false, recentChecks: [checkAt(60, 'down')] }), 'Paused'],
  ])('labels a site that is %s', async (_label, summary, badge) => {
    signInWith({ 'GET /monitors': [summary] });
    renderAt('/monitoring');
    const row = (await screen.findByText('Shop')).closest('a')!;
    expect(within(row).getByText(badge)).toBeInTheDocument();
  });

  const sitePage = (overrides: Record<string, unknown> = {}) =>
    signInWith({
      'GET /monitors/m1': site(),
      'GET /monitors/m1/checks': [checkAt(2), checkAt(7, 'down')],
      'GET /monitors/m1/incidents': [],
      ...overrides,
    });

  it('shows the check history and uptime from real checks', async () => {
    sitePage();
    renderAt('/monitoring/m1');
    expect(await screen.findByText('50.0%')).toBeInTheDocument();
    expect(screen.getByText('Server responded with 503 Service Unavailable.')).toBeInTheDocument();
    expect(screen.getByText('No incidents recorded')).toBeInTheDocument();
  });

  it('runs Check now on the server and reloads the page', async () => {
    sitePage({ 'POST /monitors/m1/check': site() });
    const user = userEvent.setup();
    renderAt('/monitoring/m1');
    await user.click(await screen.findByRole('button', { name: 'Check now' }));
    await waitFor(() => expect(calls).toContain('POST /monitors/m1/check'));
    await waitFor(() =>
      expect(calls.filter((key) => key === 'GET /monitors/m1/checks')).toHaveLength(2),
    );
  });

  it('explains the one-minute limit on Check now', async () => {
    sitePage({
      'POST /monitors/m1/check': () =>
        fail(429, 'check_cooldown', 'This site was just checked. Try again in 42 seconds.'),
    });
    const user = userEvent.setup();
    renderAt('/monitoring/m1');
    await user.click(await screen.findByRole('button', { name: 'Check now' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Try again in 42 seconds.');
  });

  it('pauses scheduled checks', async () => {
    sitePage({ 'PATCH /monitors/m1': site({ enabled: false }) });
    const user = userEvent.setup();
    renderAt('/monitoring/m1');
    await user.click(await screen.findByRole('button', { name: 'Pause checks' }));
    await waitFor(() => expect(calls).toContain('PATCH /monitors/m1'));
    expect(bodies['PATCH /monitors/m1']).toEqual({ enabled: false });
  });

  it('removes a site only after confirmation', async () => {
    sitePage({ 'DELETE /monitors/m1': undefined });
    const user = userEvent.setup();
    renderAt('/monitoring/m1');
    await user.click(await screen.findByRole('button', { name: 'Remove site' }));
    expect(calls).not.toContain('DELETE /monitors/m1');
    await user.click(screen.getByRole('button', { name: 'Remove Shop and its history' }));
    await waitFor(() => expect(calls).toContain('DELETE /monitors/m1'));
  });

  it('shows an open incident and flags stale data separately', async () => {
    sitePage({
      'GET /monitors/m1': site({ recentChecks: [checkAt(60, 'down')] }),
      'GET /monitors/m1/checks': [checkAt(60, 'down')],
      'GET /monitors/m1/incidents': [
        {
          id: 'i1',
          monitorId: 'm1',
          startedAt: minutesAgo(70),
          resolvedAt: null,
          cause: '3 checks in a row failed. Latest: Server responded with 503 Service Unavailable.',
        },
      ],
    });
    renderAt('/monitoring/m1');
    expect(await screen.findByText('Open')).toBeInTheDocument();
    expect(screen.getByText('Stale data.')).toBeInTheDocument();
  });
});

describe('Today with monitoring', () => {
  it('puts a site that is down at the top, and ignores paused sites', async () => {
    signInWith({
      'GET /tasks': [{ ...task, id: 't-late', title: 'Late task', dueAt: day(-1) }],
      'GET /monitors': [
        site({
          name: 'Orders API',
          recentChecks: [checkAt(2, 'down'), checkAt(7, 'down'), checkAt(12, 'down')],
          openIncident: {
            id: 'i1',
            monitorId: 'm1',
            startedAt: minutesAgo(12),
            resolvedAt: null,
            cause: '3 checks in a row failed.',
          },
        }),
        site({
          id: 'm2',
          name: 'Old staging',
          enabled: false,
          recentChecks: [checkAt(400, 'down')],
        }),
      ],
    });
    renderAt('/');
    const items = within(
      await screen.findByRole('region', { name: 'Needs attention' }),
    ).getAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toEqual([
      expect.stringContaining('Orders API is down'),
      expect.stringContaining('Late task'),
    ]);
    // The paused site is listed, but not as something that needs attention.
    expect(screen.getByText('Old staging')).toBeInTheDocument();
    expect(screen.getByText('Paused')).toBeInTheDocument();
  });
});

describe('Briefing', () => {
  const briefingPage = (overrides: Record<string, unknown> = {}) =>
    signInWith({
      'GET /briefings/status': briefingStatus(),
      'GET /briefings/latest': null,
      'GET /briefings': [],
      ...overrides,
    });

  it('explains when briefings are off and offers no way to generate', async () => {
    briefingPage({
      'GET /briefings/status': briefingStatus({
        provider: 'off',
        available: false,
        reason: 'Briefings are switched off on this server.',
      }),
    });
    renderAt('/briefing');
    expect(await screen.findByText('Briefings off')).toBeInTheDocument();
    expect(screen.getByText('Briefings are switched off on this server.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Generate briefing' })).toBeDisabled();
  });

  it('labels a preview briefing as not AI-written, and never as AI', async () => {
    briefingPage({ 'GET /briefings/latest': briefingReport() });
    renderAt('/briefing');
    expect(await screen.findByText('Preview — not AI-written')).toBeInTheDocument();
    expect(screen.getByText('Preview mode — not AI-written')).toBeInTheDocument();
    expect(screen.queryByText(/AI-written summary/)).not.toBeInTheDocument();
    expect(screen.queryByText(/AI briefings/)).not.toBeInTheDocument();
  });

  it('labels an AI briefing as AI-written, naming the model', async () => {
    briefingPage({
      'GET /briefings/status': briefingStatus({
        provider: 'anthropic',
        model: 'claude-sonnet-5-5',
      }),
      'GET /briefings/latest': briefingReport({
        provider: 'anthropic',
        model: 'claude-sonnet-5-5',
      }),
    });
    renderAt('/briefing');
    expect(await screen.findByText('AI-written summary — check the sources')).toBeInTheDocument();
    expect(screen.getByText(/Written by claude-sonnet-5-5/)).toBeInTheDocument();
    expect(screen.queryByText(/Preview — not AI-written/)).not.toBeInTheDocument();
  });

  it('shows the facts separately, with server-built links', async () => {
    briefingPage({ 'GET /briefings/latest': briefingReport() });
    renderAt('/briefing');
    const factList = await screen.findByRole('list', { name: 'Facts' });
    expect(within(factList).getAllByRole('listitem')).toHaveLength(2);
    expect(within(factList).getByRole('link', { name: 'Open in DevDesk' })).toHaveAttribute(
      'href',
      '/projects/pr1',
    );
    const github = within(factList).getByRole('link', { name: /Open on GitHub/ });
    expect(github).toHaveAttribute('href', 'https://github.com/octo/site/pull/2');
    expect(github).toHaveAttribute('rel', 'noopener noreferrer');
    // The summary's source chip points at the same record.
    const summary = screen.getByRole('list', { name: 'Summary' });
    expect(
      within(summary).getByRole('link', { name: /Source 1: Task: Write release notes/ }),
    ).toHaveAttribute('href', '/projects/pr1');
    expect(
      screen.getByText('No sites are monitored, so site health is not covered.'),
    ).toBeInTheDocument();
  });

  it('renders summary text as plain text, never as markup', async () => {
    briefingPage({
      'GET /briefings/latest': briefingReport({
        items: [{ text: '<img src=x onerror=alert(1)> plain', sourceIds: ['F1'] }],
      }),
    });
    const { container } = renderAt('/briefing');
    expect(await screen.findByText('<img src=x onerror=alert(1)> plain')).toBeInTheDocument();
    expect(container.querySelector('img')).toBeNull();
  });

  it('generates with the local date and shows the new briefing', async () => {
    briefingPage({ 'POST /briefings': { briefing: briefingReport(), reused: false } });
    const user = userEvent.setup();
    renderAt('/briefing');
    await user.click(await screen.findByRole('button', { name: 'Generate briefing' }));
    await waitFor(() => expect(calls).toContain('POST /briefings'));
    expect(bodies['POST /briefings']).toEqual({ today: toDateKey(new Date()) });
  });

  it('says so when nothing has changed and the last briefing is reused', async () => {
    briefingPage({ 'POST /briefings': { briefing: briefingReport(), reused: true } });
    const user = userEvent.setup();
    renderAt('/briefing');
    await user.click(await screen.findByRole('button', { name: 'Generate briefing' }));
    expect(
      await screen.findByText(/Nothing has changed since your last briefing/),
    ).toBeInTheDocument();
  });

  it('shows a limit message from the server', async () => {
    briefingPage({
      'POST /briefings': () =>
        fail(429, 'cooldown', 'You can generate another briefing in 9 minutes, at 10:40 UTC.'),
    });
    const user = userEvent.setup();
    renderAt('/briefing');
    await user.click(await screen.findByRole('button', { name: 'Generate briefing' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('in 9 minutes');
  });

  it('disables generating while a limit applies, and says until when', async () => {
    briefingPage({
      'GET /briefings/status': briefingStatus({
        usedToday: 3,
        nextAllowedAt: new Date(Date.now() + 3_600_000).toISOString(),
      }),
    });
    renderAt('/briefing');
    expect(await screen.findByText('3 of 3 used today')).toBeInTheDocument();
    expect(screen.getByText(/Next briefing available/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Generate briefing' })).toBeDisabled();
  });

  it('shows why a failed briefing failed, with the facts still visible', async () => {
    briefingPage({
      'GET /briefings/latest': briefingReport({
        provider: 'anthropic',
        model: 'claude-sonnet-5-5',
        status: 'failed',
        items: [],
        errorMessage: 'The AI service could not be reached. Try again later.',
      }),
    });
    renderAt('/briefing');
    expect(
      await screen.findByText('The AI service could not be reached. Try again later.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Facts' })).toBeInTheDocument();
  });

  it('counts sentences removed for lack of support', async () => {
    briefingPage({ 'GET /briefings/latest': briefingReport({ droppedItems: 2 }) });
    renderAt('/briefing');
    expect(
      await screen.findByText(/2 sentences were removed because the facts did not support them/),
    ).toBeInTheDocument();
  });
});

describe('notification bell', () => {
  const notification = (overrides: Record<string, unknown> = {}) => ({
    id: 'n1',
    type: 'incident_opened',
    title: 'Orders API is down',
    body: 'Server responded with 503 Service Unavailable.',
    href: '/monitoring/m1',
    createdAt: new Date().toISOString(),
    readAt: null,
    ...overrides,
  });

  it('is hidden when signed out', async () => {
    renderAt('/settings');
    await screen.findByText('Not signed in', { selector: 'p' });
    expect(screen.queryByRole('button', { name: /Notifications/ })).not.toBeInTheDocument();
  });

  it('shows the unread count, lists notifications and opens one, marking it read', async () => {
    signInWith({
      'GET /notifications/unread-count': { count: 2 },
      'GET /notifications?limit=10': [
        notification(),
        notification({
          id: 'n2',
          type: 'incident_resolved',
          title: 'Docs recovered',
          readAt: new Date().toISOString(),
        }),
      ],
      'POST /notifications/n1/read': notification({ readAt: new Date().toISOString() }),
      'GET /monitors/m1': site(),
      'GET /monitors/m1/checks': [],
      'GET /monitors/m1/incidents': [],
    });
    const user = userEvent.setup();
    renderAt('/');
    const bells = await screen.findAllByRole('button', { name: 'Notifications, 2 unread' });
    await user.click(bells[0]!);
    const panel = await screen.findByRole('dialog', { name: 'Notifications' });
    expect(within(panel).getByText('Orders API is down')).toBeInTheDocument();
    expect(within(panel).getByText('Docs recovered')).toBeInTheDocument();
    await user.click(within(panel).getByText('Orders API is down'));
    await waitFor(() => expect(calls).toContain('POST /notifications/n1/read'));
    expect(await screen.findByRole('heading', { level: 1, name: 'Shop' })).toBeInTheDocument();
  });

  it('marks all as read', async () => {
    signInWith({
      'GET /notifications/unread-count': { count: 1 },
      'GET /notifications?limit=10': [notification()],
      'POST /notifications/read-all': { marked: 1 },
    });
    const user = userEvent.setup();
    renderAt('/');
    await user.click(
      (await screen.findAllByRole('button', { name: 'Notifications, 1 unread' }))[0]!,
    );
    await user.click(await screen.findByRole('button', { name: 'Mark all as read' }));
    await waitFor(() => expect(calls).toContain('POST /notifications/read-all'));
    expect(
      (await screen.findAllByRole('button', { name: 'Notifications' })).length,
    ).toBeGreaterThan(0);
  });
});
