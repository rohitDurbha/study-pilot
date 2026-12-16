'use client';

import React from 'react';
import type { KeyIdeas } from '@/app/lib/api-types';
import MathText from '../../math-text';

function Row({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h3 className="text-sm text-ink-soft">{title}</h3>
      <div className="mt-1 leading-relaxed text-ink">{children}</div>
    </div>
  );
}

/** The big idea, key terms, a worked example and a common misconception, above the reading. */
export default function KeyIdeasCard({ ideas }: { ideas?: KeyIdeas | null }) {
  if (!ideas?.big_idea) return null;
  return (
    <section aria-label="Key ideas" className="mt-7 space-y-5 rounded-[1.25rem] bg-sky-soft px-5 py-5 sm:px-7">
      <Row title="The big idea">
        <p className="text-[1.15rem]"><MathText>{ideas.big_idea}</MathText></p>
      </Row>
      {ideas.terms.length > 0 && (
        <Row title="Key terms">
          <dl className="space-y-1.5">
            {ideas.terms.map(({ term, definition }) => (
              <div key={term} className="sm:flex sm:gap-3">
                <dt className="text-sky-ink sm:w-40 sm:flex-shrink-0"><MathText>{term}</MathText></dt>
                <dd className="min-w-0"><MathText>{definition}</MathText></dd>
              </div>
            ))}
          </dl>
        </Row>
      )}
      {ideas.example && <Row title="Worked example"><MathText>{ideas.example}</MathText></Row>}
      {ideas.misconception && <Row title="Easy to get wrong"><MathText>{ideas.misconception}</MathText></Row>}
    </section>
  );
}
