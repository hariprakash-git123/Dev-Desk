import { describe, expect, it } from 'vitest';
import { createGithubClient, GithubError, lastPageNumber, nextPageUrl } from '../src/github';

/** A scripted fetch: answers each request from a table and records what was asked. */
function scriptedFetch(routes: Record<string, () => Response>) {
  const requests: Array<{ url: string; authorization: string | null }> = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    requests.push({ url, authorization: new Headers(init?.headers).get('authorization') });
    const route = routes[url];
    if (!route) return new Response('not scripted', { status: 500 });
    return route();
  }) as typeof fetch;
  return { fetchImpl, requests };
}

const json = (body: unknown, headers: Record<string, string> = {}, status = 200) =>
  new Response(JSON.stringify(body), { status, headers });

const client = (routes: Record<string, () => Response>) => {
  const scripted = scriptedFetch(routes);
  return {
    ...scripted,
    github: createGithubClient({ clientId: 'id', clientSecret: 'secret' }, scripted.fetchImpl),
  };
};

const ISSUES = 'https://api.github.com/repos/o/r/issues?state=open&sort=updated&per_page=100';

describe('Link header parsing', () => {
  it('finds the next page only on the GitHub API host', () => {
    expect(nextPageUrl('<https://api.github.com/x?page=2>; rel="next"')).toBe(
      'https://api.github.com/x?page=2',
    );
    // A token must never be sent to an address a response told us to follow elsewhere.
    expect(nextPageUrl('<https://evil.example/x?page=2>; rel="next"')).toBeNull();
    expect(nextPageUrl('<https://api.github.com.evil.example/x>; rel="next"')).toBeNull();
    expect(nextPageUrl(null)).toBeNull();
  });

  it('reads the last page number', () => {
    const header =
      '<https://api.github.com/x?state=open&per_page=1&page=2>; rel="next", <https://api.github.com/x?state=open&per_page=1&page=14>; rel="last"';
    expect(lastPageNumber(header)).toBe(14);
    expect(lastPageNumber(null)).toBeNull();
  });
});

describe('GitHub client', () => {
  it('follows pagination and leaves pull requests out of the issue list', async () => {
    const page2 = 'https://api.github.com/repos/o/r/issues?page=2';
    const { github, requests } = client({
      [ISSUES]: () =>
        json(
          [
            { id: 1, number: 1, title: 'A', user: { login: 'x' }, labels: [{ name: 'bug' }] },
            { id: 2, number: 2, title: 'A pull request', pull_request: {} },
          ],
          { link: `<${page2}>; rel="next"` },
        ),
      [page2]: () => json([{ id: 3, number: 3, title: 'B', user: { login: 'y' }, labels: [] }]),
    });
    const issues = await github.listOpenIssues('tok', 'o', 'r');
    expect(issues.map((issue) => issue.number)).toEqual([1, 3]);
    expect(issues[0]?.labels).toEqual(['bug']);
    expect(requests.every((request) => request.authorization === 'Bearer tok')).toBe(true);
  });

  it('stops after a fixed number of pages', async () => {
    let served = 0;
    const scripted = (async () => {
      served++;
      return json([{ id: served, number: served, title: 'x' }], {
        link: `<https://api.github.com/repos/o/r/issues?page=${served + 1}>; rel="next"`,
      });
    }) as typeof fetch;
    const github = createGithubClient({ clientId: 'id', clientSecret: 'secret' }, scripted);
    expect(await github.listOpenIssues('tok', 'o', 'r')).toHaveLength(5);
    expect(served).toBe(5);
  });

  it('counts open pull requests from the last page number', async () => {
    const url = 'https://api.github.com/repos/o/r/pulls?state=open&per_page=1';
    const many = client({
      [url]: () => json([{}], { link: `<${url}&page=37>; rel="last"` }),
    });
    expect(await many.github.countOpenPulls('tok', 'o', 'r')).toBe(37);
    const none = client({ [url]: () => json([]) });
    expect(await none.github.countOpenPulls('tok', 'o', 'r')).toBe(0);
  });

  it.each([
    ['a 401', () => json({}, {}, 401), 'unauthorized'],
    ['a 404', () => json({}, {}, 404), 'not_found'],
    ['a 500', () => json({}, {}, 500), 'unavailable'],
    ['a primary rate limit', () => json({}, { 'x-ratelimit-remaining': '0' }, 403), 'rate_limited'],
    ['a secondary rate limit', () => json({}, { 'retry-after': '30' }, 403), 'rate_limited'],
    ['a 429', () => json({}, {}, 429), 'rate_limited'],
    ['a forbidden repository', () => json({}, {}, 403), 'not_found'],
  ])('classifies %s', async (_label, respond, kind) => {
    const { github } = client({ [ISSUES]: respond });
    const error = await github.listOpenIssues('tok', 'o', 'r').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(GithubError);
    expect((error as GithubError).kind).toBe(kind);
  });

  it('reports when the rate limit resets', async () => {
    const reset = Math.floor(Date.parse('2026-03-03T12:30:00Z') / 1000);
    const { github } = client({
      [ISSUES]: () =>
        json({}, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) }, 403),
    });
    const error = (await github
      .listOpenIssues('tok', 'o', 'r')
      .catch((e: unknown) => e)) as GithubError;
    expect(error.retryAt?.toISOString()).toBe('2026-03-03T12:30:00.000Z');
  });

  it('treats a network failure as GitHub being unavailable', async () => {
    const failing = (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    const github = createGithubClient({ clientId: 'id', clientSecret: 'secret' }, failing);
    const error = (await github.getUser('tok').catch((e: unknown) => e)) as GithubError;
    expect(error.kind).toBe('unavailable');
    expect(error.message).not.toContain('tok');
  });

  it('returns no commits for an empty repository', async () => {
    const { github } = client({
      'https://api.github.com/repos/o/r/commits?per_page=20': () => json({}, {}, 409),
    });
    expect(await github.listRecentCommits('tok', 'o', 'r')).toEqual([]);
  });

  it('keeps only the first line of a commit message', async () => {
    const { github } = client({
      'https://api.github.com/repos/o/r/commits?per_page=20': () =>
        json([
          {
            sha: 'abc',
            html_url: 'https://github.com/o/r/commit/abc',
            commit: { message: 'Fix totals\n\nLong body with details', author: { date: 'd' } },
            author: { login: 'sam' },
          },
        ]),
    });
    expect((await github.listRecentCommits('tok', 'o', 'r'))[0]?.summary).toBe('Fix totals');
  });

  it('escapes owner and repository names in the request path', async () => {
    const { github, requests } = client({});
    await github.getRepo('tok', '../../user', 'a b').catch(() => null);
    expect(requests[0]?.url).toBe('https://api.github.com/repos/..%2F..%2Fuser/a%20b');
  });

  it('refreshes tokens and rejects a refused refresh', async () => {
    const tokenUrl = 'https://github.com/login/oauth/access_token';
    const ok = client({
      [tokenUrl]: () => json({ access_token: 'new', expires_in: 28800, refresh_token: 'next' }),
    });
    const tokens = await ok.github.refreshTokens('old');
    expect(tokens.accessToken).toBe('new');
    expect(tokens.refreshToken).toBe('next');
    expect(tokens.expiresAt!.getTime()).toBeGreaterThan(Date.now());

    const refused = client({ [tokenUrl]: () => json({ error: 'bad_refresh_token' }) });
    const error = (await refused.github
      .refreshTokens('old')
      .catch((e: unknown) => e)) as GithubError;
    expect(error.kind).toBe('unauthorized');
  });

  it('treats an already-revoked grant as success', async () => {
    const { github } = client({
      'https://api.github.com/applications/id/grant': () => json({}, {}, 404),
    });
    await expect(github.revokeGrant('tok')).resolves.toBeUndefined();
  });
});
