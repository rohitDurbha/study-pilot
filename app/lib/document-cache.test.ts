import { describe, expect, it } from 'vitest';
import {
  CACHE_KEY,
  MAX_CACHE_CHARS,
  MAX_DOCUMENTS,
  cachedDocument,
  forgetDocument,
  missingFromServer,
  readCache,
  recordProgress,
  rememberDocument,
  restorePayload,
  toCachedDocument,
  type KeyValueStore,
} from './document-cache';

function memoryStore(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); },
  };
}

function doc(id: string, content = 'Cells are small.', now = 1) {
  return toCachedDocument(id, `${id}.md`, 'summary', { concepts: [] }, [
    { id: `${id}-section-1`, title: 'One', content, order: 0, status: 'not_started' },
    { id: `${id}-section-2`, title: 'Two', content: 'b', order: 1 },
  ], now);
}

describe('document cache', () => {
  it('sends the kind and level of each section back on a restore', () => {
    const store = memoryStore();
    rememberDocument(store, toCachedDocument('doc-k', 'k.md', '', null, [
      { id: 'doc-k-section-1', title: 'One', content: 'a', order: 0, kind: 'math', level: 'advanced' },
    ]));
    const sent = restorePayload(cachedDocument(store, 'doc-k')!);
    expect(sent.sections[0]).toMatchObject({ kind: 'math', level: 'advanced' });
  });

  it('keeps an uploaded document and reads it back', () => {
    const store = memoryStore();
    expect(rememberDocument(store, doc('doc-a'))).toBe(true);

    const cached = cachedDocument(store, 'doc-a');
    expect(cached?.filename).toBe('doc-a.md');
    expect(cached?.sections.map((s) => [s.id, s.status, s.quiz_score])).toEqual([
      ['doc-a-section-1', 'not_started', null],
      ['doc-a-section-2', 'not_started', null],
    ]);
    expect(cachedDocument(store, 'doc-b')).toBeNull();
    expect(cachedDocument(store, null)).toBeNull();
  });

  it('puts the newest document first and keeps a limited number', () => {
    const store = memoryStore();
    for (let i = 0; i < MAX_DOCUMENTS + 2; i++) rememberDocument(store, doc(`doc-${i}`));
    rememberDocument(store, doc('doc-3'));

    const ids = readCache(store).map((d) => d.id);
    expect(ids).toHaveLength(MAX_DOCUMENTS);
    expect(ids[0]).toBe('doc-3');
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).not.toContain('doc-0');
  });

  it('drops the oldest documents when the cache grows too large', () => {
    const store = memoryStore();
    const big = 'x'.repeat(Math.floor(MAX_CACHE_CHARS / 3));
    rememberDocument(store, doc('doc-old', big));
    rememberDocument(store, doc('doc-mid', big));
    expect(rememberDocument(store, doc('doc-new', big))).toBe(true);

    expect(readCache(store).map((d) => d.id)).toEqual(['doc-new', 'doc-mid']);
    expect(store.data.get(CACHE_KEY)!.length).toBeLessThanOrEqual(MAX_CACHE_CHARS);
  });

  it('refuses a document larger than the whole cache without losing the others', () => {
    const store = memoryStore();
    rememberDocument(store, doc('doc-small'));
    expect(rememberDocument(store, doc('doc-huge', 'x'.repeat(MAX_CACHE_CHARS)))).toBe(false);
    expect(readCache(store).map((d) => d.id)).toEqual(['doc-small']);
  });

  it('copies section progress into the cached document', () => {
    const store = memoryStore();
    rememberDocument(store, doc('doc-a'));
    recordProgress(store, 'doc-a', [
      { id: 'doc-a-section-1', status: 'mastered', quiz_score: 0.9 },
      { id: 'doc-a-section-2', status: 'read' },
      { id: 'elsewhere', status: 'read' },
    ]);

    expect(cachedDocument(store, 'doc-a')?.sections.map((s) => [s.status, s.quiz_score])).toEqual([
      ['mastered', 0.9],
      ['read', null],
    ]);
    recordProgress(store, 'doc-missing', [{ id: 'x', status: 'read' }]);
    recordProgress(store, null, [{ id: 'x', status: 'read' }]);
    expect(readCache(store)).toHaveLength(1);
  });

  it('forgets a deleted document so it is never restored', () => {
    const store = memoryStore();
    rememberDocument(store, doc('doc-a'));
    rememberDocument(store, doc('doc-b'));

    forgetDocument(store, 'doc-a');
    forgetDocument(store, 'doc-missing');

    expect(readCache(store).map((d) => d.id)).toEqual(['doc-b']);
    expect(missingFromServer(readCache(store), [])).toHaveLength(1);
  });

  it('lists cached documents the backend has lost', () => {
    const cached = [doc('doc-a'), doc('doc-b'), doc('doc-c')];
    expect(missingFromServer(cached, ['doc-b']).map((d) => d.id)).toEqual(['doc-a', 'doc-c']);
    expect(missingFromServer(cached, ['doc-a', 'doc-b', 'doc-c'])).toEqual([]);
  });

  it('builds the restore body from the cached copy', () => {
    const body = restorePayload(doc('doc-a'));
    expect(Object.keys(body).sort()).toEqual(['filename', 'knowledge_graph', 'sections', 'summary']);
    expect(body.sections[0]).toMatchObject({ id: 'doc-a-section-1', title: 'One', order: 0, concepts: [] });
  });

  it('treats a missing, broken or full store as an empty cache', () => {
    expect(readCache(null)).toEqual([]);
    expect(rememberDocument(null, doc('doc-a'))).toBe(false);

    const broken = memoryStore();
    broken.setItem(CACHE_KEY, '{not json');
    expect(readCache(broken)).toEqual([]);
    broken.setItem(CACHE_KEY, JSON.stringify([{ id: 'doc-a' }, doc('doc-b')]));
    expect(readCache(broken).map((d) => d.id)).toEqual(['doc-b']);

    const full: KeyValueStore = {
      getItem: () => null,
      setItem: () => { throw new Error('QuotaExceededError'); },
    };
    expect(rememberDocument(full, doc('doc-a'))).toBe(false);
    expect(() => recordProgress(full, 'doc-a', [])).not.toThrow();
  });
});
