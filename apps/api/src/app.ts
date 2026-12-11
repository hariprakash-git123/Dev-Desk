import { randomUUID } from 'node:crypto';
import express, { type Express } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import type { Deps } from './http';
import {
  csrfProtection,
  errorHandler,
  loadSession,
  requireAuth,
  routeNotFound,
} from './middleware';
import { authRoutes } from './routes/auth';
import { briefingRoutes } from './routes/briefings';
import { notificationRoutes } from './routes/notifications';
import { internalRoutes } from './routes/internal';
import { monitorRoutes } from './routes/monitors';
import { projectRoutes } from './routes/projects';
import { repositoryRoutes } from './routes/repositories';
import { taskRoutes } from './routes/tasks';
import { webAppRoutes } from './web';

export function createApp(deps: Deps): Express {
  const { config } = deps;
  const app = express();

  app.disable('x-powered-by');
  // Behind the hosting provider's proxy in production, so client IPs (for rate
  // limiting) come from X-Forwarded-For. One hop only: never trust the whole chain.
  if (config.env === 'production') app.set('trust proxy', 1);

  app.use(helmet());
  app.use(
    pinoHttp({
      logger: deps.logger,
      genReqId: (_req, res) => {
        const id = randomUUID();
        res.setHeader('X-Request-Id', id);
        return id;
      },
      // Log the route and outcome only: no headers, cookies or bodies.
      serializers: {
        req: (req: { id: string; method: string; url: string }) => ({
          id: req.id,
          method: req.method,
          url: req.url.split('?')[0],
        }),
        res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
      },
    }),
  );

  // Health checks sit before rate limiting and sessions: they must stay cheap.
  app.get('/api/health/live', (_req, res) => {
    res.json({ status: 'ok' });
  });
  app.get('/api/health/ready', async (req, res) => {
    try {
      await deps.prisma.$queryRaw`SELECT 1`;
      res.json({ status: 'ok' });
    } catch (error) {
      req.log.error({ err: error }, 'Readiness check failed');
      res.status(503).json({ status: 'unavailable' });
    }
  });

  // The web app's files, when this process serves them (Render). Before rate
  // limiting, so loading the page's assets does not use up the API allowance.
  if (deps.webDir) app.use(webAppRoutes(deps.webDir));

  app.use(
    rateLimit({
      windowMs: 60_000,
      limit: config.rateLimitPerMinute,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      message: {
        error: { code: 'rate_limited', message: 'Too many requests. Try again shortly.' },
      },
    }),
  );
  app.use(express.json({ limit: '100kb' }));
  app.use(csrfProtection(deps));
  app.use(loadSession(deps));

  app.use('/api', authRoutes(deps));
  app.use('/api/projects', requireAuth, projectRoutes(deps));
  app.use('/api/tasks', requireAuth, taskRoutes(deps));
  app.use('/api', repositoryRoutes(deps));
  app.use('/api/monitors', requireAuth, monitorRoutes(deps));
  app.use('/api/internal', internalRoutes(deps));
  app.use('/api/briefings', requireAuth, briefingRoutes(deps));
  app.use('/api/notifications', requireAuth, notificationRoutes(deps));

  app.use(routeNotFound);
  app.use(errorHandler(deps));
  return app;
}
