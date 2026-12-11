'use client';

import { BACKEND_API_URL } from '@/app/lib/constants';
import type { DocumentListItem, KnowledgeGraph, StudySection } from '@/app/lib/api-types';
import type { ContentSwitch, FocusReading, SessionSummary, SessionTransport } from '@/app/lib/session-recorder';
import {
  browserStore,
  forgetDocument,
  restorePayload,
  type CachedDocument,
  type KeyValueStore,
} from '@/app/lib/document-cache';

export async function getSections(documentId: string): Promise<{ sections: StudySection[] }> {
  const res = await fetch(`${BACKEND_API_URL}/api/sections/${documentId}`);
  if (!res.ok) throw new Error('Failed to get sections');
  return res.json();
}

export async function updateSectionProgress(documentId: string, sectionId: string, status: string, quizScore?: number) {
  const res = await fetch(`${BACKEND_API_URL}/api/sections/${documentId}/${sectionId}/progress`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status, quiz_score: quizScore }),
  });
  if (!res.ok) throw new Error('Failed to update progress');
  return res.json();
}

export async function listDocuments(): Promise<{ documents: DocumentListItem[] }> {
  const res = await fetch(`${BACKEND_API_URL}/api/documents`);
  if (!res.ok) throw new Error('Failed to list documents');
  return res.json();
}

export interface RestoreResult {
  id: string;
  restored: boolean;
  /** True when the material was deleted, so the browser's copy is dropped. */
  deleted?: boolean;
}

/**
 * Store a document again from the browser's copy when the backend has lost it.
 * A material deleted elsewhere answers 410, and its copy is dropped here so
 * this browser stops offering it.
 */
export async function restoreDocument(
  doc: CachedDocument,
  store: KeyValueStore | null = browserStore(),
): Promise<RestoreResult> {
  const res = await fetch(`${BACKEND_API_URL}/api/documents/${doc.id}/restore`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(restorePayload(doc)),
  });
  if (res.status === 410) {
    forgetDocument(store, doc.id);
    return { id: doc.id, restored: false, deleted: true };
  }
  if (!res.ok) throw new Error('Failed to restore document');
  return res.json();
}

/** Delete a document and everything stored for it. A document that is already gone counts as deleted. */
export async function deleteDocument(docId: string): Promise<void> {
  const res = await fetch(`${BACKEND_API_URL}/api/documents/${docId}`, { method: 'DELETE' });
  if (!res.ok && res.status !== 404) throw new Error('Failed to delete document');
}

export async function getLatestDocument() {
  const res = await fetch(`${BACKEND_API_URL}/api/documents/latest`);
  if (!res.ok) throw new Error('Failed to get latest document');
  return res.json();
}

export async function getLatestSession() {
  const res = await fetch(`${BACKEND_API_URL}/api/sessions/latest`);
  if (!res.ok) throw new Error('Failed to get latest session');
  return res.json();
}

export async function createDocument(id: string, filename: string, summary: string) {
  const res = await fetch(`${BACKEND_API_URL}/api/documents`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, filename, summary }),
  });
  if (!res.ok) throw new Error('Failed to create document');
  return res.json();
}

export async function getKnowledgeGraph(
  docId: string,
): Promise<{ document_id: string; concepts: string[]; knowledge_graph: KnowledgeGraph | null }> {
  const res = await fetch(`${BACKEND_API_URL}/api/documents/${docId}/graph`);
  if (!res.ok) throw new Error('Failed to get knowledge graph');
  return res.json();
}

export async function createSession(documentId: string) {
  const res = await fetch(`${BACKEND_API_URL}/api/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ document_id: documentId }),
  });
  if (!res.ok) throw new Error('Failed to create session');
  return res.json();
}

async function postSession(sessionId: string, path: string, body: unknown, keepalive: boolean) {
  // keepalive lets the last readings and the end of a session go out while
  // the page is closing.
  const res = await fetch(`${BACKEND_API_URL}/api/sessions/${sessionId}/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    keepalive,
  });
  if (!res.ok) throw new Error(`Recording the study session (${path}) answered ${res.status}`);
  return res.json();
}

export function recordFocusEvents(
  sessionId: string,
  events: FocusReading[],
  switches: ContentSwitch[] = [],
  keepalive = false,
) {
  return postSession(sessionId, 'focus', { events, switches }, keepalive);
}

export function recordDistraction(sessionId: string, durationSec: number, keepalive = false) {
  return postSession(sessionId, 'distraction', { duration_sec: durationSec }, keepalive);
}

export function endSession(sessionId: string, keepalive = false): Promise<SessionSummary> {
  return postSession(sessionId, 'end', {}, keepalive);
}

/** What the session recorder sends through. */
export const sessionTransport: SessionTransport = {
  sendReadings: recordFocusEvents,
  sendDistraction: recordDistraction,
  end: endSession,
};

export async function getSessionAnalytics(sessionId: string) {
  const res = await fetch(`${BACKEND_API_URL}/api/sessions/${sessionId}/analytics`);
  if (!res.ok) throw new Error('Failed to get analytics');
  return res.json();
}
