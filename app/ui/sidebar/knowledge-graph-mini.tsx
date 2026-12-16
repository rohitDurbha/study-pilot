'use client';

import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { BookOpen } from 'lucide-react';
import { SectionInfo } from './section-progress';
import type { Concept } from '@/app/lib/api-types';
import { conceptsBehind, sectionsTeaching } from '@/app/lib/concepts';

interface KnowledgeGraphMiniProps {
  concepts: Concept[];
  sections: SectionInfo[];
  onSectionClick?: (sectionId: string) => void;
}

type Mastery = 'mastered' | 'learning' | 'new';

function conceptMastery(concept: Concept, sections: SectionInfo[]): Mastery {
  const covering = sectionsTeaching(concept, sections);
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

/**
 * Concepts from the document as chips that warm up as the student learns them.
 * Picking one opens the section that teaches it and shows what it builds on.
 */
export default function KnowledgeGraphMini({ concepts, sections, onSectionClick }: KnowledgeGraphMiniProps) {
  const [pickedId, setPickedId] = useState<string | null>(null);
  if (!concepts || concepts.length === 0) return null;

  const items = concepts
    .map((c) => ({ ...c, mastery: conceptMastery(c, sections) }))
    .sort((a, b) => b.importance - a.importance);
  const mastered = items.filter((c) => c.mastery === 'mastered').length;
  const picked = items.find((c) => c.id === pickedId);
  const behind = picked ? conceptsBehind(picked, items) : [];
  const taughtIn = picked ? sectionsTeaching(picked, sections) : [];

  const pick = (concept: Concept) => {
    if (concept.id === pickedId) {
      setPickedId(null);
      return;
    }
    setPickedId(concept.id);
    const [first] = sectionsTeaching(concept, sections);
    if (first) onSectionClick?.(first.id);
  };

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
          <motion.li key={concept.id} layout>
            <button
              type="button"
              onClick={() => pick(concept)}
              aria-expanded={concept.id === pickedId}
              title={concept.description || concept.name}
              className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-left text-xs transition-colors duration-500 hover:border-sky ${STYLE[concept.mastery]} ${
                concept.id === pickedId ? 'ring-2 ring-sky' : ''
              }`}
            >
              <span className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${DOT[concept.mastery]}`} aria-hidden="true" />
              {concept.name}
            </button>
          </motion.li>
        ))}
      </ul>

      {picked && (
        <div role="region" aria-label={`About ${picked.name}`} className="mt-3 space-y-3 rounded-2xl border border-line bg-paper p-3.5 text-sm">
          <p className="text-ink">{picked.description || picked.name}</p>
          <div>
            <p className="text-xs text-ink-soft">{behind.length > 0 ? 'Builds on' : 'Builds on nothing else in this material'}</p>
            {behind.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {behind.map((concept) => (
                  <button
                    key={concept.id}
                    type="button"
                    onClick={() => pick(concept)}
                    className="rounded-full border border-line bg-surface px-2.5 py-1 text-xs text-ink hover:border-sky"
                  >
                    {concept.name}
                  </button>
                ))}
              </div>
            )}
          </div>
          {taughtIn.length > 0 ? (
            <div>
              <p className="text-xs text-ink-soft">Taught in</p>
              {taughtIn.map((section) => (
                <button
                  key={section.id}
                  type="button"
                  onClick={() => onSectionClick?.(section.id)}
                  className="mt-1 flex items-center gap-1.5 text-left text-sky-ink hover:underline"
                >
                  <BookOpen className="h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
                  {section.title}
                </button>
              ))}
            </div>
          ) : (
            <p className="text-xs text-ink-soft">No single section covers this on its own.</p>
          )}
        </div>
      )}
    </section>
  );
}
