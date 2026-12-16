'use client';

import React from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import { keepLineNumbers, needsMarkdown, normalizeMath } from '@/app/lib/math';

// Tables need the GitHub flavour. One tilde stays a tilde, as in "~5 cm".
export const remarkPlugins: React.ComponentProps<typeof ReactMarkdown>['remarkPlugins'] = [
  remarkMath,
  [remarkGfm, { singleTilde: false }],
];
const inlineRemarkPlugins = [remarkMath];
// A bad formula shows in red in place of breaking the whole page.
export const rehypePlugins: React.ComponentProps<typeof ReactMarkdown>['rehypePlugins'] = [
  [rehypeKatex, { throwOnError: false, strict: 'ignore', errorColor: 'var(--coral)' }],
];

const inline: Components = {
  p: ({ children }) => <>{children}</>,
  // Spans, because a pre or a div is not allowed inside a button or a heading.
  pre: ({ children }) => (
    <span className="my-3 block max-w-full overflow-x-auto whitespace-pre rounded-xl bg-raised px-4 py-3 text-left font-mono text-sm leading-relaxed text-ink">
      {children}
    </span>
  ),
  code: ({ children }) => <code className="font-mono text-[0.9em]">{children}</code>,
};

/**
 * Short text that may hold formulas or code, such as a quiz option or a
 * flashcard. Line breaks are kept, so worked steps stay on their own lines.
 * It renders inline, so it can sit inside buttons and labels.
 */
export default function MathText({ children }: { children: string | null | undefined }) {
  const text = children ?? '';
  // Plain text skips the markdown pass, which keeps most labels cheap.
  if (!needsMarkdown(text)) return <span className="whitespace-pre-line">{text}</span>;
  return (
    <span className="whitespace-pre-line">
      <ReactMarkdown remarkPlugins={inlineRemarkPlugins} rehypePlugins={rehypePlugins} components={inline}>
        {keepLineNumbers(normalizeMath(text))}
      </ReactMarkdown>
    </span>
  );
}
