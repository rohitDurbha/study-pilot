/**
 * Kinds of material and the reader the student picks. The names mirror
 * backend/study_kinds.py, which checks every value it receives, and a test
 * keeps the two lists in step.
 */
import type { KeyValueStore } from './document-cache';

/** Labels for the tag in the study path. General material gets no tag. */
export const KIND_LABELS: Record<string, string> = {
  math: 'Math',
  science: 'Science',
  programming: 'Programming',
  history: 'Humanities',
  language: 'Language',
  business: 'Business',
  procedure: 'Step by step',
};

export function kindLabel(kind: string | null | undefined): string | null {
  return kind && Object.hasOwn(KIND_LABELS, kind) ? KIND_LABELS[kind] : null;
}

export const AUDIENCES = [
  { value: 'younger', label: 'Younger student' },
  { value: 'high_school', label: 'High school' },
  { value: 'college', label: 'College' },
  { value: 'adult', label: 'Adult learner' },
] as const;

export type Audience = (typeof AUDIENCES)[number]['value'];

export const DEFAULT_AUDIENCE: Audience = 'college';
export const AUDIENCE_KEY = 'sp-audience';

export function toAudience(value: unknown): Audience {
  return AUDIENCES.find((a) => a.value === value)?.value ?? DEFAULT_AUDIENCE;
}

/** The reader chosen in this browser, or the default when storage is unavailable. */
export function readAudience(store: KeyValueStore | null): Audience {
  try {
    return toAudience(store?.getItem(AUDIENCE_KEY));
  } catch {
    return DEFAULT_AUDIENCE;
  }
}

export function writeAudience(store: KeyValueStore | null, audience: Audience): void {
  try {
    store?.setItem(AUDIENCE_KEY, audience);
  } catch {
    /* The choice still holds for this visit. */
  }
}
