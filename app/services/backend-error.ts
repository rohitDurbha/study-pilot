'use client';

/** Most characters of a server error shown to the student. */
const MAX_DETAIL_LENGTH = 240;

/** A request the backend refused, with a message fit to show the student. */
export class BackendError extends Error {
  readonly status: number;
  readonly reason?: string;

  constructor(message: string, status: number, reason?: string) {
    super(message);
    this.name = 'BackendError';
    this.status = status;
    this.reason = reason;
  }
}

export function trimDetail(detail: string): string {
  const text = detail.trim();
  return text.length > MAX_DETAIL_LENGTH ? `${text.slice(0, MAX_DETAIL_LENGTH - 3)}...` : text;
}

function field(body: unknown, name: string): string {
  if (body && typeof body === 'object') {
    const value = (body as Record<string, unknown>)[name];
    if (typeof value === 'string') return value;
  }
  return '';
}

/**
 * Explain a refused request from a route that calls the study model.
 *
 * The backend answers 429 with `reason: "rate_limited"` when a visitor or the
 * day has used its share of the free model allowance, and the error already
 * says when to come back, so it is shown as it is. A 503 means no model could
 * answer right now. Anything else names what failed.
 */
export function backendErrorMessage(status: number, body: unknown, action: string): string {
  const detail = trimDetail(field(body, 'error'));
  if (status === 429) {
    return detail || `Too many requests to the study model. Please wait a minute and try again.`;
  }
  if (status === 503) {
    return 'The study model could not answer right now. Please try again in a minute.' + (detail ? ` (${detail})` : '');
  }
  return detail ? `Could not ${action}: ${detail}` : `Could not ${action} (HTTP ${status}). Please try again.`;
}

/** Read a failed response and build the BackendError to throw. */
export async function backendError(res: Response, action: string): Promise<BackendError> {
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    // The body was not JSON, so only the status is known.
  }
  return new BackendError(backendErrorMessage(res.status, body, action), res.status, field(body, 'reason') || undefined);
}
