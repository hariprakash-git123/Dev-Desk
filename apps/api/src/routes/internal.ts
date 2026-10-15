import { runDueChecks } from '@devdesk/monitoring';
import { Router } from 'express';
import { safeEqual } from '../crypto';
import { HttpError, type Deps } from '../http';

/**
 * Endpoints for DevDesk's own infrastructure, not for browsers.
 *
 * POST /api/internal/monitoring/run runs every check that is due. It exists
 * for hosts where a long-running worker is not possible: an external
 * scheduler calls it every few minutes with the shared secret. It is switched
 * off entirely unless MONITORING_RUN_SECRET is set.
 */
export function internalRoutes(deps: Deps): Router {
  const router = Router();
  const secret = deps.config.monitoringRunSecret;

  router.post('/monitoring/run', async (req, res) => {
    // Without a secret configured the endpoint does not exist.
    if (!secret) throw new HttpError(404, 'not_found', 'This endpoint does not exist.');
    const header = req.get('authorization') ?? '';
    const given = header.startsWith('Bearer ') ? header.slice('Bearer '.length) : '';
    if (!given || !safeEqual(given, secret)) {
      throw new HttpError(401, 'unauthorized', 'A valid run secret is required.');
    }
    const summary = await runDueChecks(deps.prisma, { check: deps.checkUrl });
    req.log.info({ summary }, 'Scheduled monitoring run finished');
    res.json(summary);
  });

  return router;
}
