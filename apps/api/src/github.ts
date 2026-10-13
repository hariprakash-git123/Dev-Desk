/**
 * Everything DevDesk asks of GitHub. All calls are read-only except token
 * exchange, refresh and revocation. Tests substitute a fake GithubClient.
 */

export interface GithubTokens {
  accessToken: string;
  /** Null when the GitHub App has token expiry switched off. */
  expiresAt: Date | null;
  refreshToken: string | null;
  refreshExpiresAt: Date | null;
}

export interface GithubUser {
  /** GitHub's numeric account id, as a string. Stable across renames. */
  id: string;
  login: string;
  name: string | null;
  email: string | null;
}

export interface GithubInstallation {
  id: string;
  accountLogin: string;
  appSlug: string;
}

export interface GithubRepo {
  id: string;
  owner: string;
  name: string;
  description: string | null;
  private: boolean;
  defaultBranch: string;
  htmlUrl: string;
  language: string | null;
  stars: number;
  /** GitHub counts pull requests as issues in this number. */
  openIssuesIncludingPulls: number;
  pushedAt: Date | null;
}

export interface GithubIssue {
  id: string;
  number: number;
  title: string;
  author: string;
  labels: string[];
  comments: number;
  createdAt: string;
  updatedAt: string;
  htmlUrl: string;
}

export interface GithubPull {
  id: string;
  number: number;
  title: string;
  draft: boolean;
  author: string;
  createdAt: string;
  updatedAt: string;
  htmlUrl: string;
}

export interface GithubCommit {
  sha: string;
  /** First line of the commit message only. */
  summary: string;
  author: string;
  committedAt: string;
  htmlUrl: string;
}

export interface GithubClient {
  authorizeUrl(params: { state: string; codeChallenge: string; redirectUri: string }): string;
  exchangeCode(params: {
    code: string;
    codeVerifier: string;
    redirectUri: string;
  }): Promise<GithubTokens>;
  refreshTokens(refreshToken: string): Promise<GithubTokens>;
  /** Withdraws the user's authorization of the app, invalidating every token. */
  revokeGrant(accessToken: string): Promise<void>;
  getUser(accessToken: string): Promise<GithubUser>;
  listInstallations(accessToken: string): Promise<GithubInstallation[]>;
  listInstallationRepos(accessToken: string, installationId: string): Promise<GithubRepo[]>;
  getRepo(accessToken: string, owner: string, name: string): Promise<GithubRepo>;
  countOpenPulls(accessToken: string, owner: string, name: string): Promise<number>;
  listOpenIssues(accessToken: string, owner: string, name: string): Promise<GithubIssue[]>;
  listOpenPulls(accessToken: string, owner: string, name: string): Promise<GithubPull[]>;
  listRecentCommits(accessToken: string, owner: string, name: string): Promise<GithubCommit[]>;
}

export type GithubErrorKind =
  /** The token was rejected: expired, revoked, or the app was uninstalled. */
  | 'unauthorized'
  | 'rate_limited'
  | 'not_found'
  /** The repository exists but has no commits yet. */
  | 'empty'
  /** GitHub is down, slow, or answered with something unexpected. */
  | 'unavailable';

export class GithubError extends Error {
  constructor(
    readonly kind: GithubErrorKind,
    message: string,
    /** For rate limits: when GitHub will accept requests again. */
    readonly retryAt: Date | null = null,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'GithubError';
  }
}

const API = 'https://api.github.com';
const TIMEOUT_MS = 10_000;
const PAGE_SIZE = 100;
/** Stops a huge account from turning one request into hundreds. */
const MAX_PAGES = 5;

type Json = Record<string, unknown>;
type Fetch = typeof fetch;

const text = (value: unknown, fallback = '') => (typeof value === 'string' ? value : fallback);
const textOrNull = (value: unknown) => (typeof value === 'string' ? value : null);
const count = (value: unknown) => (typeof value === 'number' ? value : 0);
const login = (value: unknown) => text((value as Json | null)?.login, 'unknown');

function inSeconds(seconds: unknown): Date | null {
  return typeof seconds === 'number' ? new Date(Date.now() + seconds * 1000) : null;
}

function parseTokens(response: Response, body: Json | null): GithubTokens {
  // GitHub reports a rejected code or refresh token with HTTP 200 and an "error" field.
  if (!response.ok || !body || typeof body.access_token !== 'string') {
    const reason = typeof body?.error === 'string' ? body.error : `HTTP ${response.status}`;
    throw new GithubError('unauthorized', `GitHub did not issue a token (${reason}).`);
  }
  return {
    accessToken: body.access_token,
    expiresAt: inSeconds(body.expires_in),
    refreshToken: textOrNull(body.refresh_token),
    refreshExpiresAt: inSeconds(body.refresh_token_expires_in),
  };
}

function toRepo(raw: Json): GithubRepo {
  return {
    id: String(raw.id),
    owner: login(raw.owner),
    name: text(raw.name),
    description: textOrNull(raw.description),
    private: raw.private === true,
    defaultBranch: text(raw.default_branch, 'main'),
    htmlUrl: text(raw.html_url),
    language: textOrNull(raw.language),
    stars: count(raw.stargazers_count),
    openIssuesIncludingPulls: count(raw.open_issues_count),
    pushedAt: typeof raw.pushed_at === 'string' ? new Date(raw.pushed_at) : null,
  };
}

/** The address of the next page from a Link header, if there is one. */
export function nextPageUrl(linkHeader: string | null): string | null {
  const match = /<([^>]+)>;\s*rel="next"/.exec(linkHeader ?? '');
  const url = match?.[1];
  // Only ever follow links back to the GitHub API: the token goes with the request.
  return url && url.startsWith(`${API}/`) ? url : null;
}

/** The number of the last page from a Link header, or null when there is one page. */
export function lastPageNumber(linkHeader: string | null): number | null {
  const match = /<[^>]*[?&]page=(\d+)[^>]*>;\s*rel="last"/.exec(linkHeader ?? '');
  return match?.[1] ? Number(match[1]) : null;
}

export function createGithubClient(
  credentials: { clientId: string; clientSecret: string },
  fetchImpl: Fetch = fetch,
): GithubClient {
  async function send(url: string, init: RequestInit): Promise<Response> {
    try {
      return await fetchImpl(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (error) {
      throw new GithubError('unavailable', 'GitHub did not respond in time.', null, {
        cause: error,
      });
    }
  }

  /** One authenticated GET. Translates every failure into a GithubError. */
  async function get(accessToken: string, url: string): Promise<Response> {
    const response = await send(url, {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${accessToken}`,
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'DevDesk',
      },
    });
    if (response.ok) return response;

    const retryAfter = Number(response.headers.get('retry-after'));
    const outOfQuota = response.headers.get('x-ratelimit-remaining') === '0';
    if (response.status === 429 || (response.status === 403 && (outOfQuota || retryAfter > 0))) {
      const reset = Number(response.headers.get('x-ratelimit-reset'));
      const retryAt =
        retryAfter > 0
          ? new Date(Date.now() + retryAfter * 1000)
          : reset > 0
            ? new Date(reset * 1000)
            : null;
      throw new GithubError('rate_limited', 'GitHub rate limit reached.', retryAt);
    }
    if (response.status === 401) {
      throw new GithubError('unauthorized', 'GitHub rejected the token.');
    }
    if (response.status === 404 || response.status === 403 || response.status === 451) {
      // GitHub answers 404 for anything the token may not see, private or missing.
      throw new GithubError('not_found', 'GitHub does not show this to DevDesk.');
    }
    if (response.status === 409) {
      throw new GithubError('empty', 'The repository has no commits yet.');
    }
    throw new GithubError('unavailable', `GitHub answered with HTTP ${response.status}.`);
  }

  async function getJson(accessToken: string, url: string): Promise<unknown> {
    const response = await get(accessToken, url);
    try {
      return await response.json();
    } catch (error) {
      throw new GithubError('unavailable', 'GitHub sent a response that could not be read.', null, {
        cause: error,
      });
    }
  }

  /** Follows "next" links up to MAX_PAGES and returns every item. */
  async function getAll(
    accessToken: string,
    firstUrl: string,
    pick: (body: unknown) => unknown,
  ): Promise<Json[]> {
    const items: Json[] = [];
    let url: string | null = firstUrl;
    for (let page = 0; url && page < MAX_PAGES; page++) {
      const response: Response = await get(accessToken, url);
      const picked = pick(await response.json().catch(() => null));
      if (!Array.isArray(picked)) {
        throw new GithubError('unavailable', 'GitHub sent a response in an unexpected shape.');
      }
      items.push(...(picked as Json[]));
      url = nextPageUrl(response.headers.get('link'));
    }
    return items;
  }

  const repoPath = (owner: string, name: string) =>
    `${API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;

  async function tokenRequest(body: Json): Promise<GithubTokens> {
    const response = await send('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: credentials.clientId,
        client_secret: credentials.clientSecret,
        ...body,
      }),
    });
    return parseTokens(response, (await response.json().catch(() => null)) as Json | null);
  }

  return {
    authorizeUrl({ state, codeChallenge, redirectUri }) {
      const url = new URL('https://github.com/login/oauth/authorize');
      url.searchParams.set('client_id', credentials.clientId);
      url.searchParams.set('redirect_uri', redirectUri);
      url.searchParams.set('state', state);
      url.searchParams.set('code_challenge', codeChallenge);
      url.searchParams.set('code_challenge_method', 'S256');
      return url.toString();
    },

    exchangeCode: ({ code, codeVerifier, redirectUri }) =>
      tokenRequest({ code, code_verifier: codeVerifier, redirect_uri: redirectUri }),

    refreshTokens: (refreshToken) =>
      tokenRequest({ grant_type: 'refresh_token', refresh_token: refreshToken }),

    async revokeGrant(accessToken) {
      const basic = Buffer.from(`${credentials.clientId}:${credentials.clientSecret}`).toString(
        'base64',
      );
      const response = await send(`${API}/applications/${credentials.clientId}/grant`, {
        method: 'DELETE',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Basic ${basic}`,
          'Content-Type': 'application/json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'DevDesk',
        },
        body: JSON.stringify({ access_token: accessToken }),
      });
      // 404 and 422 mean the grant is already gone, which is the outcome we want.
      if (!response.ok && response.status !== 404 && response.status !== 422) {
        throw new GithubError('unavailable', `GitHub answered with HTTP ${response.status}.`);
      }
    },

    async getUser(accessToken) {
      const body = (await getJson(accessToken, `${API}/user`)) as Json;
      if (typeof body.id !== 'number' || typeof body.login !== 'string') {
        throw new GithubError('unavailable', 'GitHub returned an unexpected user record.');
      }
      return {
        id: String(body.id),
        login: body.login,
        name: textOrNull(body.name),
        email: textOrNull(body.email),
      };
    },

    async listInstallations(accessToken) {
      const items = await getAll(
        accessToken,
        `${API}/user/installations?per_page=${PAGE_SIZE}`,
        (body) => (body as Json | null)?.installations,
      );
      return items.map((raw) => ({
        id: String(raw.id),
        accountLogin: login(raw.account),
        appSlug: text(raw.app_slug),
      }));
    },

    async listInstallationRepos(accessToken, installationId) {
      const items = await getAll(
        accessToken,
        `${API}/user/installations/${encodeURIComponent(installationId)}/repositories?per_page=${PAGE_SIZE}`,
        (body) => (body as Json | null)?.repositories,
      );
      return items.map(toRepo);
    },

    async getRepo(accessToken, owner, name) {
      return toRepo((await getJson(accessToken, repoPath(owner, name))) as Json);
    },

    async countOpenPulls(accessToken, owner, name) {
      // One item per page: the number of the last page is the number of pull requests.
      const response = await get(
        accessToken,
        `${repoPath(owner, name)}/pulls?state=open&per_page=1`,
      );
      const last = lastPageNumber(response.headers.get('link'));
      if (last !== null) return last;
      const body: unknown = await response.json().catch(() => []);
      return Array.isArray(body) ? body.length : 0;
    },

    async listOpenIssues(accessToken, owner, name) {
      const items = await getAll(
        accessToken,
        `${repoPath(owner, name)}/issues?state=open&sort=updated&per_page=${PAGE_SIZE}`,
        (body) => body,
      );
      return (
        items
          // This endpoint also returns pull requests; they are listed separately.
          .filter((raw) => raw.pull_request === undefined)
          .map((raw) => ({
            id: String(raw.id),
            number: count(raw.number),
            title: text(raw.title),
            author: login(raw.user),
            labels: Array.isArray(raw.labels)
              ? raw.labels.map((label) => text((label as Json | null)?.name)).filter(Boolean)
              : [],
            comments: count(raw.comments),
            createdAt: text(raw.created_at),
            updatedAt: text(raw.updated_at),
            htmlUrl: text(raw.html_url),
          }))
      );
    },

    async listOpenPulls(accessToken, owner, name) {
      const items = await getAll(
        accessToken,
        `${repoPath(owner, name)}/pulls?state=open&sort=updated&direction=desc&per_page=${PAGE_SIZE}`,
        (body) => body,
      );
      return items.map((raw) => ({
        id: String(raw.id),
        number: count(raw.number),
        title: text(raw.title),
        draft: raw.draft === true,
        author: login(raw.user),
        createdAt: text(raw.created_at),
        updatedAt: text(raw.updated_at),
        htmlUrl: text(raw.html_url),
      }));
    },

    async listRecentCommits(accessToken, owner, name) {
      let body: unknown;
      try {
        body = await getJson(accessToken, `${repoPath(owner, name)}/commits?per_page=20`);
      } catch (error) {
        if (error instanceof GithubError && error.kind === 'empty') return [];
        throw error;
      }
      if (!Array.isArray(body)) return [];
      return (body as Json[]).map((raw) => {
        const commit = (raw.commit ?? {}) as Json;
        const author = (commit.author ?? {}) as Json;
        return {
          sha: text(raw.sha),
          summary: (text(commit.message).split('\n')[0] ?? '').slice(0, 200),
          author: raw.author ? login(raw.author) : text(author.name, 'unknown'),
          committedAt: text(author.date),
          htmlUrl: text(raw.html_url),
        };
      });
    },
  };
}
