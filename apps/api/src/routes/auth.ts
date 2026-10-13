import type { SessionInfo, SessionUser } from '@devdesk/shared';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { recordAudit } from '../audit';
import { encryptSecret, pkceChallenge, randomToken, safeEqual } from '../crypto';
import { revokeGithubGrant } from '../github-access';
import { currentUser, HttpError, parseCookies, type Deps } from '../http';
import { requireAuth } from '../middleware';
import { baseCookieOptions, endSession, sessionCookieName, startSession } from '../sessions';

const OAUTH_COOKIE = 'devdesk_oauth';
const OAUTH_COOKIE_PATH = '/api/auth/github';
const OAUTH_TTL_MS = 10 * 60 * 1000;

const callbackQuery = z.object({
  code: z.string().min(1).max(512),
  state: z.string().min(1).max(512),
});

async function describeUser(deps: Deps, userId: string): Promise<SessionUser | null> {
  const user = await deps.prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, name: true, connection: { select: { login: true } } },
  });
  return user && { id: user.id, name: user.name, githubLogin: user.connection?.login ?? null };
}

export function authRoutes(deps: Deps): Router {
  const router = Router();
  const { config } = deps;
  const redirectUri = `${config.webOrigin}/api/auth/github/callback`;
  const oauthCookieOptions = { ...baseCookieOptions(config), path: OAUTH_COOKIE_PATH };

  // Sign-in is the endpoint most worth hammering, so it gets a tighter limit.
  const signInLimit = rateLimit({
    windowMs: 10 * 60 * 1000,
    limit: config.env === 'test' ? 10_000 : 30,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: {
      error: { code: 'rate_limited', message: 'Too many sign-in attempts. Try again later.' },
    },
  });

  /** Public: tells the web app who is signed in and whether sign-in can work at all. */
  router.get('/session', async (_req, res) => {
    const auth = res.locals.auth;
    const body: SessionInfo = {
      user: auth ? await describeUser(deps, auth.userId) : null,
      signInAvailable: deps.github !== null,
    };
    res.json(body);
  });

  router.get('/auth/github/start', signInLimit, (_req, res) => {
    if (!deps.github) {
      throw new HttpError(503, 'sign_in_unavailable', 'GitHub sign-in is not configured yet.');
    }
    const state = randomToken();
    const verifier = randomToken();
    // The state and PKCE verifier stay in an HttpOnly cookie scoped to the
    // callback path. Only the browser that started sign-in can finish it.
    res.cookie(OAUTH_COOKIE, `${state}.${verifier}`, {
      ...oauthCookieOptions,
      maxAge: OAUTH_TTL_MS,
    });
    res.redirect(
      deps.github.authorizeUrl({ state, codeChallenge: pkceChallenge(verifier), redirectUri }),
    );
  });

  router.get('/auth/github/callback', signInLimit, async (req, res) => {
    const fail = (reason: 'cancelled' | 'failed') =>
      res.redirect(`${config.webOrigin}/settings?signin=${reason}`);

    const [expectedState, verifier] = (parseCookies(req.headers.cookie)[OAUTH_COOKIE] ?? '').split(
      '.',
    );
    res.clearCookie(OAUTH_COOKIE, oauthCookieOptions);

    if (!deps.github) return fail('failed');
    if (typeof req.query.error === 'string') return fail('cancelled');
    const query = callbackQuery.safeParse(req.query);
    if (!query.success || !expectedState || !verifier) return fail('failed');
    if (!safeEqual(query.data.state, expectedState)) return fail('failed');

    let userId: string;
    try {
      const tokens = await deps.github.exchangeCode({
        code: query.data.code,
        codeVerifier: verifier,
        redirectUri,
      });
      const profile = await deps.github.getUser(tokens.accessToken);
      const connection = {
        login: profile.login,
        encryptedToken: encryptSecret(tokens.accessToken, config.tokenEncryptionKey),
        expiresAt: tokens.expiresAt,
        encryptedRefreshToken:
          tokens.refreshToken && encryptSecret(tokens.refreshToken, config.tokenEncryptionKey),
        refreshExpiresAt: tokens.refreshExpiresAt,
      };

      userId = await deps.prisma.$transaction(async (tx) => {
        const existing = await tx.githubConnection.findUnique({
          where: { providerUserId: profile.id },
        });
        let id: string;
        if (existing) {
          await tx.githubConnection.update({ where: { id: existing.id }, data: connection });
          id = existing.userId;
        } else {
          const user = await tx.user.create({
            data: {
              name: profile.name ?? profile.login,
              email: profile.email,
              connection: { create: { providerUserId: profile.id, ...connection } },
            },
          });
          id = user.id;
        }
        await recordAudit(tx, { userId: id, action: 'auth.login', resourceType: 'session' });
        return id;
      });
    } catch (error) {
      // The error may quote GitHub's response, but never contains a token.
      req.log.warn({ err: error }, 'GitHub sign-in failed');
      return fail('failed');
    }

    await startSession(deps, res, userId);
    res.redirect(`${config.webOrigin}/`);
  });

  router.post('/auth/logout', requireAuth, async (_req, res) => {
    const auth = currentUser(res);
    await endSession(deps, res, auth.sessionId);
    await recordAudit(deps.prisma, {
      userId: auth.userId,
      action: 'auth.logout',
      resourceType: 'session',
    });
    res.status(204).end();
  });

  router.get('/me', requireAuth, async (_req, res) => {
    const user = await describeUser(deps, currentUser(res).userId);
    if (!user) throw new HttpError(401, 'unauthenticated', 'Sign in to continue.');
    res.json(user);
  });

  /** Deletes the account and, through cascading foreign keys, everything it owns. */
  router.delete('/me', requireAuth, async (_req, res) => {
    const { userId } = currentUser(res);
    // Withdraw DevDesk's access at GitHub too, so no token outlives the account.
    await revokeGithubGrant(deps, userId);
    await deps.prisma.$transaction(async (tx) => {
      await recordAudit(tx, {
        userId,
        action: 'account.delete',
        resourceType: 'user',
        resourceId: userId,
      });
      await tx.user.delete({ where: { id: userId } });
    });
    res.clearCookie(sessionCookieName(config), baseCookieOptions(config));
    res.status(204).end();
  });

  return router;
}
