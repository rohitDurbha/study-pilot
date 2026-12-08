import { describe, expect, it } from 'vitest';

import { BackendError, backendError, backendErrorMessage } from './backend-error';
import { uploadErrorMessage } from './send-file';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('backendErrorMessage', () => {
  it('shows the rate limit explanation as the backend wrote it', () => {
    const error = 'Too many study model requests in the last minute. Please wait 42 seconds and try again.';
    expect(backendErrorMessage(429, { error, reason: 'rate_limited' }, 'make a quiz')).toBe(error);
    expect(backendErrorMessage(429, null, 'make a quiz')).toMatch(/wait a minute/);
  });

  it('explains a missing model and names what failed otherwise', () => {
    expect(backendErrorMessage(503, { error: 'Every provider failed.' }, 'make a quiz'))
      .toBe('The study model could not answer right now. Please try again in a minute. (Every provider failed.)');
    expect(backendErrorMessage(500, { error: 'boom' }, 'make a quiz')).toBe('Could not make a quiz: boom');
    expect(backendErrorMessage(502, 'not json', 'make a quiz')).toBe('Could not make a quiz (HTTP 502). Please try again.');
  });
});

describe('backendError', () => {
  it('reads the status, reason and message from a refused reply', async () => {
    const error = await backendError(
      json(429, { error: 'Please come back tomorrow.', reason: 'rate_limited', limit: 'daily_tokens' }),
      'answer that',
    );
    expect(error).toBeInstanceOf(BackendError);
    expect(error.status).toBe(429);
    expect(error.reason).toBe('rate_limited');
    expect(error.message).toBe('Please come back tomorrow.');
  });

  it('copes with a body that is not JSON', async () => {
    const error = await backendError(new Response('<html>', { status: 504 }), 'make flashcards');
    expect(error.reason).toBeUndefined();
    expect(error.message).toBe('Could not make flashcards (HTTP 504). Please try again.');
  });
});

describe('uploadErrorMessage', () => {
  it('passes on the rate limit explanation for an upload', () => {
    expect(uploadErrorMessage(429, { error: 'Please come back tomorrow.', reason: 'rate_limited' }))
      .toBe('Please come back tomorrow.');
  });
});
