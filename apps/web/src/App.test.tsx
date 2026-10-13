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
  it.each(['/monitoring', '/monitoring/monitor-1', '/briefing'])(
    'is shown on %s, which has no backend yet',
    async (path) => {
      renderAt(path);
      expect(await screen.findByText('Sample data.')).toBeInTheDocument();
    },
  );

  it.each(['/', '/projects', '/tasks', '/activity', '/repositories', '/issues', '/settings'])(
    'is not shown on %s, which shows real data',
    async (path) => {
      signInWith({
        'GET /github/available-repos': { manageAccessUrl: null, repositories: [] },
      });
      renderAt(path);
      await waitFor(() => expect(calls.length).toBeGreaterThan(1));
      expect(screen.queryByText('Sample data.')).not.toBeInTheDocument();
    },
  );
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
    expect(screen.getByText('Monitoring arrives in Phase 5')).toBeInTheDocument();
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

  it('says monitoring is not available yet instead of showing sample sites', async () => {
    projectPage();
    renderAt('/projects/pr1');
    expect(await screen.findByText('Monitoring arrives in Phase 5')).toBeInTheDocument();
    expect(screen.queryByText(/example\.com/)).not.toBeInTheDocument();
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

describe('Monitoring (sample data)', () => {
  it('refuses a private network address', async () => {
    const user = userEvent.setup();
    renderAt('/monitoring');
    await user.type(await screen.findByLabelText('Name'), 'Router');
    await user.type(screen.getByLabelText('URL'), 'http://192.168.1.1');
    await user.click(screen.getByRole('button', { name: 'Add site' }));
    expect(
      screen.getByText('Local and private network addresses cannot be monitored.'),
    ).toBeInTheDocument();
  });
});
