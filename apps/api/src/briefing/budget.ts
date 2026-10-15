import type { Prisma, PrismaClient } from '@devdesk/database';
import type { AiConfig } from '../config';
import { HttpError } from '../http';

/**
 * One fixed key for a PostgreSQL transaction lock. Every reservation takes it,
 * so simultaneous requests are checked against the limits one at a time and
 * can never together exceed them.
 */
const BUDGET_LOCK_KEY = 61_000_006;

/** Extra time after the provider timeout before a pending generation counts as abandoned. */
const ABANDON_GRACE_MS = 60_000;

const startOfUtcDay = (now: Date) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
const startOfUtcMonth = (now: Date) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
const startOfNextUtcMonth = (now: Date) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));

/** $ per million tokens is the same number as micro-dollars per token. */
export function costMicroUsd(ai: AiConfig, inputTokens: number, outputTokens: number): bigint {
  return BigInt(
    Math.ceil(inputTokens * ai.priceInputPerMTok + outputTokens * ai.priceOutputPerMTok),
  );
}

/**
 * The most one request could cost: input estimated generously at one token
 * per two characters (real text averages more), output at the full limit.
 */
export function worstCaseMicroUsd(ai: AiConfig, inputChars: number): bigint {
  return costMicroUsd(ai, Math.ceil(inputChars / 2) + 2_000, ai.maxOutputTokens);
}

export interface UsageSnapshot {
  usedToday: number;
  generating: boolean;
  nextAllowedAt: Date | null;
  monthlyCapReached: boolean;
}

type Db = PrismaClient | Prisma.TransactionClient;

/** Marks generations that never finished (for example, the API stopped mid-call) as failed. */
async function expireAbandoned(db: Db, ai: AiConfig, now: Date) {
  const cutoff = new Date(now.getTime() - ai.timeoutMs - ABANDON_GRACE_MS);
  const stale = await db.aiUsage.findMany({
    where: { status: 'pending', createdAt: { lt: cutoff } },
    select: { id: true, reservedMicroUsd: true, reportId: true },
  });
  for (const row of stale) {
    // The cost is unknown, so the worst case stays counted.
    await db.aiUsage.update({
      where: { id: row.id },
      data: { status: 'failed', costMicroUsd: row.reservedMicroUsd, settledAt: now },
    });
    if (row.reportId) {
      await db.aiReport.updateMany({
        where: { id: row.reportId, status: 'pending' },
        data: { status: 'failed', errorCode: 'abandoned', completedAt: now },
      });
    }
  }
}

async function monthSpend(db: Db, now: Date): Promise<bigint> {
  const rows = await db.$queryRaw<Array<{ total: bigint | null }>>`
    SELECT COALESCE(SUM(COALESCE(cost_micro_usd, reserved_micro_usd)), 0)::bigint AS total
    FROM ai_usage
    WHERE created_at >= ${startOfUtcMonth(now)} AND provider = 'anthropic'`;
  return rows[0]?.total ?? 0n;
}

/** What the Briefing page shows: usage today, whether a limit applies, and until when. */
export async function usageSnapshot(
  prisma: PrismaClient,
  ai: AiConfig,
  userId: string,
  now: Date = new Date(),
): Promise<UsageSnapshot> {
  const dayStart = startOfUtcDay(now);
  const [usedToday, globalToday, pending, last, spent] = await Promise.all([
    prisma.aiUsage.count({ where: { userId, createdAt: { gte: dayStart } } }),
    prisma.aiUsage.count({ where: { createdAt: { gte: dayStart } } }),
    prisma.aiUsage.count({ where: { userId, status: 'pending' } }),
    prisma.aiUsage.findFirst({ where: { userId }, orderBy: { createdAt: 'desc' } }),
    monthSpend(prisma, now),
  ]);
  const candidates: Date[] = [];
  if (usedToday >= ai.dailyLimitPerUser || globalToday >= ai.dailyLimitGlobal) {
    candidates.push(new Date(dayStart.getTime() + 86_400_000));
  }
  if (last) {
    const cooldownEnds = new Date(last.createdAt.getTime() + ai.cooldownSeconds * 1000);
    if (cooldownEnds > now) candidates.push(cooldownEnds);
  }
  const monthlyCapReached =
    ai.provider === 'anthropic' && spent >= BigInt(Math.round(ai.monthlyBudgetUsd * 1_000_000));
  if (monthlyCapReached) candidates.push(startOfNextUtcMonth(now));
  return {
    usedToday,
    generating: pending > 0,
    nextAllowedAt: candidates.length
      ? new Date(Math.max(...candidates.map((d) => d.getTime())))
      : null,
    monthlyCapReached,
  };
}

export interface Reservation {
  reportId: string;
  usageId: string;
  reservedMicroUsd: bigint;
}

const utcTime = (date: Date) => `${date.toISOString().slice(11, 16)} UTC`;

/**
 * Checks every limit and, if all pass, records a pending briefing and a
 * pending usage row holding the worst-case cost. Runs under one transaction
 * lock, so concurrent requests cannot slip past a limit together.
 */
export async function reserve(
  prisma: PrismaClient,
  ai: AiConfig,
  input: {
    userId: string;
    provider: 'preview' | 'anthropic';
    model: string | null;
    factsHash: string;
    facts: Prisma.InputJsonValue;
    notCovered: Prisma.InputJsonValue;
    inputChars: number;
    onCapReached: () => Promise<unknown>;
  },
  now: Date = new Date(),
): Promise<Reservation> {
  let capReached = false;
  try {
    return await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${BUDGET_LOCK_KEY})`;
        await expireAbandoned(tx, ai, now);

        const { userId } = input;
        if (await tx.aiUsage.count({ where: { userId, status: 'pending' } })) {
          throw new HttpError(
            409,
            'briefing_in_progress',
            'A briefing is already being generated. Wait for it to finish.',
          );
        }

        const dayStart = startOfUtcDay(now);
        const tomorrow = new Date(dayStart.getTime() + 86_400_000);
        const usedToday = await tx.aiUsage.count({
          where: { userId, createdAt: { gte: dayStart } },
        });
        if (usedToday >= ai.dailyLimitPerUser) {
          throw new HttpError(
            429,
            'daily_limit',
            `You've used today's ${ai.dailyLimitPerUser} briefings. The next is available at 00:00 UTC (${tomorrow.toISOString().slice(0, 10)}).`,
          );
        }
        if (
          (await tx.aiUsage.count({ where: { createdAt: { gte: dayStart } } })) >=
          ai.dailyLimitGlobal
        ) {
          throw new HttpError(
            429,
            'global_daily_limit',
            'DevDesk has reached its briefing limit for today. Try again after 00:00 UTC.',
          );
        }

        const last = await tx.aiUsage.findFirst({
          where: { userId },
          orderBy: { createdAt: 'desc' },
        });
        if (last) {
          const cooldownEnds = new Date(last.createdAt.getTime() + ai.cooldownSeconds * 1000);
          if (cooldownEnds > now) {
            const minutes = Math.ceil((cooldownEnds.getTime() - now.getTime()) / 60_000);
            throw new HttpError(
              429,
              'cooldown',
              `You can generate another briefing in ${minutes} minute${minutes === 1 ? '' : 's'}, at ${utcTime(cooldownEnds)}.`,
            );
          }
        }

        if ((await tx.aiUsage.count({ where: { status: 'pending' } })) >= ai.maxConcurrent) {
          throw new HttpError(
            429,
            'busy',
            'Other briefings are being generated. Try again in a minute.',
          );
        }

        // Preview costs nothing and never touches the monthly budget.
        const reservedMicroUsd =
          input.provider === 'anthropic' ? worstCaseMicroUsd(ai, input.inputChars) : 0n;
        if (input.provider === 'anthropic') {
          const cap = BigInt(Math.round(ai.monthlyBudgetUsd * 1_000_000));
          if ((await monthSpend(tx, now)) + reservedMicroUsd > cap) {
            capReached = true;
            const resumes = startOfNextUtcMonth(now).toISOString().slice(0, 10);
            throw new HttpError(
              429,
              'monthly_cap',
              `DevDesk's monthly AI budget is used up. Briefings resume on ${resumes}.`,
            );
          }
        }

        const report = await tx.aiReport.create({
          data: {
            userId,
            provider: input.provider,
            model: input.model,
            factsHash: input.factsHash,
            facts: input.facts,
            notCovered: input.notCovered,
          },
        });
        const usage = await tx.aiUsage.create({
          data: {
            userId,
            reportId: report.id,
            provider: input.provider,
            model: input.model,
            reservedMicroUsd,
          },
        });
        return { reportId: report.id, usageId: usage.id, reservedMicroUsd };
      },
      // Waiting for the lock is expected when requests arrive together.
      { maxWait: 15_000, timeout: 15_000 },
    );
  } finally {
    if (capReached) await input.onCapReached();
  }
}

/** Replaces the reservation with the actual outcome and cost. */
export async function settle(
  prisma: PrismaClient,
  usageId: string,
  outcome: {
    status: 'succeeded' | 'failed';
    costMicroUsd: bigint;
    inputTokens?: number;
    outputTokens?: number;
  },
) {
  await prisma.aiUsage.update({
    where: { id: usageId },
    data: {
      status: outcome.status,
      costMicroUsd: outcome.costMicroUsd,
      inputTokens: outcome.inputTokens ?? null,
      outputTokens: outcome.outputTokens ?? null,
      settledAt: new Date(),
    },
  });
}
