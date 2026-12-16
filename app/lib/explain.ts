/**
 * "Explain this" in the reading view. A selected passage becomes one message
 * to the study assistant, short enough for the cap the backend enforces.
 */
import { CHAT_MESSAGE_MAX_CHARS } from './constants';

export const EXPLAIN_MODES = [
  { id: 'simpler', label: 'Simpler', ask: 'Explain this passage from my notes in simpler words.' },
  { id: 'analogy', label: 'Analogy', ask: 'Explain this passage from my notes with an everyday analogy, and say where the analogy stops fitting.' },
  { id: 'example', label: 'Worked example', ask: 'Show me one short worked example of this passage from my notes, step by step.' },
  {
    id: 'diagram',
    label: 'Diagram',
    ask: 'Draw this passage from my notes as one small Mermaid flowchart in a ```mermaid block, with at most 8 boxes and every label in double quotes, then say in one sentence what it shows.',
  },
] as const;

export type ExplainMode = (typeof EXPLAIN_MODES)[number]['id'];

/** A passage longer than this is shortened, which leaves room for the request around it. */
export const MAX_PASSAGE_CHARS = 1200;
/** Shorter selections are usually a stray click. */
export const MIN_PASSAGE_CHARS = 3;

/** Tidy the selected text, or null when there is too little to explain. */
export function toPassage(selected: string): string | null {
  const text = selected.replace(/[ \t ]+/g, ' ').replace(/ *\n\s*/g, '\n').trim();
  if (text.length < MIN_PASSAGE_CHARS) return null;
  if (text.length <= MAX_PASSAGE_CHARS) return text;
  const cut = text.slice(0, MAX_PASSAGE_CHARS);
  const space = cut.lastIndexOf(' ');
  return `${space > MAX_PASSAGE_CHARS / 2 ? cut.slice(0, space) : cut}...`;
}

/** The message for the assistant, always within the chat's character cap. */
export function explainMessage(mode: ExplainMode, passage: string): string {
  const { ask } = EXPLAIN_MODES.find((m) => m.id === mode)!;
  return `${ask}\n\n"${passage}"`.slice(0, CHAT_MESSAGE_MAX_CHARS);
}
