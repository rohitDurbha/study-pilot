'use client';

import React from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import { normalizeMath } from '@/app/lib/math';

export const remarkPlugins = [remarkMath];
// A bad formula shows in red in place of breaking the whole page.
export const rehypePlugins: React.ComponentProps<typeof ReactMarkdown>['rehypePlugins'] = [
  [rehypeKatex, { throwOnError: false, strict: 'ignore', errorColor: 'var(--coral)' }],
];

const inline: Components = {
  p: ({ children }) => <>{children}</>,
};

/**
 * Short text that may hold formulas, such as a quiz option or a flashcard.
 * It renders inline, so it can sit inside buttons and labels.
 */
export default function MathText({ children }: { children: string | null | undefined }) {
  const text = children ?? '';
  // Plain text skips the markdown pass, which keeps most labels cheap.
  if (!/[$\\]/.test(text)) return <>{text}</>;
  return (
    <ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} components={inline}>
      {normalizeMath(text)}
    </ReactMarkdown>
  );
}
