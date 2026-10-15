import type { AiConfig } from '../config';
import { createAnthropicWriter } from './anthropic';
import { createPreviewWriter } from './preview';
import type { BriefingWriter } from './writer';

/**
 * Picks the writer for the configured provider, or null when briefings are
 * off or cannot run. The real provider is created only with
 * AI_PROVIDER=anthropic and a key; there is no fallback from one provider to
 * another, so a missing key never turns into preview output or vice versa.
 */
export function createBriefingWriter(
  ai: AiConfig,
  apiKey: string | undefined,
): BriefingWriter | null {
  if (!ai.enabled) return null;
  if (ai.provider === 'preview') return createPreviewWriter();
  if (ai.provider === 'anthropic' && apiKey?.trim()) {
    return createAnthropicWriter(ai, { apiKey: apiKey.trim() });
  }
  return null;
}
