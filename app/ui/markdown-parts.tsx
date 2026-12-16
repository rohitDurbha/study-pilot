'use client';

import React from 'react';
import type { Components } from 'react-markdown';
import Diagram from './visuals/diagram';

/** The code of a ```mermaid block inside a rendered pre element, or null for other code. */
function mermaidCode(children: React.ReactNode): string | null {
  const child = React.Children.toArray(children)[0];
  if (!React.isValidElement<{ className?: string; children?: React.ReactNode }>(child)) return null;
  return /\blanguage-mermaid\b/.test(child.props.className ?? '') ? String(child.props.children ?? '').trim() : null;
}

/** Wide tables scroll on their own, and Mermaid blocks are drawn. */
export const markdownParts: Components = {
  table: ({ children }) => <div className="overflow-x-auto"><table>{children}</table></div>,
  pre: ({ children }) => {
    const code = mermaidCode(children);
    const plain = <pre>{children}</pre>;
    return code ? <Diagram code={code} label="Diagram" fallback={plain} /> : plain;
  },
};
