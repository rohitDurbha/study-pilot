'use client';

import { motion } from 'framer-motion';
import { Check } from 'lucide-react';
import { kindLabel } from '@/app/lib/study-kinds';
import { spring, softSpring } from '../motion';

export interface SectionInfo {
  id: string;
  title: string;
  order: number;
  status: string; // not_started, in_progress, read, tested, mastered
  quiz_score?: number | null;
  concepts?: string[];
  /** Kind of material, shown as a small tag. */
  kind?: string;
}

interface SectionProgressProps {
  sections: SectionInfo[];
  currentSectionId?: string | null;
  onSectionClick: (sectionId: string) => void;
}

function statusLabel(status: string, quizScore?: number | null) {
  switch (status) {
    case 'mastered': return 'Mastered';
    case 'tested': return quizScore != null ? `Quiz ${Math.round(quizScore * 100)}%` : 'Quizzed';
    case 'read': return 'Read';
    case 'in_progress': return 'Reading';
    default: return 'Not started';
  }
}

function isDone(status: string) {
  return status === 'mastered' || status === 'tested';
}

/**
 * The study path. Sections are stops on a route, and a ring glides to the
 * stop the student is on, so moving between sections is easy to follow.
 */
export default function SectionProgressList({ sections, currentSectionId, onSectionClick }: SectionProgressProps) {
  const done = sections.filter((s) => isDone(s.status)).length;
  const pct = sections.length > 0 ? (done / sections.length) * 100 : 0;

  return (
    <section className="mt-6" aria-label="Study path">
      <div className="flex items-baseline justify-between">
        <h3 className="text-base text-ink">Your path</h3>
        <span className="text-sm text-ink-soft">
          {done} of {sections.length} done
        </span>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-raised">
        <motion.div
          className="h-full rounded-full bg-mint"
          initial={false}
          animate={{ width: `${pct}%` }}
          transition={softSpring}
        />
      </div>

      <ol className="relative mt-4">
        {sections.map((section, i) => {
          const isCurrent = section.id === currentSectionId;
          const doneHere = isDone(section.status);
          const started = section.status !== 'not_started';
          const isLast = i === sections.length - 1;
          const kind = kindLabel(section.kind);
          return (
            <li key={section.id} className="relative">
              {!isLast && (
                <span
                  aria-hidden="true"
                  className={`absolute left-[15px] top-8 bottom-[-6px] w-0 border-l-2 ${
                    doneHere ? 'border-solid border-mint' : 'border-dashed border-line'
                  }`}
                />
              )}
              <button
                onClick={() => onSectionClick(section.id)}
                aria-current={isCurrent ? 'step' : undefined}
                className={`group relative flex w-full items-start gap-3 rounded-xl py-1.5 pr-2 text-left transition-colors ${
                  isCurrent ? '' : 'hover:bg-raised/70'
                }`}
              >
                <span className="relative mt-0.5 flex h-8 w-8 flex-shrink-0 items-center justify-center">
                  {isCurrent && (
                    <motion.span
                      layoutId="sp-path-marker"
                      className="absolute inset-[-4px] rounded-full border-2 border-sky bg-sky-soft"
                      transition={spring}
                    />
                  )}
                  <span
                    className={`relative flex h-8 w-8 items-center justify-center rounded-full text-sm transition-colors duration-300 ${
                      section.status === 'mastered'
                        ? 'bg-sun text-ink'
                        : doneHere
                        ? 'bg-mint text-on-sky'
                        : started
                        ? 'bg-sky text-on-sky'
                        : 'border-2 border-line bg-surface text-ink-soft'
                    }`}
                  >
                    {doneHere ? <Check className="h-4 w-4" strokeWidth={3} /> : i + 1}
                  </span>
                </span>
                <span className="min-w-0 flex-1 pt-1">
                  <span className={`block truncate text-[0.95rem] ${isCurrent ? 'text-ink' : 'text-ink-soft group-hover:text-ink'}`}>
                    {section.title}
                  </span>
                  <span className="mt-0.5 flex items-center gap-2 text-xs text-ink-faint">
                    {statusLabel(section.status, section.quiz_score)}
                    {kind && <span className="rounded-full bg-raised px-2 py-0.5 text-[11px] text-ink-soft">{kind}</span>}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
