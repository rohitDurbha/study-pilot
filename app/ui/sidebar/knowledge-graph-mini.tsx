'use client';

import React from 'react';
import { motion } from 'framer-motion';
import { SectionInfo } from './section-progress';
import type { Concept } from '@/app/lib/api-types';

interface KnowledgeGraphMiniProps {
  concepts: Concept[];
  sections: SectionInfo[];
}

type Mastery = 'mastered' | 'learning' | 'new';

function conceptMastery(conceptId: string, sections: SectionInfo[]): Mastery {
  const covering = sections.filter((s) =>
    s.concepts?.some((c) => c === conceptId || c.toLowerCase() === conceptId.toLowerCase()),
  );
  if (covering.some((s) => s.status === 'mastered' || s.status === 'tested')) return 'mastered';
  if (covering.some((s) => s.status === 'read' || s.status === 'in_progress')) return 'learning';
  return 'new';
}

const STYLE: Record<Mastery, string> = {
  mastered: 'bg-mint-soft text-ink border-mint/40',
  learning: 'bg-sun-soft text-ink border-sun/60',
  new: 'bg-surface text-ink-soft border-line',
};

const DOT: Record<Mastery, string> = {
  mastered: 'bg-mint',
  learning: 'bg-sun',
  new: 'bg-ink-faint/50',
};

/** Concepts from the document as chips that warm up as the student learns them. */
export default function KnowledgeGraphMini({ concepts, sections }: KnowledgeGraphMiniProps) {
  if (!concepts || concepts.length === 0) return null;

  const items = concepts
    .map((c) => ({ ...c, mastery: conceptMastery(c.id, sections) }))
    .sort((a, b) => b.importance - a.importance);
  const mastered = items.filter((c) => c.mastery === 'mastered').length;

  return (
    <section className="mt-7" aria-label="Concepts">
      <div className="flex items-baseline justify-between">
        <h3 className="text-base text-ink">Concepts</h3>
        <span className="text-sm text-ink-soft">
          {mastered} of {items.length} learned
        </span>
      </div>
      <ul className="mt-3 flex flex-wrap gap-1.5">
        {items.map((concept) => (
          <motion.li
            key={concept.id}
            layout
            className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors duration-500 ${STYLE[concept.mastery]}`}
            title={concept.description || concept.name}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${DOT[concept.mastery]}`} aria-hidden="true" />
            {concept.name}
          </motion.li>
        ))}
      </ul>
    </section>
  );
}
