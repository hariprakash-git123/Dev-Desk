import type { ErrorRequestHandler, RequestHandler } from 'express';
import { HttpError, parseCookies, type Deps } from './http';
import { findSession, sessionCookieName } from './sessions';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Cross-site request forgery defence for every request that changes data.
 *
 * 1. The request must carry X-DevDesk-Request. A form on another site cannot
 *    add a custom header, and a cross-site fetch that tries triggers a CORS
 *    preflight, which this API never approves.
 * 2. If the browser sent an Origin header, it must be our own web origin.
 *
 * The session cookie is also SameSite=Lax, so this is the second layer.
 */
export function csrfProtection(deps: Deps): RequestHandler {
  return (req, _res, next) => {
    if (SAFE_METHODS.has(req.method)) return next();
    // Internal endpoints authenticate with a secret header, never with cookies,
    // so a forged cross-site request has nothing to ride on.
    if (req.path.startsWith('/api/internal/')) return next();
    const origin = req.get('origin');
    if (origin !== undefined && origin !== deps.config.webOrigin) {
      throw new HttpError(403, 'bad_origin', 'This request came from an unexpected site.');
    }
    if (!req.get('x-devdesk-request')) {
      throw new HttpError(403, 'missing_csrf_header', 'This request is missing a required header.');
    }
    next();
  };
}

/** Attaches the signed-in user, if any, to res.locals.auth. Never rejects. */
export function loadSession(deps: Deps): RequestHandler {
  return async (req, res, next) => {
    const token = parseCookies(req.headers.cookie)[sessionCookieName(deps.config)];
    const auth = await findSession(deps, token);
    if (auth) res.locals.auth = auth;
    next();
  };
}

export const requireAuth: RequestHandler = (_req, res, next) => {
  if (!res.locals.auth) throw new HttpError(401, 'unauthenticated', 'Sign in to continue.');
  next();
};

export const routeNotFound: RequestHandler = () => {
  throw new HttpError(404, 'not_found', 'This endpoint does not exist.');
};

/**
 * Turns every failure into the same JSON shape. Unexpected errors are logged
 * in full on the server and reported to the client without any detail.
 */
export function errorHandler(deps: Deps): ErrorRequestHandler {
  // Express identifies error handlers by their four parameters.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  return (error, req, res, _next) => {
    if (error instanceof HttpError) {
      res
        .status(error.status)
        .json({ error: { code: error.code, message: error.message, fields: error.fields } });
      return;
    }
    // Errors raised by express.json() for malformed or oversized bodies.
    const status = (error as { status?: unknown }).status;
    if (status === 400 || status === 413) {
      res.status(status).json({
        error: {
          code: status === 413 ? 'body_too_large' : 'invalid_json',
          message:
            status === 413
              ? 'The request body is too large.'
              : 'The request body is not valid JSON.',
        },
      });
      return;
    }
    (req.log ?? deps.logger).error({ err: error }, 'Unhandled error');
    res
      .status(500)
      .json({ error: { code: 'internal_error', message: 'Something went wrong on the server.' } });
  };
}
