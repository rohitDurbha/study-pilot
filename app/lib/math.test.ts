import { describe, expect, it } from 'vitest';
import { mathForSpeech, normalizeMath } from './math';

describe('normalizeMath', () => {
  it('turns \\( \\) into inline dollar math', () => {
    expect(normalizeMath('Matching coefficient: \\(s_{ij}=\\frac{a+d}{a+b+c+d}\\)')).toBe(
      'Matching coefficient: $s_{ij}=\\frac{a+d}{a+b+c+d}$',
    );
  });

  it('turns \\[ \\] and equation environments into display math', () => {
    expect(normalizeMath('Before \\[ x^2 \\] after')).toContain('$$\nx^2\n$$');
    expect(normalizeMath('\\begin{equation}E=mc^2\\end{equation}')).toContain('$$\nE=mc^2\n$$');
    expect(normalizeMath('\\begin{align}a&=b\\\\c&=d\\end{align}')).toContain('\\begin{aligned}a&=b\\\\c&=d\\end{aligned}');
  });

  it('leaves dollar math alone and keeps prices as plain text', () => {
    expect(normalizeMath('Area is $\\pi r^2$ here')).toBe('Area is $\\pi r^2$ here');
    expect(normalizeMath('It costs $5 a month')).toBe('It costs \\$5 a month');
  });
});

describe('mathForSpeech', () => {
  it('reads a fraction in words', () => {
    expect(mathForSpeech('\\(s=\\frac{a}{a+b}\\)')).toBe('s equals a over a plus b');
  });
});
