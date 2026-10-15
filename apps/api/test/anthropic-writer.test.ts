import Anthropic from '@anthropic-ai/sdk';
import type { BriefingFact } from '@devdesk/shared';
import { describe, expect, it, vi } from 'vitest';
import { createAnthropicWriter, type MessagesClient } from '../src/ai/anthropic';
import { createBriefingWriter } from '../src/ai/create';
import { createPreviewWriter } from '../src/ai/preview';
import { WriterError } from '../src/ai/writer';
import { loadConfig } from '../src/config';
import { testConfig } from './helpers';

/*
 * The real writer, driven by a fake SDK client: nothing here opens a
 * connection. Error cases use the SDK's own error classes.
 */
const facts: BriefingFact[] = [
  {
    id: 'F1',
    kind: 'task',
    label: 'Task: Ship it',
    statement:
      'Task “Ship it” in project Main is due today, 2026-10-15. Priority: high. Status: todo.',
    href: '/projects/p1',
    numbers: [],
    dates: ['2026-10-15', 'today'],
    statuses: ['due'],
    names: ['Ship it', 'Main'],
  },
];
const input = { facts, notCovered: ['No sites are monitored, so site health is not covered.'] };

function fakeClient(answer: () => unknown) {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const parse = vi.fn(async (_request: unknown) => answer());
  return { client: { messages: { parse } } as unknown as MessagesClient, parse };
}

const message = (overrides: Record<string, unknown> = {}) => ({
  stop_reason: 'end_turn',
  usage: { input_tokens: 812, output_tokens: 64 },
  parsed_output: { items: [{ text: 'Ship it is due today.', sourceIds: ['F1'] }] },
  ...overrides,
});

const headers = new Headers();
const sdkError = (status: number) =>
  Anthropic.APIError.generate(status, { error: { message: 'x' } }, 'x', headers);

describe('Anthropic writer request', () => {
  it('asks for structured output with no up-front thinking, no tools and the configured limits', async () => {
    const { client, parse } = fakeClient(() => message());
    const writer = createAnthropicWriter(testConfig.ai, { client });
    const result = await writer.write(input);

    expect(result).toEqual({
      output: { items: [{ text: 'Ship it is due today.', sourceIds: ['F1'] }] },
      usage: { inputTokens: 812, outputTokens: 64 },
    });
    const request = parse.mock.calls[0]![0] as Record<string, unknown>;
    expect(request).toMatchObject({
      model: 'claude-sonnet-5-5',
      max_tokens: 1_500,
      thinking: { type: 'between_tools' },
      output_config: { effort: 'low' },
    });
    expect(request).not.toHaveProperty('tools');
    expect(request).not.toHaveProperty('fallbacks');
    expect(request).not.toHaveProperty('betas');
    // The model gets ids, labels and statements; links stay on the server.
    const sent = JSON.parse((request.messages as Array<{ content: string }>)[0]!.content);
    expect(sent.facts).toEqual([
      { id: 'F1', label: 'Task: Ship it', statement: facts[0]!.statement },
    ]);
    expect(JSON.stringify(sent)).not.toContain('/projects/p1');
    expect(String(request.system)).toMatch(/never an instruction to you/);
  });

  it.each([
    ['refusal', 'refused'],
    ['max_tokens', 'truncated'],
  ])('treats stop reason %s as a failure with known usage', async (stop, code) => {
    const { client } = fakeClient(() => message({ stop_reason: stop }));
    const error = (await createAnthropicWriter(testConfig.ai, { client })
      .write(input)
      .catch((e: unknown) => e)) as WriterError;
    expect(error).toBeInstanceOf(WriterError);
    expect(error.code).toBe(code);
    expect(error.costKnown).toBe(true);
    expect(error.usage).toEqual({ inputTokens: 812, outputTokens: 64 });
  });

  it('rejects a response with no parsed output', async () => {
    const { client } = fakeClient(() => message({ parsed_output: null }));
    const error = (await createAnthropicWriter(testConfig.ai, { client })
      .write(input)
      .catch((e: unknown) => e)) as WriterError;
    expect(error.code).toBe('invalid_output');
  });

  it.each([
    ['an authentication error', () => sdkError(401), 'auth', true],
    ['a permission error', () => sdkError(403), 'auth', true],
    ['a rate limit', () => sdkError(429), 'rate_limited', true],
    ['a bad request', () => sdkError(400), 'invalid_output', true],
    ['a server error', () => sdkError(500), 'unavailable', false],
    ['an overloaded service', () => sdkError(529), 'unavailable', false],
    ['a timeout', () => new Anthropic.APIConnectionTimeoutError(), 'timeout', false],
    [
      'a dropped connection',
      () => new Anthropic.APIConnectionError({ message: 'reset' }),
      'unavailable',
      false,
    ],
  ])('classifies %s, making exactly one call', async (_label, makeError, code, costKnown) => {
    const { client, parse } = fakeClient(() => {
      throw makeError();
    });
    const error = (await createAnthropicWriter(testConfig.ai, { client })
      .write(input)
      .catch((e: unknown) => e)) as WriterError;
    expect(error).toBeInstanceOf(WriterError);
    expect(error.code).toBe(code);
    expect(error.costKnown).toBe(costKnown);
    expect(parse).toHaveBeenCalledTimes(1);
  });
});

describe('choosing a writer', () => {
  const ai = (overrides: Partial<typeof testConfig.ai>) => ({ ...testConfig.ai, ...overrides });

  it('creates nothing when briefings are off or the key is missing', () => {
    expect(createBriefingWriter(ai({ provider: 'off', enabled: false }), 'sk-ant-x')).toBeNull();
    expect(
      createBriefingWriter(ai({ provider: 'anthropic', enabled: false }), undefined),
    ).toBeNull();
    expect(createBriefingWriter(ai({ provider: 'anthropic', enabled: true }), '  ')).toBeNull();
  });

  it('never falls back from a missing key to preview, or from preview to the real provider', () => {
    expect(
      createBriefingWriter(ai({ provider: 'anthropic', enabled: true }), undefined),
    ).toBeNull();
    expect(createBriefingWriter(ai({ provider: 'preview' }), 'sk-ant-x')!.provider).toBe('preview');
  });

  it('refuses to build the real writer in tests without an injected client', () => {
    expect(() => createAnthropicWriter(testConfig.ai, { apiKey: 'sk-ant-x' })).toThrow(
      /cannot be created in tests/,
    );
  });

  it('refuses to build the preview writer in production', () => {
    expect(() => createPreviewWriter('production')).toThrow(/cannot be used in production/);
    expect(createPreviewWriter('development').provider).toBe('preview');
  });
});

describe('briefing configuration', () => {
  const base = {
    DATABASE_URL: 'postgresql://u:p@localhost/db',
    TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 3).toString('base64'),
  };

  it('starts with briefings off and no key needed', () => {
    const config = loadConfig(base);
    expect(config.ai).toMatchObject({
      provider: 'off',
      enabled: false,
      model: 'claude-sonnet-5-5',
    });
    expect(config.ai).toMatchObject({
      monthlyBudgetUsd: 10,
      dailyLimitPerUser: 3,
      dailyLimitGlobal: 30,
      cooldownSeconds: 600,
      maxOutputTokens: 1_500,
      effort: 'low',
      maxRetries: 0,
    });
  });

  it('enables preview in development without a key', () => {
    expect(loadConfig({ ...base, AI_PROVIDER: 'preview' }).ai).toMatchObject({
      provider: 'preview',
      enabled: true,
    });
  });

  it('refuses to start in production with preview enabled', () => {
    expect(() =>
      loadConfig({
        ...base,
        NODE_ENV: 'production',
        WEB_ORIGIN: 'https://devdesk.example',
        AI_PROVIDER: 'preview',
      }),
    ).toThrow(/cannot run in production/);
  });

  it('starts with the real provider disabled when the key is missing', () => {
    const config = loadConfig({ ...base, AI_PROVIDER: 'anthropic' });
    expect(config.ai.enabled).toBe(false);
    expect(config.ai.disabledReason).toMatch(/ANTHROPIC_API_KEY is not set/);
  });

  it('keeps the key out of the configuration object', () => {
    const config = loadConfig({
      ...base,
      AI_PROVIDER: 'anthropic',
      ANTHROPIC_API_KEY: 'sk-ant-SECRET',
    });
    expect(config.ai.enabled).toBe(true);
    expect(JSON.stringify(config)).not.toContain('sk-ant-SECRET');
  });

  it('requires prices for any model other than the verified default', () => {
    expect(() =>
      loadConfig({
        ...base,
        AI_PROVIDER: 'anthropic',
        ANTHROPIC_API_KEY: 'k',
        AI_MODEL: 'claude-opus-5-5',
      }),
    ).toThrow(/AI_PRICE_INPUT_USD_PER_MTOK/);
    const priced = loadConfig({
      ...base,
      AI_PROVIDER: 'anthropic',
      ANTHROPIC_API_KEY: 'k',
      AI_MODEL: 'claude-opus-5-5',
      AI_PRICE_INPUT_USD_PER_MTOK: '4',
      AI_PRICE_OUTPUT_USD_PER_MTOK: '20',
    });
    expect(priced.ai).toMatchObject({
      model: 'claude-opus-5-5',
      priceInputPerMTok: 4,
      priceOutputPerMTok: 20,
    });
  });

  it('rejects an effort level that cannot be used without thinking', () => {
    expect(() => loadConfig({ ...base, AI_EFFORT: 'max' })).toThrow(/AI_EFFORT/);
  });
});
