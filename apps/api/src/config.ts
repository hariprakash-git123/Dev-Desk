import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

/** A blank line in .env (NAME=) means 'not set', the same as leaving the variable out. */
const optionalText = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.string().min(1).optional(),
);

const optionalPort = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.coerce.number().int().min(1).max(65535).optional(),
);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  /** Local development. Takes priority so an unrelated PORT in the shell cannot move the API. */
  API_PORT: optionalPort,
  /** Set by hosting providers such as Render. */
  PORT: optionalPort,
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required.'),
  /** The address users open in their browser. Used for redirects and the CSRF origin check. */
  WEB_ORIGIN: z.url().default('http://localhost:5173'),
  /** 32 random bytes, base64-encoded. Encrypts GitHub tokens before they are stored. */
  TOKEN_ENCRYPTION_KEY: z
    .string()
    .min(1, 'TOKEN_ENCRYPTION_KEY is required.')
    .transform((value) => Buffer.from(value, 'base64'))
    .refine((key) => key.length === 32, 'TOKEN_ENCRYPTION_KEY must decode to exactly 32 bytes.'),
  GITHUB_APP_CLIENT_ID: optionalText,
  GITHUB_APP_CLIENT_SECRET: optionalText,
  /** The app's URL name, as in github.com/apps/<slug>. Not a secret. */
  GITHUB_APP_SLUG: optionalText,
  /** Shared secret for POST /api/internal/monitoring/run. The endpoint is off when unset. */
  MONITORING_RUN_SECRET: optionalText.refine(
    (value) => value === undefined || value.length >= 32,
    'MONITORING_RUN_SECRET must be at least 32 characters.',
  ),
});

export interface Config {
  env: 'development' | 'test' | 'production';
  port: number;
  databaseUrl: string;
  webOrigin: string;
  tokenEncryptionKey: Buffer;
  github: { clientId: string; clientSecret: string } | null;
  githubAppSlug: string | null;
  monitoringRunSecret: string | null;
  /** Requests allowed per IP per minute across the API. */
  rateLimitPerMinute: number;
  sessionTtlMs: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    // Report which variables are wrong, never their values.
    const problems = parsed.error.issues.map(
      (issue) => `  ${issue.path.join('.')}: ${issue.message}`,
    );
    throw new Error(`Invalid environment configuration:\n${problems.join('\n')}`);
  }
  const values = parsed.data;
  const origin = new URL(values.WEB_ORIGIN);
  if (values.NODE_ENV === 'production' && origin.protocol !== 'https:') {
    throw new Error('WEB_ORIGIN must use https in production.');
  }
  return {
    env: values.NODE_ENV,
    port: values.API_PORT ?? values.PORT ?? 4000,
    databaseUrl: values.DATABASE_URL,
    webOrigin: origin.origin,
    tokenEncryptionKey: values.TOKEN_ENCRYPTION_KEY,
    github:
      values.GITHUB_APP_CLIENT_ID && values.GITHUB_APP_CLIENT_SECRET
        ? { clientId: values.GITHUB_APP_CLIENT_ID, clientSecret: values.GITHUB_APP_CLIENT_SECRET }
        : null,
    githubAppSlug: values.GITHUB_APP_SLUG ?? null,
    monitoringRunSecret: values.MONITORING_RUN_SECRET ?? null,
    rateLimitPerMinute: 300,
    sessionTtlMs: 7 * 24 * 60 * 60 * 1000,
  };
}

/** Loads the repository-root .env file when it exists (local development only). */
export function loadDotEnv(): void {
  const path = fileURLToPath(new URL('../../../.env', import.meta.url));
  if (existsSync(path)) process.loadEnvFile(path);
}
