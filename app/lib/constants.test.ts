import { describe, expect, it } from 'vitest';

import { backendAssetUrl } from './constants';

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
