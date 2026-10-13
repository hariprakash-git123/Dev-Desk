import { ApiError } from './session';

export type FieldErrors = Record<string, string>;

/** The first message for each field from a failed Zod parse. */
export function validationErrors(issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>) {
  const errors: FieldErrors = {};
  for (const issue of issues) {
    errors[String(issue.path[0] ?? '_')] ??= issue.message;
  }
  return errors;
}

/**
 * Splits a failed save into messages for specific fields and one general
 * message. The server validates again after the browser does, so its field
 * messages are shown in the same place as the browser's.
 */
export function saveFailure(
  error: unknown,
  fallback: string,
): { fields: FieldErrors; message: string | null } {
  if (error instanceof ApiError && Object.keys(error.fields).length > 0) {
    return { fields: error.fields, message: null };
  }
  return { fields: {}, message: error instanceof Error ? error.message : fallback };
}
