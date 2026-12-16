'use client';

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { EXPLAIN_MODES, toPassage, type ExplainMode } from '@/app/lib/explain';

interface Selected {
  passage: string;
  left: number;
  top: number;
}

/** The selected text, with each formula as its LaTeX instead of KaTeX's two copies. */
function selectedText(range: Range): string {
  const copy = document.createElement('div');
  copy.append(range.cloneContents());
  copy.querySelectorAll('.katex').forEach((formula) => {
    const tex = formula.querySelector('annotation')?.textContent;
    formula.replaceWith(tex ? `$${tex}$` : formula.textContent ?? '');
  });
  copy.querySelectorAll('p, li, h1, h2, h3, h4, tr, pre').forEach((block) => block.append('\n'));
  copy.querySelectorAll('td, th').forEach((cell) => cell.append(' '));
  return copy.textContent ?? '';
}

/** Buttons above a selected passage that send it to the assistant. */
export default function ExplainSelection({
  within,
  onExplain,
}: {
  within: React.RefObject<HTMLElement | null>;
  onExplain: (mode: ExplainMode, passage: string) => void;
}) {
  const [selected, setSelected] = useState<Selected | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const read = () => {
      const selection = window.getSelection();
      const range = selection && !selection.isCollapsed && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
      if (!range || !within.current?.contains(range.commonAncestorContainer)) return setSelected(null);
      const passage = toPassage(selectedText(range));
      const box = range.getBoundingClientRect();
      if (!passage || box.width === 0) return setSelected(null);
      // Above the passage, or below it when there is no room above.
      const top = box.top > 64 ? box.top - 52 : Math.min(box.bottom + 10, window.innerHeight - 60);
      const half = Math.min(190, window.innerWidth / 2 - 8);
      const middle = box.left + box.width / 2;
      setSelected({ passage, top, left: Math.max(half + 8, Math.min(middle, window.innerWidth - half - 8)) });
    };
    // Wait until the selection settles, so the buttons do not chase the pointer.
    const settle = () => {
      clearTimeout(timer);
      timer = setTimeout(read, 200);
    };
    document.addEventListener('selectionchange', settle);
    // The reading view scrolls inside its own box, so listen on the way down.
    window.addEventListener('scroll', settle, true);
    window.addEventListener('resize', settle);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('selectionchange', settle);
      window.removeEventListener('scroll', settle, true);
      window.removeEventListener('resize', settle);
    };
  }, [within]);

  if (!selected) return null;
  // In the body, because the animated reading view would offset a fixed child.
  return createPortal(
    <div
      role="toolbar"
      aria-label="Explain this passage"
      className="fixed z-[55] flex max-w-[calc(100vw-1rem)] -translate-x-1/2 gap-1 overflow-x-auto rounded-full bg-ink p-1 text-xs text-paper shadow-[var(--shadow-lift)]"
      style={{ left: selected.left, top: selected.top }}
    >
      {EXPLAIN_MODES.map((mode) => (
        <button
          key={mode.id}
          type="button"
          // Pressing a button would otherwise clear the selection first.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            onExplain(mode.id, selected.passage);
            window.getSelection()?.removeAllRanges();
            setSelected(null);
          }}
          className="whitespace-nowrap rounded-full px-2.5 py-2 sm:px-3 sm:text-sm hover:bg-paper/15"
        >
          {mode.label}
        </button>
      ))}
    </div>,
    document.body,
  );
}
