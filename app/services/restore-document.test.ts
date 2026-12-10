import { afterEach, describe, expect, it, vi } from 'vitest';

import { cachedDocument, rememberDocument, toCachedDocument, type KeyValueStore } from '@/app/lib/document-cache';
import { restoreDocument } from './sessionService';

function memoryStore(): KeyValueStore {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); },
  };
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const ID = 'doc-0b7c1f3e-6a52-4d1e-9a39-2f4c5d6e7f80';

function storeWithNote() {
  const store = memoryStore();
  rememberDocument(store, toCachedDocument(ID, 'notes.md', 'summary', null, [
    { id: `${ID}-section-1`, title: 'Cells', content: 'Cells are small.', order: 0 },
  ]));
  return store;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('restoreDocument', () => {
  it('sends the copy to the restore route and keeps it', async () => {
    const store = storeWithNote();
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { id: ID, restored: true, sections: 1 }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await restoreDocument(cachedDocument(store, ID)!, store);

    expect(result.restored).toBe(true);
    expect(fetchMock.mock.calls[0][0]).toMatch(new RegExp(`/api/documents/${ID}/restore$`));
    expect(cachedDocument(store, ID)).not.toBeNull();
  });

  it('drops the copy of a material that was deleted elsewhere', async () => {
    const store = storeWithNote();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(410, { reason: 'deleted' })));

    const result = await restoreDocument(cachedDocument(store, ID)!, store);

    expect(result).toEqual({ id: ID, restored: false, deleted: true });
    expect(cachedDocument(store, ID)).toBeNull();
  });

  it('keeps the copy when the restore fails for another reason', async () => {
    const store = storeWithNote();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(500, { error: 'boom' })));

    await expect(restoreDocument(cachedDocument(store, ID)!, store)).rejects.toThrow('Failed to restore document');
    expect(cachedDocument(store, ID)).not.toBeNull();
  });
});
