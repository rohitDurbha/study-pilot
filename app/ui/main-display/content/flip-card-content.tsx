'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, ArrowRight, RotateCcw } from 'lucide-react';
import { SAMPLE_FLIP_CARD_DATA } from '@/app/lib/sample-data';
import type { FlipCardSet } from '@/app/lib/api-types';
import { bouncy } from '../../motion';
import MathText from '../../math-text';

interface FlipCardContentProps {
  data?: FlipCardSet;
}

export default function FlipCardContent({
  data = SAMPLE_FLIP_CARD_DATA.data,
}: FlipCardContentProps): React.ReactElement {
  const [index, setIndex] = useState(0);
  const [direction, setDirection] = useState(1);
  const [isFlipped, setIsFlipped] = useState(false);

  const { title = 'Flashcards', cards = [] } = data;

  const go = useCallback(
    (step: number) => {
      const next = index + step;
      if (next < 0 || next >= cards.length) return;
      setDirection(step);
      setIsFlipped(false);
      setIndex(next);
    },
    [index, cards.length],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA'].includes(target.tagName)) return;
      if (e.key === 'ArrowRight') go(1);
      if (e.key === 'ArrowLeft') go(-1);
      if (e.key === ' ' && target?.tagName !== 'BUTTON') {
        e.preventDefault();
        setIsFlipped((f) => !f);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go]);

  if (!cards || cards.length === 0) {
    return <p className="mt-20 text-ink-soft">No flashcards came back for this section. Try the tab again.</p>;
  }

  const card = cards[index];
  const remaining = cards.length - index - 1;

  return (
    <div className="flex w-full max-w-2xl flex-col items-center">
      <h2 className="text-center text-2xl tracking-tight text-ink">{title}</h2>
      <p className="mt-1 text-sm text-ink-soft">Tap the card or press space to flip it. Use the arrow keys to move.</p>

      <div className="relative mt-8 h-[22rem] w-full" style={{ perspective: 1400 }}>
        {/* The rest of the deck peeks out behind the current card. */}
        {[2, 1].map((depth) =>
          remaining >= depth ? (
            <motion.div
              key={depth}
              aria-hidden="true"
              className="absolute inset-0 rounded-[1.75rem] border border-line bg-surface"
              animate={{ y: depth * 10, scale: 1 - depth * 0.04, opacity: 1 - depth * 0.3 }}
              transition={bouncy}
            />
          ) : null,
        )}

        <AnimatePresence mode="popLayout" custom={direction} initial={false}>
          <motion.div
            key={index}
            custom={direction}
            className="absolute inset-0"
            initial={{ x: direction * 80, opacity: 0, rotate: direction * 4 }}
            animate={{ x: 0, opacity: 1, rotate: 0 }}
            exit={{ x: -direction * 120, opacity: 0, rotate: -direction * 6 }}
            transition={bouncy}
          >
            <motion.button
              type="button"
              onClick={() => setIsFlipped((f) => !f)}
              aria-label={isFlipped ? 'Show the question' : 'Show the answer'}
              className="relative h-full w-full"
              animate={{ rotateY: isFlipped ? 180 : 0 }}
              transition={{ type: 'spring', stiffness: 260, damping: 24 }}
              style={{ transformStyle: 'preserve-3d' }}
              whileTap={{ scale: 0.985 }}
            >
              <span
                className="absolute inset-0 flex flex-col items-center overflow-y-auto [justify-content:safe_center] rounded-[1.75rem] border border-line bg-surface p-6 sm:p-10 text-center shadow-[var(--shadow-lift)]"
                style={{ backfaceVisibility: 'hidden', WebkitBackfaceVisibility: 'hidden' }}
              >
                <span className="mb-4 rounded-full bg-sky-soft px-3 py-1 text-xs text-sky-ink">Question</span>
                <span className="text-2xl leading-snug text-ink sm:text-[1.7rem]">
                  <MathText>{card.front}</MathText>
                </span>
              </span>
              <span
                className="absolute inset-0 flex flex-col items-center overflow-y-auto [justify-content:safe_center] rounded-[1.75rem] border border-sun/60 bg-sun-soft p-6 sm:p-10 text-center shadow-[var(--shadow-lift)]"
                style={{ backfaceVisibility: 'hidden', WebkitBackfaceVisibility: 'hidden', transform: 'rotateY(180deg)' }}
              >
                <span className="mb-4 rounded-full bg-sun px-3 py-1 text-xs text-ink">Answer</span>
                <span className="text-xl leading-relaxed text-ink sm:text-2xl">
                  <MathText>{card.back}</MathText>
                </span>
              </span>
            </motion.button>
          </motion.div>
        </AnimatePresence>
      </div>

      <div className="mt-10 flex w-full items-center justify-between gap-4">
        <button
          onClick={() => go(-1)}
          disabled={index === 0}
          className="flex items-center gap-2 rounded-full border border-line bg-surface px-4 py-2.5 text-ink transition-colors hover:bg-raised disabled:opacity-40"
        >
          <ArrowLeft className="h-4 w-4" />
          Previous
        </button>

        <div className="flex flex-col items-center gap-2">
          <span className="text-sm text-ink-soft">
            Card {index + 1} of {cards.length}
          </span>
          <div className="flex gap-1.5" aria-hidden="true">
            {cards.map((_, i) => (
              <motion.span
                key={i}
                className="h-1.5 rounded-full"
                animate={{ width: i === index ? 20 : 6, backgroundColor: i <= index ? 'var(--sky)' : 'var(--line)' }}
                transition={bouncy}
              />
            ))}
          </div>
        </div>

        {index < cards.length - 1 ? (
          <button
            onClick={() => go(1)}
            className="flex items-center gap-2 rounded-full bg-ink px-4 py-2.5 text-paper transition-transform active:scale-95"
          >
            Next
            <ArrowRight className="h-4 w-4" />
          </button>
        ) : (
          <button
            onClick={() => {
              setDirection(-1);
              setIsFlipped(false);
              setIndex(0);
            }}
            className="flex items-center gap-2 rounded-full bg-ink px-4 py-2.5 text-paper transition-transform active:scale-95"
          >
            <RotateCcw className="h-4 w-4" />
            Start over
          </button>
        )}
      </div>
    </div>
  );
}
