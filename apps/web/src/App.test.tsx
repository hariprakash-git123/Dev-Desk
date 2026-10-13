import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { SessionInfo } from '@devdesk/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';

/** What the API's /session endpoint answers. Null simulates the API being down. */
let sessionResponse: SessionInfo | null;
/** Scripted API answers, keyed by "METHOD /path". Anything else is a 404. */
let api: Record<string, unknown>;
let requests: string[];

const signedIn: SessionInfo = {
  user: { id: 'u1', name: 'Asha Rao', githubLogin: 'asha' },
  signInAvailable: true,
};

beforeEach(() => {
  sessionResponse = { user: null, signInAvailable: false };
  api = {};
  requests = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      if (!sessionResponse) throw new TypeError('Failed to fetch');
      const key = (init?.method ?? 'GET') + ' ' + input.replace(/^\/api/, '');
      requests.push(key);
      if (key === 'GET /session') return Response.json(sessionResponse);
      if (key in api) return Response.json(api[key]);
      return Response.json(
        { error: { code: 'not_found', message: 'That repository was not found.' } },
        { status: 404 },
      );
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

describe('App', () => {
  it('labels the whole app as sample data', async () => {
    renderAt('/');
    expect(screen.getByText('Sample data.')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent(/need you today/);
  });

  it('shows what needs attention on the dashboard, most urgent first', async () => {
    renderAt('/');
    const section = await screen.findByRole('region', { name: 'Needs attention' });
    const items = within(section).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Orders API is down');
    expect(items.at(-1)).toHaveTextContent('due today');
  });

  it('shows an error with a way back for an unknown repository', async () => {
    sessionResponse = signedIn;
    renderAt('/repositories/does-not-exist');
    expect(await screen.findByRole('alert')).toHaveTextContent('That repository was not found.');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('shows a not-found page for an unknown address', () => {
    renderAt('/nope');
    expect(screen.getByText('This page does not exist')).toBeInTheDocument();
  });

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
    sessionResponse = signedIn;
    const user = userEvent.setup();
    renderAt('/settings');
    expect(await screen.findByText(/Signed in with GitHub as @asha/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'Delete account' }));
    expect(screen.getByRole('button', { name: 'Delete everything' })).toBeInTheDocument();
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
});

describe('live GitHub pages', () => {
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

  it('asks a signed-out visitor to sign in and shows no sample repositories', async () => {
    renderAt('/repositories');
    expect(await screen.findByText('Sign in to see your repositories')).toBeInTheDocument();
    expect(screen.queryByText('Sample data.')).not.toBeInTheDocument();
    expect(screen.queryByText(/sample-org/)).not.toBeInTheDocument();
  });

  it('points a signed-in user with no repositories to Settings', async () => {
    sessionResponse = signedIn;
    api['GET /repositories'] = [];
    renderAt('/repositories');
    expect(await screen.findByText('No repositories tracked yet')).toBeInTheDocument();
  });

  it('lists tracked repositories from the API', async () => {
    sessionResponse = signedIn;
    api['GET /repositories'] = [repository];
    renderAt('/repositories');
    expect(await screen.findByText('storefront')).toBeInTheDocument();
    expect(screen.getByText('Private')).toBeInTheDocument();
    expect(screen.getByText('no pushes yet')).toBeInTheDocument();
  });

  it('shows a repository with issues and pull requests that link to GitHub', async () => {
    sessionResponse = signedIn;
    api['GET /repositories/r1'] = repository;
    api['GET /repositories/r1/issues'] = [issue];
    api['GET /repositories/r1/pulls'] = [pull];
    api['GET /activity?repositoryId=r1&limit=15'] = [];
    renderAt('/repositories/r1');

    const link = await screen.findByRole('link', { name: /Cart total is wrong/ });
    expect(link).toHaveAttribute('href', issue.htmlUrl);
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByText('Draft')).toBeInTheDocument();
    // Review and check status are unknown, so no badge claims either way.
    expect(screen.queryByText(/Needs review|Checks/)).not.toBeInTheDocument();
    // Fresh data is not re-synced on open.
    expect(requests).not.toContain('POST /repositories/r1/sync');
  });

  it('refreshes from GitHub once when the stored data is stale', async () => {
    sessionResponse = signedIn;
    api['GET /repositories/r1'] = { ...repository, syncedAt: null };
    api['GET /repositories/r1/issues'] = [];
    api['GET /repositories/r1/pulls'] = [];
    api['GET /activity?repositoryId=r1&limit=15'] = [];
    api['POST /repositories/r1/sync'] = repository;
    renderAt('/repositories/r1');
    await screen.findByText('No open issues');
    await vi.waitFor(() => expect(requests).toContain('POST /repositories/r1/sync'));
    expect(requests.filter((key) => key === 'POST /repositories/r1/sync')).toHaveLength(1);
  });

  it('combines issues and pull requests across repositories', async () => {
    sessionResponse = signedIn;
    api['GET /repositories'] = [repository];
    api['GET /repositories/r1/issues'] = [issue];
    api['GET /repositories/r1/pulls'] = [pull];
    const user = userEvent.setup();
    renderAt('/issues');
    expect(await screen.findByText('Fix cart total')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: /Issues/ }));
    expect(screen.getByText('Cart total is wrong')).toBeInTheDocument();
  });

  it('lets a signed-in user track a repository from Settings', async () => {
    sessionResponse = signedIn;
    api['GET /github/available-repos'] = {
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
    };
    api['POST /repositories'] = repository;
    const user = userEvent.setup();
    renderAt('/settings');

    await user.click(await screen.findByRole('button', { name: 'Track asha/storefront' }));
    expect(requests).toContain('POST /repositories');
    expect(
      screen.getByRole('link', { name: /Change which repositories DevDesk can read/ }),
    ).toHaveAttribute('href', 'https://github.com/apps/devdesk/installations/new');
  });

  it('explains how to share repositories when GitHub has shared none', async () => {
    sessionResponse = signedIn;
    api['GET /github/available-repos'] = { manageAccessUrl: null, repositories: [] };
    renderAt('/settings');
    expect(
      await screen.findByText('GitHub has not shared any repositories with DevDesk yet'),
    ).toBeInTheDocument();
  });
});

describe('Tasks page', () => {
  it('rejects an empty title and then adds a valid task', async () => {
    const user = userEvent.setup();
    renderAt('/tasks');
    const add = await screen.findByRole('button', { name: 'Add task' });

    await user.click(add);
    expect(screen.getByText('Enter a task title.')).toBeInTheDocument();
    expect(screen.getByLabelText('Task')).toHaveAttribute('aria-invalid', 'true');

    await user.type(screen.getByLabelText('Task'), 'Write the release notes');
    await user.click(add);
    expect(await screen.findByText('Write the release notes')).toBeInTheDocument();
    expect(screen.queryByText('Enter a task title.')).not.toBeInTheDocument();
  });
});

describe('Monitoring page', () => {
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
