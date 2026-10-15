/**
 * Opt-in check that the real AI provider works, making at most ONE request.
 *
 *   AI_SMOKE=1 npm run ai:smoke
 *
 * It refuses to run unless AI_SMOKE=1, AI_PROVIDER=anthropic and
 * ANTHROPIC_API_KEY are all set. It sends invented facts, never your data,
 * makes no retries, records the cost in the ai_usage ledger so the monthly
 * budget stays accurate, and prints the token counts and estimated cost.
 */
import { createPrismaClient } from '@devdesk/database';
import type { BriefingFact } from '@devdesk/shared';
import { createAnthropicWriter } from '../src/ai/anthropic';
import { WriterError } from '../src/ai/writer';
import { costMicroUsd, worstCaseMicroUsd } from '../src/briefing/budget';
import { validateItems } from '../src/briefing/validate';
import { loadConfig, loadDotEnv } from '../src/config';

loadDotEnv();

const stop = (message: string): never => {
  console.error(`ai:smoke: ${message}`);
  process.exit(1);
};

if (process.env.AI_SMOKE !== '1')
  stop('refusing to run: set AI_SMOKE=1 to allow one real, billed request.');
const config = loadConfig();
if (config.ai.provider !== 'anthropic') stop('refusing to run: AI_PROVIDER must be anthropic.');
const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
if (!apiKey) stop('refusing to run: ANTHROPIC_API_KEY is not set.');

const today = new Date().toISOString().slice(0, 10);
const facts: BriefingFact[] = [
  {
    id: 'F1',
    kind: 'incident',
    label: 'Site: Example shop',
    statement: `Example shop is down: an incident has been open since ${today} 09:00 UTC. 3 checks in a row failed. Latest: Server responded with 503 Service Unavailable.`,
    href: '/monitoring/example',
    numbers: [3, 503],
    dates: [today, '09:00', 'today'],
    statuses: ['down', 'incident', 'failed', 'outage', 'failing', 'failure'],
    names: ['Example shop'],
  },
  {
    id: 'F2',
    kind: 'task',
    label: 'Task: Write release notes',
    statement: `Task “Write release notes” in project Example is due today, ${today}. Priority: high. Status: todo.`,
    href: '/projects/example',
    numbers: [],
    dates: [today, 'today'],
    statuses: ['due'],
    names: ['Write release notes', 'Example'],
  },
];
const notCovered = ['This is a smoke test with invented facts.'];

const prisma = createPrismaClient(config.databaseUrl);
const monthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
const rows = await prisma.$queryRaw<Array<{ total: bigint }>>`
  SELECT COALESCE(SUM(COALESCE(cost_micro_usd, reserved_micro_usd)), 0)::bigint AS total
  FROM ai_usage WHERE created_at >= ${monthStart} AND provider = 'anthropic'`;
const total = rows[0]?.total ?? 0n;
const worst = worstCaseMicroUsd(config.ai, JSON.stringify({ facts, notCovered }).length);
if (total + worst > BigInt(Math.round(config.ai.monthlyBudgetUsd * 1_000_000))) {
  await prisma.$disconnect();
  stop('refusing to run: the monthly AI budget would be exceeded.');
}

// Exactly one attempt, whatever AI_MAX_RETRIES says.
const writer = createAnthropicWriter({ ...config.ai, maxRetries: 0 }, { apiKey });
const usageRow = await prisma.aiUsage.create({
  data: { provider: 'anthropic', model: config.ai.model, reservedMicroUsd: worst },
});
const dollars = (micro: bigint) => `$${(Number(micro) / 1_000_000).toFixed(6)}`;

try {
  const result = await writer.write({ facts, notCovered });
  const usage = result.usage!;
  const cost = costMicroUsd(config.ai, usage.inputTokens, usage.outputTokens);
  const checked = validateItems(result.output, facts);
  await prisma.aiUsage.update({
    where: { id: usageRow.id },
    data: {
      status: 'succeeded',
      costMicroUsd: cost,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      settledAt: new Date(),
    },
  });
  console.log(`model:          ${config.ai.model}`);
  console.log(`input tokens:   ${usage.inputTokens}`);
  console.log(`output tokens:  ${usage.outputTokens}`);
  console.log(
    `estimated cost: ${dollars(cost)} (list prices ${config.ai.priceInputPerMTok}/${config.ai.priceOutputPerMTok} USD per million tokens)`,
  );
  console.log(
    `items kept:     ${checked?.items.length ?? 0}, dropped: ${checked?.dropped ?? 'output not usable'}`,
  );
  for (const item of checked?.items ?? [])
    console.log(`  - ${item.text} [${item.sourceIds.join(', ')}]`);
} catch (error) {
  const failure = error instanceof WriterError ? error : new WriterError('unavailable', false);
  const cost = failure.costKnown
    ? failure.usage
      ? costMicroUsd(config.ai, failure.usage.inputTokens, failure.usage.outputTokens)
      : 0n
    : worst;
  await prisma.aiUsage.update({
    where: { id: usageRow.id },
    data: { status: 'failed', costMicroUsd: cost, settledAt: new Date() },
  });
  console.error(`ai:smoke: the request failed (${failure.code}); recorded cost ${dollars(cost)}.`);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
