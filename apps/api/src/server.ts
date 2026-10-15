import { createPrismaClient } from '@devdesk/database';
import { pino } from 'pino';
import { checkUrl } from '@devdesk/monitoring';
import { createApp } from './app';
import { loadConfig, loadDotEnv } from './config';
import { createGithubClient } from './github';

loadDotEnv();
const config = loadConfig();

const logger = pino({
  level: config.env === 'production' ? 'info' : 'debug',
  // A last line of defence: these fields are never logged on purpose.
  redact: {
    paths: ['*.authorization', '*.cookie', '*.accessToken', '*.refreshToken', '*.client_secret'],
    censor: '[redacted]',
  },
});

const prisma = createPrismaClient(config.databaseUrl);
const github = config.github ? createGithubClient(config.github) : null;
if (!github) {
  logger.warn('GitHub App credentials are not set: sign-in is unavailable.');
}

const server = createApp({ config, prisma, github, logger, checkUrl }).listen(config.port, () => {
  logger.info({ port: config.port }, 'DevDesk API listening');
});

async function shutdown(signal: string) {
  logger.info({ signal }, 'Shutting down');
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
