import { describe, expect, it } from 'vitest';
import { shuffled } from './shuffle';

describe('shuffled', () => {
  it('keeps every item and never returns the original order', () => {
    const steps = ['mix', 'rise', 'shape', 'bake'];
    for (const random of [() => 0, () => 0.5, () => 0.999999, Math.random]) {
      const out = shuffled(steps, random);
      expect([...out].sort()).toEqual([...steps].sort());
      expect(out).not.toEqual(steps);
    }
    expect(steps).toEqual(['mix', 'rise', 'shape', 'bake']);
  });

  it('copes with short lists', () => {
    expect(shuffled([])).toEqual([]);
    expect(shuffled(['only'])).toEqual(['only']);
    expect(shuffled(['a', 'b'], () => 0.999999)).toEqual(['b', 'a']);
  });
});
