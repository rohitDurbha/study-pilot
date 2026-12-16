import { describe, expect, it } from 'vitest';
import type { Concept } from './api-types';
import { conceptsBehind, sectionsTeaching } from './concepts';

const concept = (id: string, name: string, prerequisites: string[] = []): Concept => ({
  id, name, prerequisites, description: '', importance: 3,
});
const light = concept('light-reactions', 'Light reactions');
const calvin = concept('calvin-cycle', 'Calvin cycle', ['Light Reactions', 'calvin-cycle', 'missing']);

describe('concepts', () => {
  it('finds the sections that teach a concept in reading order, however it is written', () => {
    const sections = [
      { id: 'c', title: 'Review', order: 3, concepts: ['Calvin Cycle'] },
      { id: 'a', title: 'Intro', order: 1, concepts: [] },
      { id: 'b', title: 'Sugar', order: 2, concepts: ['calvin_cycle'] },
      { id: 'd', title: 'None', order: 4 },
    ];
    expect(sectionsTeaching(calvin, sections).map((s) => s.id)).toEqual(['b', 'c']);
    expect(sectionsTeaching(light, sections)).toEqual([]);
  });

  it('lists what a concept builds on without itself or unknown names', () => {
    expect(conceptsBehind(calvin, [light, calvin])).toEqual([light]);
    expect(conceptsBehind({ ...light, prerequisites: undefined as unknown as string[] }, [light, calvin])).toEqual([]);
  });
});
