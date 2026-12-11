import type { PrismaClient } from '@devdesk/database';
import type { Request, Response } from 'express';
import type { Logger } from 'pino';
import { z } from 'zod';
import type { Config } from './config';
import type { GithubClient } from './github';
import type { CheckResult } from '@devdesk/monitoring';
import type { BriefingWriter } from './ai/writer';

/** Everything a route needs. Passed in so tests can swap the database and GitHub. */
export interface Deps {
  config: Config;
  prisma: PrismaClient;
  github: GithubClient | null;
  logger: Logger;
  /** Requests a monitored URL once. Tests substitute a fake; production uses the real checker. */
  checkUrl: (url: string) => Promise<CheckResult>;
  /** Refuses URLs that resolve to private addresses. Tests substitute a fake resolver. */
  resolveMonitorTarget?: (url: string) => Promise<unknown>;
  /** Writes briefing summaries. Null when briefings are off or cannot run. */
  briefingWriter: BriefingWriter | null;
  /** The built web app to serve alongside the API (Render). Unset: the API serves only /api. */
  webDir?: string | null;
}

export interface Auth {
  userId: string;
  sessionId: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Locals {
      auth?: Auth;
    }
  }
}

/** An error that is safe to show to the client as written. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields?: Record<string, string>,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

/**
 * The same response whether a record is missing or belongs to someone else,
 * so ids cannot be probed to learn what exists.
 */
export const notFound = (what: string) => new HttpError(404, 'not_found', `${what} was not found.`);

/** The signed-in user for this request. Only call on routes behind requireAuth. */
export function currentUser(res: Response): Auth {
  if (!res.locals.auth) throw new HttpError(401, 'unauthenticated', 'Sign in to continue.');
  return res.locals.auth;
}

export function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) {
    fields[issue.path.join('.') || '_'] ??= issue.message;
  }
  throw new HttpError(400, 'invalid_input', 'Some fields are not valid.', fields);
}

const idSchema = z.object({ id: z.uuid() });

/** Reads the :id route parameter. A malformed id is reported as not found. */
export function idParam(req: Request, what: string): string {
  const result = idSchema.safeParse(req.params);
  if (!result.success) throw notFound(what);
  return result.data.id;
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  for (const pair of (header ?? '').split(';')) {
    const index = pair.indexOf('=');
    if (index === -1) continue;
    const name = pair.slice(0, index).trim();
    try {
      cookies[name] = decodeURIComponent(pair.slice(index + 1).trim());
    } catch {
      // A cookie that is not valid percent-encoding is ignored.
    }
  }
  return cookies;
}
