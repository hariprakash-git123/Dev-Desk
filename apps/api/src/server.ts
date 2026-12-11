import { createPrismaClient } from '@devdesk/database';
import { pino } from 'pino';
import { checkUrl } from '@devdesk/monitoring';
import { createBriefingWriter } from './ai/create';
import { createApp } from './app';
import { loadConfig, loadDotEnv } from './config';
import { createGithubClient } from './github';
import { findWebDir } from './web';

loadDotEnv();
const config = loadConfig();

const logger = pino({
  level: config.env === 'production' ? 'info' : 'debug',
  // A last line of defence: these fields are never logged on purpose.
  redact: {
    paths: [
      '*.authorization',
      '*.cookie',
      '*.accessToken',
      '*.refreshToken',
      '*.client_secret',
      '*.apiKey',
      '*["x-api-key"]',
      '*.ANTHROPIC_API_KEY',
    ],
    censor: '[redacted]',
  },
});

const prisma = createPrismaClient(config.databaseUrl);
const github = config.github ? createGithubClient(config.github) : null;
if (!github) {
  logger.warn('GitHub App credentials are not set: sign-in is unavailable.');
}

// The API key is read here once and handed only to the provider. It is not
// part of the config object, so nothing that logs or returns config can leak it.
const briefingWriter = createBriefingWriter(config.ai, process.env.ANTHROPIC_API_KEY);
if (config.ai.enabled) {
  logger.info({ provider: config.ai.provider, model: briefingWriter?.model }, 'Briefings enabled');
} else if (config.ai.provider !== 'off') {
  logger.warn({ provider: config.ai.provider }, config.ai.disabledReason ?? 'Briefings disabled');
}

// In production the API also serves the built web app when it exists (Render).
// Behind Caddy this changes nothing: Caddy sends only /api/* to the API.
// In development Vite serves the page instead.
const webDir = config.env === 'production' ? findWebDir() : null;
if (webDir) logger.info({ webDir }, 'Serving the web app');

const app = createApp({ config, prisma, github, logger, checkUrl, briefingWriter, webDir });
const onListening = () => {
  logger.info(
    { host: config.host ?? 'all interfaces', port: config.port },
    'DevDesk API listening',
  );
};
// Behind Caddy on the same VM, API_HOST=127.0.0.1 keeps the API off the public network.
const server = config.host
  ? app.listen(config.port, config.host, onListening)
  : app.listen(config.port, onListening);

async function shutdown(signal: string) {
  logger.info({ signal }, 'Shutting down');
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
