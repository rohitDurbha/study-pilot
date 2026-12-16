/** Links between the concepts of a document and the sections that teach them. */
import type { Concept } from './api-types';

interface TeachingSection {
  id: string;
  title: string;
  order: number;
  concepts?: string[];
}

/** Models write the same concept as "Calvin cycle", "calvin-cycle" or "calvin_cycle". */
function key(value: string): string {
  return value.toLowerCase().replace(/[\s_-]+/g, '-');
}

function names(concept: Concept): Set<string> {
  return new Set([key(concept.id), key(concept.name)]);
}

/** Every section that covers a concept, in reading order. */
export function sectionsTeaching<T extends TeachingSection>(concept: Concept, sections: T[]): T[] {
  const wanted = names(concept);
  return sections.filter((s) => s.concepts?.some((c) => wanted.has(key(c)))).sort((a, b) => a.order - b.order);
}

/** The concepts this one builds on, without itself, repeats or names the document lacks. */
export function conceptsBehind(concept: Concept, concepts: Concept[]): Concept[] {
  const wanted = new Set((concept.prerequisites ?? []).map(key));
  return concepts.filter((c) => c.id !== concept.id && [...names(c)].some((name) => wanted.has(name)));
}
