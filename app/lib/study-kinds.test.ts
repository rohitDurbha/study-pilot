import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AUDIENCES, DEFAULT_AUDIENCE, KIND_LABELS, kindLabel, readAudience, writeAudience } from './study-kinds';

const backend = readFileSync(join(__dirname, '../../backend/study_kinds.py'), 'utf8');

describe('study kinds', () => {
  it('labels every kind the backend stores except general', () => {
    const block = backend.slice(0, backend.indexOf('KINDS = {'));
    const kinds = [...block.matchAll(/^[A-Z]+ = "([a-z]+)"$/gm)].map((m) => m[1]);
    expect(kinds).toContain('math');
    expect(Object.keys(KIND_LABELS).sort()).toEqual(kinds.filter((k) => k !== 'general').sort());
  });

  it('gives no tag to general, missing or unknown kinds', () => {
    for (const kind of ['general', undefined, null, 'toString', 'other']) expect(kindLabel(kind)).toBeNull();
    expect(kindLabel('math')).toBe('Math');
  });
});

describe('audience', () => {
  it('offers the readers the backend knows, with the same default', () => {
    const block = backend.slice(backend.indexOf('AUDIENCES = {'), backend.indexOf('def _name'));
    expect([...block.matchAll(/^ {4}"([a-z_]+)":/gm)].map((m) => m[1])).toEqual(AUDIENCES.map((a) => a.value));
    expect(backend).toContain(`DEFAULT_AUDIENCE = "${DEFAULT_AUDIENCE}"`);
  });

  it('remembers the choice and survives bad or blocked storage', () => {
    const data = new Map<string, string>();
    const store = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
    expect(readAudience(store)).toBe('college');
    writeAudience(store, 'younger');
    expect(readAudience(store)).toBe('younger');
    data.set('sp-audience', 'pirates');
    expect(readAudience(store)).toBe('college');

    const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
    writeAudience(blocked, 'adult');
    expect(readAudience(blocked)).toBe('college');
    expect(readAudience(null)).toBe('college');
  });
});
