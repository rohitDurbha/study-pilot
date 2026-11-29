import { afterEach, describe, expect, it, vi } from 'vitest';

import { sendFile, UNREACHABLE_MESSAGE, UploadError, uploadErrorMessage } from './send-file';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const file = () => new File(['# Notes'], 'notes.md', { type: 'text/markdown' });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('uploadErrorMessage', () => {
  it('passes on the backend explanation for a refused file type or size', () => {
    expect(uploadErrorMessage(415, { error: 'Only PDF, text and Markdown files are accepted.' }))
      .toBe('Only PDF, text and Markdown files are accepted.');
    expect(uploadErrorMessage(413, { error: 'File is larger than 10 MB.' })).toBe('File is larger than 10 MB.');
  });

  it('falls back to a plain message when the body has no error', () => {
    expect(uploadErrorMessage(413, null)).toMatch(/larger than the upload limit/);
    expect(uploadErrorMessage(415, 'not json')).toMatch(/PDF, plain text and Markdown/);
    expect(uploadErrorMessage(502, null)).toBe('Upload failed with HTTP 502. Please try again.');
  });

  it('explains that the model is unavailable on a 503 and keeps the reason', () => {
    const message = uploadErrorMessage(503, {
      error: 'No language model provider is configured. Set GROQ_API_KEY or GEMINI_API_KEY.',
      reason: 'model_unavailable',
    });
    expect(message).toMatch(/^The study model could not process this file right now/);
    expect(message).toContain('GROQ_API_KEY');
  });

  it('trims a very long provider error', () => {
    const message = uploadErrorMessage(500, { error: 'x'.repeat(1000) });
    expect(message.length).toBeLessThan(300);
    expect(message.endsWith('...')).toBe(true);
  });
});

describe('sendFile', () => {
  it('returns the response when the upload succeeds', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { id: 'doc-1' }));
    vi.stubGlobal('fetch', fetchMock);

    const response = await sendFile(file(), 'http://api.test/upload');

    expect(await response.json()).toEqual({ id: 'doc-1' });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://api.test/upload');
    expect((init.body as FormData).get('file')).toBeInstanceOf(File);
  });

  it('throws an UploadError carrying the server message and status', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      jsonResponse(415, { error: 'Only PDF, text and Markdown files are accepted.' }),
    ));

    const error = await sendFile(file(), 'http://api.test/upload').catch((e) => e);

    expect(error).toBeInstanceOf(UploadError);
    expect(error.status).toBe(415);
    expect(error.message).toBe('Only PDF, text and Markdown files are accepted.');
  });

  it('copes with an error body that is not JSON', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>Bad gateway</html>', { status: 502 })));

    const error = await sendFile(file(), 'http://api.test/upload').catch((e) => e);

    expect(error.message).toBe('Upload failed with HTTP 502. Please try again.');
  });

  it('says the server is unreachable when the request never lands', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));

    const error = await sendFile(file(), 'http://api.test/upload').catch((e) => e);

    expect(error).toBeInstanceOf(UploadError);
    expect(error.status).toBe(0);
    expect(error.message).toBe(UNREACHABLE_MESSAGE);
  });
});
