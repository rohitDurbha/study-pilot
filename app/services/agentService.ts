'use client';

import { BACKEND_API_URL } from '@/app/lib/constants';
import { backendError } from '@/app/services/backend-error';
import type { KnowledgeGraph, QuizPerformance } from '@/app/lib/api-types';
import type { Audience } from '@/app/lib/study-kinds';

export interface AgentContext {
  documentTitle: string;
  summaryText: string;
  focusScore: number;
  contentType: string;
  distractionCount: number;
  sessionDurationMin: number;
  knowledgeGraph?: KnowledgeGraph | null;
  quizPerformance?: QuizPerformance;
  sectionKind?: string;
  sectionLevel?: string;
  audience?: Audience;
}

// Agent decision endpoints (deterministic, no LLM)
export async function agentWelcome(documentId: string) {
  const res = await fetch(`${BACKEND_API_URL}/api/agent/decide/welcome`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ document_id: documentId }),
  });
  if (!res.ok) throw new Error('Agent welcome failed');
  return res.json();
}

/** What the dashboard knows when focus drops, for the backend to choose what to offer. */
export interface FocusDropSignals {
  options?: { type: string; gain: number; tries: number }[];
  sectionKind?: string;
  trend?: string;
  trendPerMinute?: number;
  studyMin?: number;
}

export async function agentFocusDrop(documentId: string, sectionId: string, contentType: string, signals: FocusDropSignals = {}) {
  const res = await fetch(`${BACKEND_API_URL}/api/agent/decide/focus-drop`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(focusDropBody(documentId, sectionId, contentType, signals)),
  });
  if (!res.ok) throw new Error('Agent focus drop failed');
  return res.json();
}

export function focusDropBody(documentId: string, sectionId: string, contentType: string, signals: FocusDropSignals) {
  return {
    document_id: documentId,
    section_id: sectionId,
    content_type: contentType,
    options: signals.options,
    section_kind: signals.sectionKind,
    trend: signals.trend,
    trend_per_min: signals.trendPerMinute,
    study_min: signals.studyMin,
  };
}

export async function agentSectionComplete(documentId: string, sectionId: string) {
  const res = await fetch(`${BACKEND_API_URL}/api/agent/decide/section-complete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ document_id: documentId, section_id: sectionId }),
  });
  if (!res.ok) throw new Error('Agent section complete failed');
  return res.json();
}

export async function agentDistractionReturn(documentId: string, sectionId: string, sectionTitle: string) {
  const res = await fetch(`${BACKEND_API_URL}/api/agent/decide/distraction-return`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ document_id: documentId, section_id: sectionId, section_title: sectionTitle }),
  });
  if (!res.ok) throw new Error('Agent distraction return failed');
  return res.json();
}

export interface ChatSource {
  text: string;
  section_id: string;
  section_title: string;
  score: number;
}

export interface ChatResponse {
  response: string;
  sources?: ChatSource[];
  pipeline?: string;
}

export async function chatWithAgent(
  message: string,
  sessionId: string | null,
  context: AgentContext,
  pipeline: 'rag' | 'full_context' = 'full_context'
): Promise<ChatResponse> {
  const res = await fetch(`${BACKEND_API_URL}/api/agent/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, sessionId, context, pipeline }),
  });
  if (!res.ok) throw await backendError(res, 'answer that');
  return res.json();
}

export async function getChatHistory(sessionId: string) {
  const res = await fetch(`${BACKEND_API_URL}/api/agent/history/${sessionId}`);
  if (!res.ok) throw new Error('Failed to load chat history');
  return res.json();
}

export interface RecapRequest {
  documentTitle: string;
  sectionTitle: string;
  summaryText: string;
  contentType: string;
  absenceDurationSec: number;
  audience: Audience;
}

/** A short model-written recap of where the student was. Spends one model call. */
export async function agentRecap(request: RecapRequest): Promise<string> {
  const res = await fetch(`${BACKEND_API_URL}/api/agent/recap`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      documentTitle: request.documentTitle,
      // The backend keeps only the first 2,000 characters, so send no more.
      summaryText: request.summaryText.slice(0, 2000),
      contentType: request.contentType,
      lastSection: request.sectionTitle,
      absenceDurationSec: Math.round(request.absenceDurationSec),
      audience: request.audience,
    }),
  });
  if (!res.ok) throw await backendError(res, 'write a recap');
  const body = (await res.json()) as { recap?: unknown };
  if (typeof body.recap !== 'string' || !body.recap.trim()) throw new Error('The recap came back empty');
  return body.recap.trim();
}
