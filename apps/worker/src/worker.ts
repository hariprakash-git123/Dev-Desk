/**
 * The DevDesk monitoring worker: a long-running process that checks every
 * site when it is due. Run it wherever a process can stay awake. On hosts
 * that put idle services to sleep, use the API's scheduler endpoint instead
 * (docs/monitoring.md).
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createPrismaClient } from '@devdesk/database';
import { pruneNotifications, runDueChecks } from '@devdesk/monitoring';
import { pino } from 'pino';

/** How often the worker looks for due checks. Each site still waits its own interval. */
const POLL_MS = 30_000;
/** Consecutive failed runs before the worker logs at error level. */
const ALERT_AFTER_FAILED_RUNS = 3;

const envFile = fileURLToPath(new URL('../../../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

const logger = pino({ level: process.env.NODE_ENV === 'production' ? 'info' : 'debug' });
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  logger.fatal('DATABASE_URL is not set.');
  process.exit(1);
}

const prisma = createPrismaClient(databaseUrl);
let stopping = false;
let failedRuns = 0;
let timer: NodeJS.Timeout | undefined;

async function tick() {
  try {
    const summary = await runDueChecks(prisma);
    failedRuns = 0;
    if (summary.checked > 0) logger.info({ summary }, 'Checked due sites');
    const pruned = await pruneNotifications(prisma);
    if (pruned > 0) logger.info({ pruned }, 'Deleted old read notifications');
  } catch (error) {
    failedRuns++;
    // Repeated failures usually mean the database is unreachable.
    const level = failedRuns >= ALERT_AFTER_FAILED_RUNS ? 'error' : 'warn';
    logger[level]({ err: error, failedRuns }, 'Monitoring run failed');
  }
  if (!stopping) timer = setTimeout(tick, POLL_MS);
}

async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  clearTimeout(timer);
  logger.info({ signal }, 'Worker stopping');
  await prisma.$disconnect();
  process.exit(0);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

logger.info({ pollSeconds: POLL_MS / 1000 }, 'DevDesk monitoring worker started');
void tick();
