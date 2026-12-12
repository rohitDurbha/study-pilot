import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { CHAT_MESSAGE_MAX_CHARS, backendAssetUrl } from './constants';

describe('backendAssetUrl', () => {
  it('puts a backend path under the backend address', () => {
    expect(backendAssetUrl('/static/clip.mp3', '/backend')).toBe('/backend/static/clip.mp3');
    expect(backendAssetUrl('static/clip.mp3', 'http://127.0.0.1:5005')).toBe(
      'http://127.0.0.1:5005/static/clip.mp3',
    );
  });

  it('leaves inline audio and absolute addresses alone', () => {
    const inline = 'data:audio/mpeg;base64,SUQz';
    expect(backendAssetUrl(inline, '/backend')).toBe(inline);
    expect(backendAssetUrl('https://cdn.example.com/a.mp3', '/backend')).toBe('https://cdn.example.com/a.mp3');
  });
});

describe('CHAT_MESSAGE_MAX_CHARS', () => {
  it('matches the backend default so the chat box never sends a message the backend refuses', () => {
    const source = readFileSync('backend/prompt_limits.py', 'utf8');
    const match = source.match(/DEFAULT_CHAT_MESSAGE_CHARS = (\d+)/);
    expect(match).not.toBeNull();
    expect(CHAT_MESSAGE_MAX_CHARS).toBe(Number(match![1]));
  });
});
