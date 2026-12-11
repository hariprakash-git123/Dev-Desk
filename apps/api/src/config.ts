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

/**
 * The address the API listens on. Only IP addresses are accepted: a host name
 * could resolve to a public interface and expose the API past the proxy.
 */
const optionalIp = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z
    .union([z.ipv4(), z.ipv6()], { error: 'API_HOST must be an IP address, such as 127.0.0.1.' })
    .optional(),
);

/** A number setting with a default; a blank line means "use the default". */
const numberSetting = (fallback: number, min: number, max: number) =>
  z.preprocess(
    (value) => (value === '' || value === undefined ? undefined : value),
    z.coerce.number().min(min).max(max).default(fallback),
  );

/** The model the cost estimates were checked against, with its list prices (verified 2026-10-15). */
export const DEFAULT_AI_MODEL = 'claude-sonnet-5-5';
const DEFAULT_PRICES = { inputPerMTok: 2, outputPerMTok: 10 };

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  /** Local development. Takes priority so an unrelated PORT in the shell cannot move the API. */
  API_PORT: optionalPort,
  /** Set by hosting providers such as Render. */
  PORT: optionalPort,
  /** Production behind a proxy on the same machine: 127.0.0.1. Unset: every interface. */
  API_HOST: optionalIp,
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

  // ---- Briefings (docs/ai-briefings.md) ----
  AI_PROVIDER: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.enum(['off', 'preview', 'anthropic']).default('off'),
  ),
  AI_MODEL: optionalText,
  AI_PRICE_INPUT_USD_PER_MTOK: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.coerce.number().positive().optional(),
  ),
  AI_PRICE_OUTPUT_USD_PER_MTOK: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.coerce.number().positive().optional(),
  ),
  AI_MONTHLY_BUDGET_USD: numberSetting(10, 0, 100_000),
  AI_DAILY_LIMIT_PER_USER: numberSetting(3, 0, 1_000),
  AI_DAILY_LIMIT_GLOBAL: numberSetting(30, 0, 100_000),
  AI_COOLDOWN_SECONDS: numberSetting(600, 0, 86_400),
  AI_MAX_CONCURRENT: numberSetting(2, 1, 50),
  AI_MAX_INPUT_CHARS: numberSetting(24_000, 2_000, 200_000),
  AI_MAX_OUTPUT_TOKENS: numberSetting(1_500, 256, 16_000),
  // between_tools thinking is accepted only at effort high or below.
  AI_EFFORT: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.enum(['low', 'medium', 'high']).default('low'),
  ),
  AI_TIMEOUT_MS: numberSetting(45_000, 5_000, 300_000),
  AI_MAX_RETRIES: numberSetting(0, 0, 3),
});

export type AiProviderSetting = 'off' | 'preview' | 'anthropic';

export interface AiConfig {
  provider: AiProviderSetting;
  /** False when the configured provider cannot run; disabledReason says why. */
  enabled: boolean;
  disabledReason: string | null;
  model: string;
  priceInputPerMTok: number;
  priceOutputPerMTok: number;
  monthlyBudgetUsd: number;
  dailyLimitPerUser: number;
  dailyLimitGlobal: number;
  cooldownSeconds: number;
  maxConcurrent: number;
  maxInputChars: number;
  maxOutputTokens: number;
  effort: 'low' | 'medium' | 'high';
  timeoutMs: number;
  maxRetries: number;
}

export interface Config {
  env: 'development' | 'test' | 'production';
  port: number;
  /** IP address to listen on; null listens on every interface (the Node.js default). */
  host: string | null;
  databaseUrl: string;
  webOrigin: string;
  tokenEncryptionKey: Buffer;
  github: { clientId: string; clientSecret: string } | null;
  githubAppSlug: string | null;
  monitoringRunSecret: string | null;
  /**
   * Briefing settings. The Anthropic API key is deliberately not part of this
   * object: it is read once in server.ts and handed only to the provider.
   */
  ai: AiConfig;
  /** Requests allowed per IP per minute across the API. */
  rateLimitPerMinute: number;
  sessionTtlMs: number;
}

type EnvValues = z.infer<typeof envSchema>;

function loadAiConfig(values: EnvValues, anthropicKeyPresent: boolean): AiConfig {
  const provider = values.AI_PROVIDER;
  // Preview output is template text from DevDesk itself. It must never reach a
  // real deployment, where people could take it for an AI summary.
  if (provider === 'preview' && values.NODE_ENV === 'production') {
    throw new Error('AI_PROVIDER=preview is for local development and cannot run in production.');
  }

  const model = values.AI_MODEL ?? DEFAULT_AI_MODEL;
  const customPrices =
    values.AI_PRICE_INPUT_USD_PER_MTOK !== undefined &&
    values.AI_PRICE_OUTPUT_USD_PER_MTOK !== undefined;
  if (provider === 'anthropic' && model !== DEFAULT_AI_MODEL && !customPrices) {
    // Without prices the monthly budget cannot be enforced, so refuse to guess.
    throw new Error(
      `AI_MODEL is ${model}: set AI_PRICE_INPUT_USD_PER_MTOK and AI_PRICE_OUTPUT_USD_PER_MTOK for it.`,
    );
  }

  let disabledReason: string | null = null;
  if (provider === 'off') disabledReason = 'Briefings are switched off on this server.';
  if (provider === 'anthropic' && !anthropicKeyPresent) {
    disabledReason = 'AI briefings are not set up yet: ANTHROPIC_API_KEY is not set on the server.';
  }

  return {
    provider,
    enabled: disabledReason === null,
    disabledReason,
    model,
    priceInputPerMTok: values.AI_PRICE_INPUT_USD_PER_MTOK ?? DEFAULT_PRICES.inputPerMTok,
    priceOutputPerMTok: values.AI_PRICE_OUTPUT_USD_PER_MTOK ?? DEFAULT_PRICES.outputPerMTok,
    monthlyBudgetUsd: values.AI_MONTHLY_BUDGET_USD,
    dailyLimitPerUser: values.AI_DAILY_LIMIT_PER_USER,
    dailyLimitGlobal: values.AI_DAILY_LIMIT_GLOBAL,
    cooldownSeconds: values.AI_COOLDOWN_SECONDS,
    maxConcurrent: values.AI_MAX_CONCURRENT,
    maxInputChars: values.AI_MAX_INPUT_CHARS,
    maxOutputTokens: values.AI_MAX_OUTPUT_TOKENS,
    effort: values.AI_EFFORT,
    timeoutMs: values.AI_TIMEOUT_MS,
    maxRetries: values.AI_MAX_RETRIES,
  };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // Render sets RENDER_EXTERNAL_URL to the service's own https address. It is
  // the web origin when the API serves the page itself and WEB_ORIGIN is unset.
  const parsed = envSchema.safeParse({
    ...env,
    WEB_ORIGIN: env.WEB_ORIGIN?.trim() || env.RENDER_EXTERNAL_URL?.trim() || undefined,
  });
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
    host: values.API_HOST ?? null,
    databaseUrl: values.DATABASE_URL,
    webOrigin: origin.origin,
    tokenEncryptionKey: values.TOKEN_ENCRYPTION_KEY,
    github:
      values.GITHUB_APP_CLIENT_ID && values.GITHUB_APP_CLIENT_SECRET
        ? { clientId: values.GITHUB_APP_CLIENT_ID, clientSecret: values.GITHUB_APP_CLIENT_SECRET }
        : null,
    githubAppSlug: values.GITHUB_APP_SLUG ?? null,
    monitoringRunSecret: values.MONITORING_RUN_SECRET ?? null,
    ai: loadAiConfig(values, Boolean(env.ANTHROPIC_API_KEY?.trim())),
    rateLimitPerMinute: 300,
    sessionTtlMs: 7 * 24 * 60 * 60 * 1000,
  };
}

/** Loads the repository-root .env file when it exists (local development only). */
export function loadDotEnv(): void {
  const path = fileURLToPath(new URL('../../../.env', import.meta.url));
  if (existsSync(path)) process.loadEnvFile(path);
}
