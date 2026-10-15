import type { Prisma } from '@devdesk/database';
import {
  generateBriefingSchema,
  type BriefingFact,
  type BriefingItem,
  type BriefingReport,
  type BriefingStatus,
  type BriefingSummary,
  type GenerateBriefingResult,
} from '@devdesk/shared';
import { Router } from 'express';
import { WriterError, type WriterErrorCode } from '../ai/writer';
import { recordAudit } from '../audit';
import { costMicroUsd, reserve, settle, usageSnapshot } from '../briefing/budget';
import { buildFactSheet } from '../briefing/facts';
import { validateItems } from '../briefing/validate';
import { currentUser, HttpError, idParam, notFound, parse, type Deps } from '../http';

/** Briefings kept per user; older ones are deleted. Spend stays in ai_usage. */
export const KEEP_BRIEFINGS = 30;

/** What the user sees for each failure. Provider details stay in the server log. */
const FAILURE_MESSAGES: Record<WriterErrorCode | 'no_supported_items' | 'abandoned', string> = {
  auth: 'AI briefings are misconfigured on the server. Check its configuration.',
  rate_limited: 'The AI service is busy. Try again later.',
  unavailable: 'The AI service could not be reached. Try again later.',
  timeout: 'The AI service took too long to answer. Try again later.',
  refused: 'The AI service could not produce a usable briefing. Try again later.',
  truncated: 'The AI service could not produce a usable briefing. Try again later.',
  invalid_output: 'The AI service could not produce a usable briefing. Try again later.',
  no_supported_items:
    'None of the summary sentences could be checked against your facts, so none are shown. The facts are below.',
  abandoned: 'This briefing did not finish. Try again.',
};

const failureMessage = (code: string | null) =>
  code
    ? (FAILURE_MESSAGES[code as keyof typeof FAILURE_MESSAGES] ?? FAILURE_MESSAGES.unavailable)
    : null;

type ReportRow = Prisma.AiReportGetPayload<object>;

function toReport(row: ReportRow): BriefingReport {
  return {
    id: row.id,
    provider: row.provider,
    // Preview briefings never name a model: no model wrote them.
    model: row.provider === 'preview' ? null : row.model,
    status: row.status === 'succeeded' ? 'succeeded' : 'failed',
    createdAt: row.createdAt.toISOString(),
    facts: row.facts as unknown as BriefingFact[],
    items: (row.items as unknown as BriefingItem[] | null) ?? [],
    notCovered: row.notCovered as unknown as string[],
    droppedItems: row.droppedItems,
    errorMessage: row.status === 'failed' ? failureMessage(row.errorCode) : null,
  };
}

const DAY_MS = 86_400_000;

/** The viewer's date must be within a day of the server's, which covers every timezone. */
function checkToday(today: string, now: Date) {
  const offset = Math.abs(
    new Date(`${today}T00:00:00Z`).getTime() - Date.parse(now.toISOString().slice(0, 10)),
  );
  if (Number.isNaN(offset) || offset > DAY_MS) {
    throw new HttpError(400, 'invalid_input', 'Some fields are not valid.', {
      today: 'Send your local date; it must be within a day of the server date.',
    });
  }
}

/** Every query here filters on the session's userId. Never trust an id alone. */
export function briefingRoutes(deps: Deps): Router {
  const router = Router();
  const { prisma, config } = deps;
  const ai = config.ai;
  const writer = deps.briefingWriter;

  router.get('/status', async (_req, res) => {
    const { userId } = currentUser(res);
    const snapshot = await usageSnapshot(prisma, ai, userId);
    const available = ai.enabled && writer !== null;
    const body: BriefingStatus = {
      provider: available && writer ? writer.provider : ai.provider === 'off' ? 'off' : ai.provider,
      available,
      reason: available
        ? null
        : (ai.disabledReason ?? 'Briefings are not available on this server.'),
      model: available && writer ? writer.model : null,
      usedToday: snapshot.usedToday,
      dailyLimit: ai.dailyLimitPerUser,
      nextAllowedAt: snapshot.nextAllowedAt?.toISOString() ?? null,
      monthlyCapReached: snapshot.monthlyCapReached,
      generating: snapshot.generating,
    };
    res.json(body);
  });

  router.get('/', async (_req, res) => {
    const { userId } = currentUser(res);
    const rows = await prisma.aiReport.findMany({
      where: { userId, status: { not: 'pending' } },
      orderBy: { createdAt: 'desc' },
      take: KEEP_BRIEFINGS,
    });
    res.json(
      rows.map((row): BriefingSummary => ({
        id: row.id,
        provider: row.provider,
        status: row.status === 'succeeded' ? 'succeeded' : 'failed',
        createdAt: row.createdAt.toISOString(),
        itemCount: ((row.items as unknown[] | null) ?? []).length,
      })),
    );
  });

  router.get('/latest', async (_req, res) => {
    const { userId } = currentUser(res);
    const row = await prisma.aiReport.findFirst({
      where: { userId, status: { not: 'pending' } },
      orderBy: { createdAt: 'desc' },
    });
    res.json(row ? toReport(row) : null);
  });

  router.get('/:id', async (req, res) => {
    const { userId } = currentUser(res);
    const row = await prisma.aiReport.findFirst({
      where: { id: idParam(req, 'That briefing'), userId, status: { not: 'pending' } },
    });
    if (!row) throw notFound('That briefing');
    res.json(toReport(row));
  });

  router.post('/', async (req, res) => {
    const { userId } = currentUser(res);
    if (!ai.enabled || !writer) {
      throw new HttpError(
        503,
        'briefings_unavailable',
        ai.disabledReason ?? 'Briefings are not available on this server.',
      );
    }
    const { today } = parse(generateBriefingSchema, req.body);
    const now = new Date();
    checkToday(today, now);

    const sheet = await buildFactSheet(prisma, userId, { today, now, maxChars: ai.maxInputChars });

    // Nothing has changed since the last successful briefing from this writer:
    // return it as it is. No provider call, and no allowance used.
    const previous = await prisma.aiReport.findFirst({
      where: {
        userId,
        status: 'succeeded',
        factsHash: sheet.hash,
        provider: writer.provider,
        model: writer.model,
      },
      orderBy: { createdAt: 'desc' },
    });
    if (previous) {
      const body: GenerateBriefingResult = { briefing: toReport(previous), reused: true };
      res.json(body);
      return;
    }

    const factsJson = sheet.facts as unknown as Prisma.InputJsonValue;
    const reservation = await reserve(prisma, ai, {
      userId,
      provider: writer.provider,
      model: writer.model,
      factsHash: sheet.hash,
      facts: factsJson,
      notCovered: sheet.notCovered,
      inputChars: JSON.stringify(sheet.facts).length + JSON.stringify(sheet.notCovered).length,
      onCapReached: () =>
        recordAudit(prisma, { userId, action: 'ai.cap_reached', resourceType: 'ai_usage' }),
    });

    let status: 'succeeded' | 'failed' = 'failed';
    let errorCode: string | null = null;
    try {
      const result = await writer.write({ facts: sheet.facts, notCovered: sheet.notCovered });
      const cost = result.usage
        ? costMicroUsd(ai, result.usage.inputTokens, result.usage.outputTokens)
        : 0n;
      const checked = validateItems(result.output, sheet.facts);
      if (!checked) {
        errorCode = 'invalid_output';
      } else if (checked.items.length === 0 && sheet.facts.length > 0) {
        errorCode = 'no_supported_items';
      } else {
        status = 'succeeded';
      }
      await prisma.aiReport.update({
        where: { id: reservation.reportId },
        data: {
          status,
          errorCode,
          items: (checked?.items ?? []) as unknown as Prisma.InputJsonValue,
          droppedItems: checked?.dropped ?? 0,
          completedAt: new Date(),
        },
      });
      await settle(prisma, reservation.usageId, {
        status,
        costMicroUsd: cost,
        inputTokens: result.usage?.inputTokens,
        outputTokens: result.usage?.outputTokens,
      });
      if (checked && checked.dropped > 0) {
        req.log.info({ reasons: checked.reasons }, 'Briefing items dropped by validation');
      }
    } catch (error) {
      const failure = error instanceof WriterError ? error : new WriterError('unavailable', false);
      errorCode = failure.code;
      // Log the classification only: never the request, the facts or any credential.
      req.log.warn(
        { code: failure.code, costKnown: failure.costKnown },
        'Briefing provider failed',
      );
      await prisma.aiReport.update({
        where: { id: reservation.reportId },
        data: { status: 'failed', errorCode, completedAt: new Date() },
      });
      await settle(prisma, reservation.usageId, {
        status: 'failed',
        // When the cost is unknown, the worst-case reservation stays counted.
        costMicroUsd: failure.costKnown
          ? failure.usage
            ? costMicroUsd(ai, failure.usage.inputTokens, failure.usage.outputTokens)
            : 0n
          : reservation.reservedMicroUsd,
        inputTokens: failure.usage?.inputTokens,
        outputTokens: failure.usage?.outputTokens,
      });
    }

    await recordAudit(prisma, {
      userId,
      action: 'briefing.generate',
      resourceType: 'briefing',
      resourceId: reservation.reportId,
    });

    // Keep the newest briefings only. Usage rows survive, so spend stays counted.
    const keep = await prisma.aiReport.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: KEEP_BRIEFINGS,
      select: { id: true },
    });
    await prisma.aiReport.deleteMany({
      where: { userId, status: { not: 'pending' }, id: { notIn: keep.map((row) => row.id) } },
    });

    const row = await prisma.aiReport.findFirstOrThrow({
      where: { id: reservation.reportId, userId },
    });
    if (status === 'failed' && errorCode !== 'no_supported_items') {
      const code = errorCode as WriterErrorCode;
      throw new HttpError(
        code === 'rate_limited' ? 503 : 502,
        `briefing_${code}`,
        FAILURE_MESSAGES[code],
      );
    }
    const body: GenerateBriefingResult = { briefing: toReport(row), reused: false };
    res.status(201).json(body);
  });

  return router;
}
