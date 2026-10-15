import type { BriefingFact, BriefingItem } from '@devdesk/shared';
import { z } from 'zod';
import {
  extractDates,
  extractDomains,
  extractNumbers,
  extractQuoted,
  extractStatuses,
  forbiddenContent,
} from './text';

export const MAX_ITEMS = 8;
export const MAX_ITEM_LENGTH = 300;
export const MAX_SOURCES_PER_ITEM = 5;

/** The only shape a writer's output may take. Anything else is rejected whole. */
export const writerOutputSchema = z.object({
  items: z.array(z.object({ text: z.string(), sourceIds: z.array(z.string()) })),
});

export type RejectionReason =
  | 'no_sources'
  | 'too_many_sources'
  | 'unknown_source'
  | 'too_long'
  | 'url'
  | 'email'
  | 'markup'
  | 'line_break'
  | 'unsupported_number'
  | 'unsupported_date'
  | 'unsupported_status'
  | 'unsupported_quote'
  | 'unsupported_domain'
  | 'uncited_subject'
  | 'empty';

export interface ValidationResult {
  items: BriefingItem[];
  dropped: number;
  reasons: RejectionReason[];
}

/** Why an item is not supported by the facts it cites, or null when it is. */
function check(
  item: BriefingItem,
  facts: Map<string, BriefingFact>,
  all: BriefingFact[],
): RejectionReason | null {
  const text = item.text.trim();
  if (!text) return 'empty';
  if (text.length > MAX_ITEM_LENGTH) return 'too_long';
  const forbidden = forbiddenContent(text);
  if (forbidden) return forbidden as RejectionReason;

  const ids = [...new Set(item.sourceIds)];
  if (ids.length === 0) return 'no_sources';
  if (ids.length > MAX_SOURCES_PER_ITEM) return 'too_many_sources';
  const cited = ids.map((id) => facts.get(id));
  if (cited.some((fact) => !fact)) return 'unknown_source';
  const sources = cited as BriefingFact[];
  const citedText = sources.map((fact) => fact.statement.toLowerCase()).join(' \n ');

  const numbers = new Set(sources.flatMap((fact) => fact.numbers));
  if (extractNumbers(text).some((value) => !numbers.has(value))) return 'unsupported_number';

  const dates = new Set(sources.flatMap((fact) => fact.dates));
  if (extractDates(text).some((value) => !dates.has(value))) return 'unsupported_date';

  const statuses = new Set(sources.flatMap((fact) => fact.statuses));
  if (extractStatuses(text).some((value) => !statuses.has(value))) return 'unsupported_status';

  // A quoted title must be quoted exactly as a cited fact states it.
  if (extractQuoted(text).some((quote) => !citedText.includes(quote.toLowerCase()))) {
    return 'unsupported_quote';
  }
  if (extractDomains(text).some((domain) => !citedText.includes(domain)))
    return 'unsupported_domain';

  // Naming a site, task, project or repository whose fact is not cited means
  // the sentence is about something its sources do not cover.
  const lower = text.toLowerCase();
  for (const fact of all) {
    if (ids.includes(fact.id)) continue;
    for (const name of fact.names) {
      const needle = name.toLowerCase();
      if (needle.length >= 4 && lower.includes(needle) && !citedText.includes(needle)) {
        return 'uncited_subject';
      }
    }
  }
  return null;
}

/**
 * Keeps only summary items that the cited facts support. Rejected items are
 * counted, never shown. This catches invented numbers, dates, statuses,
 * conclusions, links and mismatched sources; it cannot prove that free
 * wording is faithful, which is why the Facts panel stays authoritative.
 */
export function validateItems(output: unknown, factList: BriefingFact[]): ValidationResult | null {
  const parsed = writerOutputSchema.safeParse(output);
  if (!parsed.success) return null;
  const facts = new Map(factList.map((fact) => [fact.id, fact]));
  const items: BriefingItem[] = [];
  const reasons: RejectionReason[] = [];
  for (const raw of parsed.data.items) {
    // Beyond the item limit everything is dropped unread.
    if (items.length >= MAX_ITEMS) continue;
    const item = { text: raw.text.trim(), sourceIds: [...new Set(raw.sourceIds)] };
    const reason = check(item, facts, factList);
    if (reason) reasons.push(reason);
    else items.push(item);
  }
  return { items, dropped: parsed.data.items.length - items.length, reasons };
}
