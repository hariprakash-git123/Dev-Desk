import type { BriefingFact, BriefingProvider } from '@devdesk/shared';

export interface WriterInput {
  facts: BriefingFact[];
  notCovered: string[];
}

export interface WriterUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface WriterResult {
  /** Unchecked output. The briefing route validates it against the facts. */
  output: unknown;
  /** Token counts the provider reported. Absent for preview, which costs nothing. */
  usage?: WriterUsage;
}

/** Writes summary sentences for a fact sheet. */
export interface BriefingWriter {
  provider: BriefingProvider;
  /** The model that writes, or null when no model is involved (preview). */
  model: string | null;
  write(input: WriterInput): Promise<WriterResult>;
}

export type WriterErrorCode =
  'auth' | 'rate_limited' | 'unavailable' | 'timeout' | 'refused' | 'truncated' | 'invalid_output';

/**
 * A provider failure, already classified. `costKnown` is false when the
 * request may have been processed and billed without DevDesk learning the
 * cost; the budget then keeps the worst-case reservation.
 */
export class WriterError extends Error {
  constructor(
    readonly code: WriterErrorCode,
    readonly costKnown: boolean,
    readonly usage?: WriterUsage,
  ) {
    super(`Briefing writer failed: ${code}`);
    this.name = 'WriterError';
  }
}
