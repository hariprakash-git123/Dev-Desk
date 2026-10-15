import { createPrismaClient, type PrismaClient } from '@devdesk/database';
import type { Express } from 'express';
import { pino } from 'pino';
import request from 'supertest';
import { createApp } from '../src/app';
import type { Config } from '../src/config';
import { encryptSecret, randomToken, sha256 } from '../src/crypto';
import {
  GithubError,
  type GithubClient,
  type GithubCommit,
  type GithubInstallation,
  type GithubIssue,
  type GithubPull,
  type GithubRepo,
  type GithubTokens,
  type GithubUser,
} from '../src/github';
import { testDatabaseUrl } from './database-url';
import { resolveTarget, UnsafeTargetError, type CheckResult } from '@devdesk/monitoring';

export const WEB_ORIGIN = 'http://localhost:5173';
export const SESSION_COOKIE = 'devdesk_session';

export const testConfig: Config = {
  env: 'test',
  port: 0,
  databaseUrl: testDatabaseUrl(),
  webOrigin: WEB_ORIGIN,
  tokenEncryptionKey: Buffer.alloc(32, 7),
  github: null,
  githubAppSlug: 'devdesk-test',
  monitoringRunSecret: 'test-run-secret-that-is-long-enough-123',
  rateLimitPerMinute: 100_000,
  sessionTtlMs: 60 * 60 * 1000,
};

/** A stand-in for GitHub. Tests set what it returns and inspect what it was asked. */
export class FakeGithub implements GithubClient {
  user: GithubUser = { id: '1001', login: 'octo-test', name: 'Octo Test', email: null };
  tokens: GithubTokens = {
    accessToken: 'ghu_plaintext_access_token',
    expiresAt: new Date(Date.now() + 8 * 60 * 60 * 1000),
    refreshToken: 'ghr_plaintext_refresh_token',
    refreshExpiresAt: new Date(Date.now() + 180 * 24 * 60 * 60 * 1000),
  };
  failExchange = false;
  lastExchange: { code: string; codeVerifier: string } | null = null;

  authorizeUrl({ state, codeChallenge }: { state: string; codeChallenge: string }) {
    return `https://github.test/authorize?state=${state}&code_challenge=${codeChallenge}`;
  }
  async exchangeCode(params: { code: string; codeVerifier: string }) {
    this.lastExchange = params;
    if (this.failExchange) throw new Error('bad_verification_code');
    return this.tokens;
  }
  async getUser() {
    return this.user;
  }

  // ---- Repository data. Keyed by access token, so each test user sees only their own. ----

  /** Repositories each token may read. A token with no entry sees nothing. */
  reposByToken = new Map<string, GithubRepo[]>();
  issues: GithubIssue[] = [];
  pulls: GithubPull[] = [];
  commits: GithubCommit[] = [];
  /** When set, every data call throws this instead of answering. */
  failWith: GithubError | null = null;
  refreshed: string[] = [];
  revoked: string[] = [];
  calls: string[] = [];

  private reposFor(token: string, call: string): GithubRepo[] {
    this.calls.push(call);
    if (this.failWith) throw this.failWith;
    return this.reposByToken.get(token) ?? [];
  }
  private repo(token: string, owner: string, name: string, call: string): GithubRepo {
    const found = this.reposFor(token, call).find((r) => r.owner === owner && r.name === name);
    if (!found) throw new GithubError('not_found', 'GitHub does not show this to DevDesk.');
    return found;
  }

  async refreshTokens(refreshToken: string) {
    this.refreshed.push(refreshToken);
    if (this.failWith) throw this.failWith;
    return { ...this.tokens, accessToken: 'ghu_refreshed', refreshToken: 'ghr_rotated' };
  }
  async revokeGrant(accessToken: string) {
    this.revoked.push(accessToken);
  }
  async listInstallations(token: string): Promise<GithubInstallation[]> {
    return this.reposFor(token, 'listInstallations').length > 0
      ? [{ id: '77', accountLogin: 'octo-test', appSlug: 'devdesk-test' }]
      : [];
  }
  async listInstallationRepos(token: string) {
    return this.reposFor(token, 'listInstallationRepos');
  }
  async getRepo(token: string, owner: string, name: string) {
    return this.repo(token, owner, name, 'getRepo');
  }
  async countOpenPulls(token: string, owner: string, name: string) {
    this.repo(token, owner, name, 'countOpenPulls');
    return this.pulls.length;
  }
  async listOpenIssues(token: string, owner: string, name: string) {
    this.repo(token, owner, name, 'listOpenIssues');
    return this.issues;
  }
  async listOpenPulls(token: string, owner: string, name: string) {
    this.repo(token, owner, name, 'listOpenPulls');
    return this.pulls;
  }
  async listRecentCommits(token: string, owner: string, name: string) {
    this.repo(token, owner, name, 'listRecentCommits');
    return this.commits;
  }
}

export function githubRepo(
  id: string,
  name: string,
  overrides: Partial<GithubRepo> = {},
): GithubRepo {
  return {
    id,
    owner: 'octo-test',
    name,
    description: null,
    private: false,
    defaultBranch: 'main',
    htmlUrl: `https://github.com/octo-test/${name}`,
    language: 'TypeScript',
    stars: 3,
    openIssuesIncludingPulls: 0,
    pushedAt: new Date('2026-03-01T10:00:00Z'),
    ...overrides,
  };
}

/**
 * A stand-in for the URL checker. Tests script each URL's answer; unscripted
 * URLs are up. resolve() applies the real address policy to IP literals and
 * treats names ending in .internal.test as private.
 */
export class FakeChecker {
  answers = new Map<string, CheckResult[]>();
  checked: string[] = [];

  /** Queue answers for a URL; the last one repeats. */
  script(url: string, ...results: CheckResult[]) {
    this.answers.set(url, results);
  }
  check = async (url: string): Promise<CheckResult> => {
    this.checked.push(url);
    const queue = this.answers.get(url);
    if (!queue || queue.length === 0) return up();
    return queue.length > 1 ? queue.shift()! : queue[0]!;
  };
  resolve = async (url: string) => {
    if (new URL(url).hostname.endsWith('.internal.test')) {
      throw new UnsafeTargetError('Local and private network addresses cannot be monitored.');
    }
    return resolveTarget(url, { resolve: async () => [{ address: '93.184.216.34', family: 4 }] });
  };
}

export const up = (statusCode = 200): CheckResult => ({
  outcome: 'up',
  statusCode,
  responseMs: 120,
  failureReason: null,
});
export const down = (reason = 'Server responded with 503 Service Unavailable.'): CheckResult => ({
  outcome: 'down',
  statusCode: 503,
  responseMs: 80,
  failureReason: reason,
});

export interface TestContext {
  app: Express;
  prisma: PrismaClient;
  github: FakeGithub;
  checker: FakeChecker;
}

export function createTestContext(options: { withGithub?: boolean } = {}): TestContext {
  const prisma = createPrismaClient(testConfig.databaseUrl);
  const github = new FakeGithub();
  const checker = new FakeChecker();
  const app = createApp({
    config: testConfig,
    prisma,
    github: options.withGithub === false ? null : github,
    logger: pino({ level: 'silent' }),
    checkUrl: checker.check,
    resolveMonitorTarget: checker.resolve,
  });
  return { app, prisma, github, checker };
}

export async function resetDatabase(prisma: PrismaClient): Promise<void> {
  // users cascades to everything owned; audit_logs survives user deletion by design.
  await prisma.$executeRaw`TRUNCATE TABLE users, audit_logs RESTART IDENTITY CASCADE`;
}

export interface TestUser {
  id: string;
  cookie: string;
}

/** Creates a user with a live session directly in the database. */
export async function createUser(
  prisma: PrismaClient,
  name: string,
  github?: { accessToken: string; expiresAt?: Date | null; refreshToken?: string | null },
): Promise<TestUser> {
  const token = randomToken();
  const user = await prisma.user.create({
    data: {
      name,
      sessions: {
        create: { tokenHash: sha256(token), expiresAt: new Date(Date.now() + 60 * 60 * 1000) },
      },
      connection: github && {
        create: {
          providerUserId: `gh-${name}`,
          login: name.toLowerCase(),
          encryptedToken: encryptSecret(github.accessToken, testConfig.tokenEncryptionKey),
          expiresAt:
            github.expiresAt === undefined
              ? new Date(Date.now() + 60 * 60 * 1000)
              : github.expiresAt,
          encryptedRefreshToken:
            github.refreshToken === null
              ? null
              : encryptSecret(github.refreshToken ?? `ghr_${name}`, testConfig.tokenEncryptionKey),
          refreshExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        },
      },
    },
  });
  return { id: user.id, cookie: `${SESSION_COOKIE}=${token}` };
}

type Method = 'get' | 'post' | 'patch' | 'delete';

/** Sends a request as a signed-in browser would: session cookie, origin and CSRF header. */
export function as(ctx: TestContext, user: TestUser | null) {
  const send = (method: Method, path: string) => {
    const req = request(ctx.app)[method](path);
    if (user) req.set('Cookie', user.cookie);
    if (method !== 'get') req.set('Origin', WEB_ORIGIN).set('X-DevDesk-Request', '1');
    return req;
  };
  return {
    get: (path: string) => send('get', path),
    post: (path: string) => send('post', path),
    patch: (path: string) => send('patch', path),
    delete: (path: string) => send('delete', path),
  };
}
