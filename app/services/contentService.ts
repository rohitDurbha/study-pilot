'use client';

import { BACKEND_API_URL } from '@/app/lib/constants';
import { backendError } from '@/app/services/backend-error';
import type { FlipCardSet, MindmapData, MiniGameData, QuizData } from '@/app/lib/api-types';

/** Reply of the generation routes, which tag the data with the tab it belongs to. */
export interface Generated<T extends string, D> {
  type: T;
  data: D;
}

export async function generateFlashcards(
  text: string,
  documentId?: string | null,
  sectionId?: string | null,
): Promise<Generated<'flipcard', FlipCardSet>> {
  const res = await fetch(`${BACKEND_API_URL}/generate-flashcards`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, document_id: documentId, section_id: sectionId }),
  });
  if (!res.ok) throw await backendError(res, 'make flashcards');
  return res.json();
}

export async function generateQuiz(
  text: string,
  documentId?: string | null,
  sectionId?: string | null,
): Promise<Generated<'quiz', QuizData>> {
  const res = await fetch(`${BACKEND_API_URL}/generate-quiz`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, document_id: documentId, section_id: sectionId }),
  });
  if (!res.ok) throw await backendError(res, 'make a quiz');
  return res.json();
}

export async function generateMindmap(
  text: string,
  documentId?: string | null,
  sectionId?: string | null,
): Promise<Generated<'mindmap', MindmapData>> {
  const res = await fetch(`${BACKEND_API_URL}/generate-mindmap`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, document_id: documentId, section_id: sectionId }),
  });
  if (!res.ok) throw await backendError(res, 'make a mind map');
  return res.json();
}

export async function generateMiniGame(
  text: string,
  documentId?: string | null,
  sectionId?: string | null,
): Promise<Generated<'mini-game', MiniGameData>> {
  const res = await fetch(`${BACKEND_API_URL}/generate-mini-game`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, document_id: documentId, section_id: sectionId }),
  });
  if (!res.ok) throw await backendError(res, 'make a mini game');
  return res.json();
}
