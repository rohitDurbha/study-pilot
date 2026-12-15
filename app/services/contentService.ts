'use client';

import { BACKEND_API_URL } from '@/app/lib/constants';
import { backendError } from '@/app/services/backend-error';
import type { FlipCardSet, MindmapData, MiniGameData, QuizData } from '@/app/lib/api-types';
import type { Audience } from '@/app/lib/study-kinds';

/** Reply of the generation routes, which tag the data with the tab it belongs to. */
export interface Generated<T extends string, D> {
  type: T;
  data: D;
}

/** The section to study. The backend uses its own stored text and kind when it has them. */
export interface StudyRequest {
  text: string;
  documentId?: string | null;
  sectionId?: string | null;
  kind?: string;
  level?: string;
  audience: Audience;
}

async function generate<T extends string, D>(path: string, request: StudyRequest, doing: string): Promise<Generated<T, D>> {
  const { text, documentId, sectionId, kind, level, audience } = request;
  const res = await fetch(`${BACKEND_API_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, document_id: documentId, section_id: sectionId, kind, level, audience }),
  });
  if (!res.ok) throw await backendError(res, doing);
  return res.json();
}

export const generateFlashcards = (request: StudyRequest) =>
  generate<'flipcard', FlipCardSet>('/generate-flashcards', request, 'make flashcards');

export const generateQuiz = (request: StudyRequest) =>
  generate<'quiz', QuizData>('/generate-quiz', request, 'make a quiz');

export const generateMindmap = (request: StudyRequest) =>
  generate<'mindmap', MindmapData>('/generate-mindmap', request, 'make a mind map');

export const generateMiniGame = (request: StudyRequest) =>
  generate<'mini-game', MiniGameData>('/generate-mini-game', request, 'make a mini game');
