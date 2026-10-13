import type { CookieOptions, Response } from 'express';
import type { Config } from './config';
import { randomToken, sha256 } from './crypto';
import type { Auth, Deps } from './http';

/**
 * In production the cookie uses the __Host- prefix, which browsers only accept
 * with Secure, Path=/ and no Domain: a subdomain cannot overwrite it.
 */
export const sessionCookieName = (config: Config) =>
  config.env === 'production' ? '__Host-devdesk_session' : 'devdesk_session';

export function baseCookieOptions(config: Config): CookieOptions {
  return { httpOnly: true, secure: config.env === 'production', sameSite: 'lax', path: '/' };
}

/** Creates a session and sets its cookie. The raw token exists only in the cookie. */
export async function startSession(deps: Deps, res: Response, userId: string): Promise<void> {
  const token = randomToken();
  await deps.prisma.session.create({
    data: {
      userId,
      tokenHash: sha256(token),
      expiresAt: new Date(Date.now() + deps.config.sessionTtlMs),
    },
  });
  res.cookie(sessionCookieName(deps.config), token, {
    ...baseCookieOptions(deps.config),
    maxAge: deps.config.sessionTtlMs,
  });
}

export async function findSession(deps: Deps, token: string | undefined): Promise<Auth | null> {
  if (!token) return null;
  const session = await deps.prisma.session.findUnique({ where: { tokenHash: sha256(token) } });
  if (!session || session.expiresAt.getTime() <= Date.now()) return null;
  return { userId: session.userId, sessionId: session.id };
}

export async function endSession(deps: Deps, res: Response, sessionId: string): Promise<void> {
  await deps.prisma.session.deleteMany({ where: { id: sessionId } });
  res.clearCookie(sessionCookieName(deps.config), baseCookieOptions(deps.config));
}
