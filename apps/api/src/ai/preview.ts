import type { BriefingFact } from '@devdesk/shared';
import type { BriefingWriter, WriterInput, WriterResult } from './writer';

const PREVIEW_ITEMS = 6;

/** Which facts lead the preview: problems first, then upcoming work. */
const ORDER: BriefingFact['kind'][] = [
  'incident',
  'site',
  'task',
  'project',
  'repository',
  'activity',
];

/**
 * DevDesk's own template writer for local development. It restates the
 * highest-priority facts word for word and calls nothing outside this
 * process. Its briefings are labelled "Preview — not AI-written".
 *
 * It refuses to exist in production, as a second guard behind the
 * configuration check that already refuses AI_PROVIDER=preview there.
 */
export function createPreviewWriter(
  env: string | undefined = process.env.NODE_ENV,
): BriefingWriter {
  if (env === 'production') {
    throw new Error('The preview briefing writer cannot be used in production.');
  }
  return {
    provider: 'preview',
    model: null,
    async write({ facts }: WriterInput): Promise<WriterResult> {
      const chosen = [...facts]
        .sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind))
        .slice(0, PREVIEW_ITEMS);
      return {
        output: { items: chosen.map((fact) => ({ text: fact.statement, sourceIds: [fact.id] })) },
      };
    },
  };
}
