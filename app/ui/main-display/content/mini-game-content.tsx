'use client';

import React, { useRef, useState } from 'react';
import { AnimatePresence, LayoutGroup, motion } from 'framer-motion';
import { RotateCcw } from 'lucide-react';
import type { MiniGameData } from '@/app/lib/api-types';
import { Confetti, CountUp } from '../../celebrate';
import { bouncy, spring } from '../../motion';
import { shuffled } from '@/app/lib/shuffle';
import MathText from '../../math-text';

interface MiniGameContentProps {
  data: MiniGameData;
  /** Each match once the game is submitted, with an equal share of the time taken. */
  onAnswer?: (correct: boolean, ms: number) => void;
}

/**
 * Match each answer to its question. Answers can be dragged onto a slot, or
 * tapped and then a slot tapped, which works on phones and tablets too.
 */
export default function MiniGameContent({ data, onAnswer }: MiniGameContentProps) {
  const [placed, setPlaced] = useState<Record<string, string>>({});
  const [picked, setPicked] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [hoverSlot, setHoverSlot] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const startedAt = useRef(Date.now());
  // Chips in the order of their places would give the answers away.
  const [chips, setChips] = useState(() => shuffled(data?.challenges ?? []));

  if (!data || !data.challenges || data.challenges.length === 0) {
    return <p className="mt-20 text-ink-soft">No game came back for this section. Try the Game tab again.</p>;
  }

  const challenges = data.challenges;
  const used = new Set(Object.values(placed));
  const inOrder = challenges.every((c) => c.uiType === 'order');
  const tray = chips.filter((c) => !used.has(c.task));
  const allPlaced = Object.keys(placed).length === challenges.length;
  const score = challenges.filter((c) => placed[c.solution] === c.task).length;

  const place = (slot: string, task: string | null) => {
    if (!task || submitted) return;
    setPlaced((prev) => {
      const next: Record<string, string> = {};
      for (const [k, v] of Object.entries(prev)) if (v !== task) next[k] = v;
      next[slot] = task;
      return next;
    });
    setPicked(null);
  };

  const unplace = (slot: string) => {
    if (submitted) return;
    setPlaced((prev) => {
      const next = { ...prev };
      delete next[slot];
      return next;
    });
  };

  const submit = () => {
    setSubmitted(true);
    const share = (Date.now() - startedAt.current) / challenges.length;
    for (const c of challenges) onAnswer?.(placed[c.solution] === c.task, share);
  };

  const reset = () => {
    startedAt.current = Date.now();
    setPlaced({});
    setPicked(null);
    setSubmitted(false);
    setChips(shuffled(challenges));
  };

  return (
    <div className="relative w-full max-w-4xl">
      <h2 className="text-center text-2xl tracking-tight text-ink">{data.title}</h2>
      <p className="mt-1 text-center text-sm text-ink-soft">
        {inOrder
          ? 'Put the steps in order. Drag a step onto its place, or tap a step and then tap a place.'
          : 'Drag an answer onto its question, or tap an answer and then tap a question.'}
      </p>

      <LayoutGroup>
        <div className="sticky top-0 z-10 mt-6 rounded-[1.5rem] border border-line bg-surface/90 p-4 backdrop-blur">
          <div className="flex min-h-12 flex-wrap justify-center gap-2.5">
            <AnimatePresence>
              {tray.map((c) => (
                <motion.div
                  key={c.task}
                  layoutId={`chip-${c.task}`}
                  layout
                  transition={spring}
                  animate={picked === c.task ? { y: -4 } : { y: 0 }}
                >
                  {/* A plain button keeps the browser's own drag and drop, which motion elements take over. */}
                  <button
                    draggable={!submitted}
                    onDragStart={() => setDragging(c.task)}
                    onDragEnd={() => setDragging(null)}
                    onClick={() => setPicked(picked === c.task ? null : c.task)}
                    aria-pressed={picked === c.task}
                    className={`cursor-grab rounded-2xl border-2 px-4 py-2.5 text-[0.95rem] text-ink active:cursor-grabbing ${
                      picked === c.task ? 'border-sky bg-sky-soft' : 'border-line bg-raised hover:border-sky/60'
                    }`}
                  >
                    <MathText>{c.task}</MathText>
                  </button>
                </motion.div>
              ))}
            </AnimatePresence>
            {tray.length === 0 && !submitted && <span className="self-center text-sm text-ink-soft">Every answer is placed. Check your matches below.</span>}
          </div>
        </div>

        <ul className="mt-5 grid gap-3 sm:grid-cols-2">
          {challenges.map((c) => {
            const answer = placed[c.solution];
            const right = answer === c.task;
            const target = picked || dragging;
            return (
              <li
                key={c.solution}
                onDragOver={(e) => {
                  e.preventDefault();
                  setHoverSlot(c.solution);
                }}
                onDragLeave={() => setHoverSlot(null)}
                onDrop={() => {
                  place(c.solution, dragging);
                  setDragging(null);
                  setHoverSlot(null);
                }}
                onClick={() => picked && place(c.solution, picked)}
                className={`flex min-h-[7.5rem] flex-col justify-between gap-3 rounded-[1.5rem] border-2 p-4 transition-colors ${
                  submitted
                    ? right
                      ? 'border-mint bg-mint-soft'
                      : 'border-coral bg-coral-soft'
                    : hoverSlot === c.solution
                    ? 'border-sky bg-sky-soft'
                    : target
                    ? 'cursor-pointer border-dashed border-sky/50 bg-surface'
                    : 'border-line bg-surface'
                }`}
              >
                <p className="text-ink">
                  <MathText>{c.solution}</MathText>
                </p>
                <div className="min-h-11">
                  {answer ? (
                    <motion.button
                      layoutId={`chip-${answer}`}
                      transition={spring}
                      onClick={(e) => {
                        e.stopPropagation();
                        unplace(c.solution);
                      }}
                      aria-label={`Remove ${answer}`}
                      className={`rounded-2xl px-4 py-2.5 text-left text-[0.95rem] ${
                        submitted ? (right ? 'bg-mint text-on-sky' : 'bg-coral text-on-sky') : 'bg-sky text-on-sky'
                      }`}
                    >
                      <MathText>{answer}</MathText>
                    </motion.button>
                  ) : (
                    <span className="flex h-11 items-center rounded-2xl border-2 border-dashed border-line px-4 text-sm text-ink-faint">
                      Drop an answer here
                    </span>
                  )}
                </div>
                {submitted && !right && (
                  <p className="text-sm text-ink-soft">
                    Answer: <MathText>{c.task}</MathText>
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      </LayoutGroup>

      <div className="relative mt-8 flex flex-col items-center">
        {!submitted ? (
          <motion.button
            disabled={!allPlaced}
            onClick={submit}
            whileTap={allPlaced ? { scale: 0.96 } : undefined}
            className="rounded-full bg-ink px-8 py-3 text-paper transition-opacity disabled:opacity-35"
          >
            Submit
          </motion.button>
        ) : (
          <>
            {score === challenges.length && <Confetti />}
            <motion.p className="text-2xl text-ink" initial={{ scale: 0.7, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={bouncy}>
              You matched <CountUp value={score} /> of {challenges.length}
            </motion.p>
            <button onClick={reset} className="mt-4 flex items-center gap-2 rounded-full border border-line bg-surface px-6 py-2.5 text-ink hover:bg-raised">
              <RotateCcw className="h-4 w-4" />
              Play again
            </button>
          </>
        )}
      </div>
    </div>
  );
}
