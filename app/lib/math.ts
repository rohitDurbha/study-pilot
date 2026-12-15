/**
 * Notes and model output write formulas in several LaTeX styles. The markdown
 * math plugin only understands dollar signs, so the other styles are turned
 * into dollar signs before rendering.
 */

// A fenced block (closed or not) or inline code.
const CODE = /(```[\s\S]*?(?:```|$)|`[^`\n]+`)/;

/** Apply a change to everything except code, where a dollar or a bracket is just code. */
function outsideCode(text: string, change: (part: string) => string): string {
  return text.split(CODE).map((part, i) => (i % 2 === 1 ? part : change(part))).join('');
}

/** True when short text holds math, code or bold, and plain text would show the marks. */
export function needsMarkdown(text: string): boolean {
  return /[$\\`]|\*\*/.test(text);
}

/** Keep "1. First step" as it is written, because inline text cannot hold a list. */
export function keepLineNumbers(text: string): string {
  return outsideCode(text, (part) => part.replace(/^(\s*\d+)([.)])(?=\s)/gm, '$1\\$2').replace(/^(\s*)([-*+])(?=\s)/gm, '$1\\$2'));
}

/** Rewrite \( \), \[ \] and display environments as $ and $$ math, leaving code alone. */
export function normalizeMath(text: string): string {
  return text ? outsideCode(text, normalizeProse) : '';
}

function normalizeProse(text: string): string {
  let out = text
    // Display math first, so its delimiters are not read as inline ones.
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, body: string) => `\n\n$$\n${body.trim()}\n$$\n\n`)
    .replace(/\\begin\{(equation|align|gather)\*?\}([\s\S]+?)\\end\{\1\*?\}/g, (_, env: string, body: string) =>
      env === 'equation' ? `\n\n$$\n${body.trim()}\n$$\n\n` : `\n\n$$\n\\begin{aligned}${body.trim()}\\end{aligned}\n$$\n\n`,
    )
    .replace(/\\\(([\s\S]+?)\\\)/g, (_, body: string) => `$${body.trim()}$`);

  // A dollar amount such as "$5" with no closing dollar on its line is money,
  // not math, so it is escaped to stay plain text.
  out = out
    .split('\n')
    .map((line) => {
      const count = (line.match(/(?<!\\)\$/g) || []).length;
      return count % 2 === 1 ? line.replace(/(?<!\\)\$(?=\d)/g, '\\$') : line;
    })
    .join('\n');

  return out;
}

/** Turn LaTeX into words for the read aloud voice. */
export function mathForSpeech(text: string): string {
  return normalizeMath(text)
    .replace(/\$\$?([^$]+)\$\$?/g, (_, body: string) =>
      body
        .replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, '$1 over $2')
        .replace(/\\sqrt\{([^{}]*)\}/g, 'square root of $1')
        .replace(/\^\{?2\}?/g, ' squared')
        .replace(/\^\{?([^{}\s]+)\}?/g, ' to the power $1')
        .replace(/_\{?([^{}\s]+)\}?/g, ' $1')
        .replace(/\\(cdot|times)/g, ' times ')
        .replace(/\\(le|leq)/g, ' at most ')
        .replace(/\\(ge|geq)/g, ' at least ')
        .replace(/\\neq/g, ' not equal to ')
        .replace(/\\sum/g, ' the sum of ')
        .replace(/\\([a-zA-Z]+)/g, ' $1 ')
        .replace(/[{}]/g, ' ')
        .replace(/=/g, ' equals ')
        .replace(/\+/g, ' plus ')
        .replace(/\s+/g, ' ')
        .trim(),
    );
}
