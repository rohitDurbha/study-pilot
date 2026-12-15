import { describe, expect, it } from 'vitest';
import { keepLineNumbers, mathForSpeech, needsMarkdown, normalizeMath } from './math';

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

describe('code in study text', () => {
  it('is left alone while the text around it is still normalized', () => {
    const code = '```bash\necho $5 \\(x\\)\n```';
    expect(normalizeMath(`Costs $5.\n\n${code}\n\nand \\(y\\)`)).toBe(`Costs \\$5.\n\n${code}\n\nand $y$`);
    expect(normalizeMath('Run `echo $1` now')).toBe('Run `echo $1` now');
  });

  it('keeps numbered steps as written, but not inside code', () => {
    expect(keepLineNumbers('1. Factor\n2. Solve\n- check')).toBe('1\\. Factor\n2\\. Solve\n\\- check');
    expect(keepLineNumbers('```\n1. x\n```')).toBe('```\n1. x\n```');
  });

  it('asks for markdown only when there is something to draw', () => {
    expect(['$x$', '`a`', 'a **b** c'].every(needsMarkdown)).toBe(true);
    expect(['Compro una ____ roja.', '2 * 3 = 6', 'plain'].some(needsMarkdown)).toBe(false);
  });
});

describe('mathForSpeech', () => {
  it('reads a fraction in words', () => {
    expect(mathForSpeech('\\(s=\\frac{a}{a+b}\\)')).toBe('s equals a over a plus b');
  });
});
