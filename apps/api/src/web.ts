import { existsSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { Router } from 'express';

/** Where `npm run build` writes the web app, relative to this file. */
export const defaultWebDir = fileURLToPath(new URL('../../web/dist', import.meta.url));

/** The built web app's folder, or null when it has not been built. */
export function findWebDir(dir: string = defaultWebDir): string | null {
  return existsSync(join(dir, 'index.html')) ? dir : null;
}

/**
 * Serves the built web app from the API process, for hosts that run one
 * service per app, such as Render. The page and the API share one origin, so
 * the session cookie stays first-party and CORS is never needed: the same
 * shape Caddy gives the Oracle deployment, where this is not used.
 *
 * Unknown page paths get index.html, so client-side routes survive a reload.
 * /api/* and /assets/* never do: a missing endpoint or file stays a 404.
 */
export function webAppRoutes(dir: string): Router {
  const router = Router();
  const assetsDir = `${sep}assets${sep}`;

  router.use(
    express.static(dir, {
      index: false,
      setHeaders: (res, path) => {
        // Vite puts a content hash in every asset name, so assets never change.
        res.setHeader(
          'Cache-Control',
          path.includes(assetsDir) ? 'public, max-age=31536000, immutable' : 'no-cache',
        );
      },
    }),
  );

  router.use((req, res, next) => {
    const isPageRequest =
      (req.method === 'GET' || req.method === 'HEAD') &&
      req.path !== '/api' &&
      !req.path.startsWith('/api/') &&
      !req.path.startsWith('/assets/');
    if (!isPageRequest) return next();
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(join(dir, 'index.html'));
  });

  return router;
}
