// A copy of each uploaded document kept in the browser.
//
// Until durable storage is set up, every serverless instance of the backend
// keeps its own SQLite file, so a document uploaded on one instance is gone
// on the next one or after the instance sleeps. The dashboard keeps the
// upload reply here and sends it to POST /api/documents/<id>/restore when the
// backend no longer knows the document, so a student's work survives that.
// Browser storage can be missing or full, so every access is guarded and the
// dashboard works the same without it.

import type { KeyIdeas, KnowledgeGraph, SectionVisual, StudySection } from '@/app/lib/api-types';

export const CACHE_KEY = 'studypilot.documents.v1';
/** Documents kept, newest first. */
export const MAX_DOCUMENTS = 5;
/** Characters the whole cache may use, well under the usual 5 MB origin quota. */
export const MAX_CACHE_CHARS = 1_500_000;

export interface CachedSection {
  id: string;
  title: string;
  content: string;
  order: number;
  concepts: string[];
  prerequisites: string[];
  estimated_read_min?: number;
  status: string;
  quiz_score: number | null;
  kind?: string;
  level?: string;
  key_ideas?: KeyIdeas | null;
  visuals?: SectionVisual[];
}

export interface CachedDocument {
  id: string;
  filename: string;
  summary: string;
  knowledge_graph: KnowledgeGraph | null;
  sections: CachedSection[];
  savedAt: number;
}

/** The part of Web Storage this module uses, so tests can pass a fake. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** window.localStorage when the browser lets the page use it, otherwise null. */
export function browserStore(): KeyValueStore | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

function isCachedDocument(value: unknown): value is CachedDocument {
  if (!value || typeof value !== 'object') return false;
  const doc = value as Partial<CachedDocument>;
  return typeof doc.id === 'string'
    && typeof doc.filename === 'string'
    && Array.isArray(doc.sections)
    && doc.sections.every((s) => s && typeof s.id === 'string' && typeof s.title === 'string' && typeof s.content === 'string');
}

/** Every cached document, newest first. Anything unreadable counts as empty. */
export function readCache(store: KeyValueStore | null): CachedDocument[] {
  if (!store) return [];
  try {
    const parsed: unknown = JSON.parse(store.getItem(CACHE_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.filter(isCachedDocument) : [];
  } catch {
    return [];
  }
}

function writeCache(store: KeyValueStore | null, docs: CachedDocument[]): boolean {
  if (!store) return false;
  let kept = docs.slice(0, MAX_DOCUMENTS);
  let text = JSON.stringify(kept);
  // Drop the oldest documents until the cache fits.
  while (kept.length > 0 && text.length > MAX_CACHE_CHARS) {
    kept = kept.slice(0, -1);
    text = JSON.stringify(kept);
  }
  try {
    store.setItem(CACHE_KEY, text);
    return kept.length === docs.slice(0, MAX_DOCUMENTS).length;
  } catch {
    return false;
  }
}

/** The cached copy of one document, if there is one. */
export function cachedDocument(store: KeyValueStore | null, id: string | null): CachedDocument | null {
  if (!id) return null;
  return readCache(store).find((doc) => doc.id === id) ?? null;
}

/** Turn an upload reply into the cached shape. */
export function toCachedDocument(
  id: string,
  filename: string,
  summary: string,
  knowledgeGraph: KnowledgeGraph | null | undefined,
  sections: StudySection[],
  now: number = Date.now(),
): CachedDocument {
  return {
    id,
    filename,
    summary,
    knowledge_graph: knowledgeGraph ?? null,
    savedAt: now,
    sections: sections.map((s, position) => ({
      id: s.id,
      title: s.title,
      content: s.content,
      order: typeof s.order === 'number' ? s.order : position,
      concepts: s.concepts ?? [],
      prerequisites: s.prerequisites ?? [],
      estimated_read_min: s.estimated_read_min,
      status: typeof s.status === 'string' ? s.status : 'not_started',
      quiz_score: s.quiz_score ?? null,
      kind: s.kind,
      level: s.level,
      key_ideas: s.key_ideas ?? null,
      visuals: s.visuals ?? [],
    })),
  };
}

/**
 * Keep a document first in the cache. Returns false when it could not be
 * kept, for example because it alone is larger than the cache allows.
 */
export function rememberDocument(store: KeyValueStore | null, doc: CachedDocument): boolean {
  const others = readCache(store).filter((d) => d.id !== doc.id);
  if (JSON.stringify([doc]).length > MAX_CACHE_CHARS) {
    writeCache(store, others);
    return false;
  }
  return writeCache(store, [doc, ...others]) || cachedDocument(store, doc.id) !== null;
}

/** Drop a deleted document, so the dashboard never restores it on a later visit. */
export function forgetDocument(store: KeyValueStore | null, docId: string): void {
  const docs = readCache(store);
  const kept = docs.filter((d) => d.id !== docId);
  if (kept.length !== docs.length) writeCache(store, kept);
}

/** Copy the sidebar's section progress into the cached document. */
export function recordProgress(
  store: KeyValueStore | null,
  docId: string | null,
  sections: { id: string; status: string; quiz_score?: number | null }[],
): void {
  if (!docId || sections.length === 0) return;
  const docs = readCache(store);
  const doc = docs.find((d) => d.id === docId);
  if (!doc) return;
  const byId = new Map(sections.map((s) => [s.id, s]));
  let changed = false;
  const updated = doc.sections.map((s) => {
    const next = byId.get(s.id);
    if (!next) return s;
    const quiz = next.quiz_score ?? null;
    if (next.status === s.status && quiz === s.quiz_score) return s;
    changed = true;
    return { ...s, status: next.status, quiz_score: quiz };
  });
  if (!changed) return;
  writeCache(store, docs.map((d) => (d.id === docId ? { ...d, sections: updated } : d)));
}

/** Cached documents the backend does not list, newest first. */
export function missingFromServer(cached: CachedDocument[], serverIds: Iterable<string>): CachedDocument[] {
  const known = new Set(serverIds);
  return cached.filter((doc) => !known.has(doc.id));
}

/** The body POST /api/documents/<id>/restore expects. */
export function restorePayload(doc: CachedDocument) {
  return {
    filename: doc.filename,
    summary: doc.summary,
    knowledge_graph: doc.knowledge_graph,
    sections: doc.sections,
  };
}
