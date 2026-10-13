import { decryptSecret, encryptSecret } from './crypto';
import { GithubError, type GithubClient } from './github';
import { HttpError, type Deps } from './http';

/** Refresh a little early so a token never expires halfway through a request. */
const REFRESH_MARGIN_MS = 5 * 60 * 1000;

const reconnect = () =>
  new HttpError(
    403,
    'github_reconnect_required',
    'DevDesk can no longer read from GitHub for you. Sign out and sign in again to reconnect.',
  );

/** One refresh at a time per user: GitHub invalidates a refresh token once it is used. */
const refreshing = new Map<string, Promise<string>>();

export interface GithubAccess {
  client: GithubClient;
  token: string;
}

/**
 * Returns a working GitHub token for the user, refreshing it if it is about to
 * expire. The token is decrypted here and must never be returned to a client,
 * logged or stored anywhere else.
 */
export async function githubAccessFor(deps: Deps, userId: string): Promise<GithubAccess> {
  const client = deps.github;
  if (!client) {
    throw new HttpError(503, 'github_unavailable', 'GitHub is not configured on this server.');
  }
  const key = deps.config.tokenEncryptionKey;
  const connection = await deps.prisma.githubConnection.findUnique({ where: { userId } });
  if (!connection || !connection.encryptedToken) throw reconnect();

  const stillValid =
    !connection.expiresAt || connection.expiresAt.getTime() - Date.now() > REFRESH_MARGIN_MS;
  if (stillValid) return { client, token: decryptSecret(connection.encryptedToken, key) };

  const refreshExpired =
    connection.refreshExpiresAt && connection.refreshExpiresAt.getTime() <= Date.now();
  if (!connection.encryptedRefreshToken || refreshExpired) throw reconnect();

  let pending = refreshing.get(userId);
  if (!pending) {
    const refreshToken = decryptSecret(connection.encryptedRefreshToken, key);
    pending = (async () => {
      const tokens = await client.refreshTokens(refreshToken);
      await deps.prisma.githubConnection.update({
        where: { userId },
        data: {
          encryptedToken: encryptSecret(tokens.accessToken, key),
          expiresAt: tokens.expiresAt,
          encryptedRefreshToken: tokens.refreshToken && encryptSecret(tokens.refreshToken, key),
          refreshExpiresAt: tokens.refreshExpiresAt,
        },
      });
      return tokens.accessToken;
    })().finally(() => refreshing.delete(userId));
    refreshing.set(userId, pending);
  }

  try {
    return { client, token: await pending };
  } catch (error) {
    throw toHttpError(error);
  }
}

/** Turns a GitHub failure into a response that is safe and useful to show. */
export function toHttpError(error: unknown): unknown {
  if (!(error instanceof GithubError)) return error;
  switch (error.kind) {
    case 'unauthorized':
      return reconnect();
    case 'rate_limited': {
      const when = error.retryAt
        ? ` Try again after ${error.retryAt.toISOString().slice(11, 16)} UTC.`
        : ' Try again in a few minutes.';
      return new HttpError(
        503,
        'github_rate_limited',
        `GitHub is limiting requests for now.${when}`,
      );
    }
    case 'not_found':
      return new HttpError(
        404,
        'github_not_found',
        'GitHub no longer shows this repository to DevDesk. Check which repositories the app can access.',
      );
    default:
      return new HttpError(
        502,
        'github_unreachable',
        'GitHub could not be reached. Try again shortly.',
      );
  }
}

/** Runs GitHub calls and converts their failures with toHttpError. */
export async function withGithub<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw toHttpError(error);
  }
}

/** Best effort: used when disconnecting or deleting, where GitHub being down must not block. */
export async function revokeGithubGrant(deps: Deps, userId: string): Promise<void> {
  if (!deps.github) return;
  try {
    const connection = await deps.prisma.githubConnection.findUnique({ where: { userId } });
    if (!connection?.encryptedToken) return;
    const token = decryptSecret(connection.encryptedToken, deps.config.tokenEncryptionKey);
    await deps.github.revokeGrant(token);
  } catch (error) {
    deps.logger.warn(
      { kind: error instanceof GithubError ? error.kind : 'unknown' },
      'Could not revoke the GitHub authorization; the stored tokens are deleted regardless',
    );
  }
}
