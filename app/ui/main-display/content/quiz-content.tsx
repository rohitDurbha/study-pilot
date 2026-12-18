'use client';

import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, X, RotateCcw, ArrowRight } from 'lucide-react';
import type { QuizData, QuizQuestion } from '@/app/lib/api-types';
import { Confetti, CountUp } from '../../celebrate';
import { bouncy, ease, softSpring } from '../../motion';
import MathText from '../../math-text';

export type { QuizQuestion };

export interface QuizContentProps {
  data: QuizData;
  onQuizComplete?: (score: number, total: number) => void;
  /** Each answer as it is chosen, with the time since the question appeared. */
  onAnswer?: (correct: boolean, ms: number) => void;
}

function isValidQuiz(data: QuizData) {
  return (
    !!data &&
    Array.isArray(data.questions) &&
    data.questions.length > 0 &&
    data.questions.every(
      (q) =>
        q &&
        typeof q.id === 'string' &&
        typeof q.question === 'string' &&
        Array.isArray(q.options) &&
        typeof q.correctOptionIndex === 'number',
    )
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative w-full max-w-2xl rounded-[1.75rem] border border-line bg-surface p-6 shadow-[var(--shadow-soft)] sm:p-10">
      {children}
    </div>
  );
}

export default function QuizContent({ data, onQuizComplete, onAnswer }: QuizContentProps) {
  // Hooks run before the validity check, because React needs the same hooks
  // in the same order on every render, including the one that shows an error.
  const questionCount = Array.isArray(data?.questions) ? data.questions.length : 0;
  const [current, setCurrent] = useState(0);
  const [selected, setSelected] = useState<number[]>(() => Array(questionCount).fill(-1));
  const [showResults, setShowResults] = useState(false);
  // When the question on screen appeared, so the focus model can tell a
  // considered answer from a guess.
  const shownAt = useRef(0);
  useEffect(() => {
    shownAt.current = Date.now();
  }, [current, showResults]);

  if (!isValidQuiz(data)) {
    return (
      <Shell>
        <h2 className="text-xl text-ink">This quiz could not be shown</h2>
        <p className="mt-2 text-ink-soft">The questions came back in a shape the page cannot read. Open the Quiz tab again for a fresh set.</p>
      </Shell>
    );
  }

  const questions = data.questions;
  const question = questions[current];
  const isLast = current === questions.length - 1;
  const answer = selected[current] ?? -1;
  const hasAnswered = answer !== -1;

  const score = () => questions.reduce((s, q, i) => (selected[i] === q.correctOptionIndex ? s + 1 : s), 0);

  const choose = (idx: number) => {
    if (hasAnswered) return;
    const next = [...selected];
    next[current] = idx;
    setSelected(next);
    onAnswer?.(idx === question.correctOptionIndex, Date.now() - shownAt.current);
  };

  const advance = () => {
    if (isLast) {
      setShowResults(true);
      onQuizComplete?.(score(), questions.length);
    } else {
      setCurrent(current + 1);
    }
  };

  const restart = () => {
    setCurrent(0);
    setSelected(Array(questions.length).fill(-1));
    setShowResults(false);
  };

  if (!question) {
    return (
      <Shell>
        <p className="text-ink">This question could not be loaded.</p>
        <button onClick={restart} className="mt-4 rounded-full bg-ink px-5 py-2.5 text-paper">
          Restart quiz
        </button>
      </Shell>
    );
  }

  if (showResults) {
    const got = score();
    const pct = Math.round((got / questions.length) * 100);
    const passed = pct >= 70;
    return (
      <Shell>
        {passed && <Confetti />}
        <div className="text-center">
          <motion.div
            className={`mx-auto flex h-32 w-32 flex-col items-center justify-center rounded-full ${passed ? 'bg-sun' : 'bg-coral-soft'}`}
            initial={{ scale: 0.5, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={bouncy}
          >
            <span className="text-4xl text-ink">
              <CountUp value={got} />/{questions.length}
            </span>
            <span className="text-sm text-ink-soft">{pct}%</span>
          </motion.div>
          <h2 className="mt-6 text-2xl text-ink">{passed ? 'Section mastered' : 'Almost there'}</h2>
          <p className="mt-1 text-ink-soft">
            {passed ? 'You can move on to the next stop on your path.' : 'Look over the answers below, then give it another go.'}
          </p>
        </div>

        <ol className="mt-8 space-y-3">
          {questions.map((q, i) => {
            const right = selected[i] === q.correctOptionIndex;
            return (
              <motion.li
                key={q.id}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.15 + i * 0.05, duration: 0.35, ease }}
                className={`rounded-2xl border p-4 ${right ? 'border-mint/40 bg-mint-soft' : 'border-coral/40 bg-coral-soft'}`}
              >
                <p className="text-ink">
                  {i + 1}. <MathText>{q.question}</MathText>
                </p>
                <p className="mt-2 text-sm text-ink-soft">
                  Your answer: <span className="text-ink">{selected[i] >= 0 ? <MathText>{q.options[selected[i]]}</MathText> : 'Not answered'}</span>
                </p>
                {!right && (
                  <p className="text-sm text-ink-soft">
                    Correct answer: <span className="text-ink"><MathText>{q.options[q.correctOptionIndex]}</MathText></span>
                  </p>
                )}
                {q.explanation && <p className="mt-2 text-sm text-ink-soft"><MathText>{q.explanation}</MathText></p>}
              </motion.li>
            );
          })}
        </ol>

        <div className="mt-8 flex justify-center">
          <button onClick={restart} className="flex items-center gap-2 rounded-full bg-ink px-6 py-3 text-paper active:scale-95">
            <RotateCcw className="h-4 w-4" />
            Restart Quiz
          </button>
        </div>
      </Shell>
    );
  }

  return (
    <Shell>
      <div className="flex items-center justify-between gap-4">
        <span className="text-sm text-ink-soft">
          Question {current + 1} of {questions.length}
        </span>
        <div className="flex gap-1.5" aria-hidden="true">
          {questions.map((q, i) => {
            const done = selected[i] !== -1;
            const right = selected[i] === q.correctOptionIndex;
            return (
              <motion.span
                key={q.id}
                className="h-2 rounded-full"
                animate={{
                  width: i === current ? 24 : 8,
                  backgroundColor: done ? (right ? 'var(--mint)' : 'var(--coral)') : i === current ? 'var(--sky)' : 'var(--line)',
                }}
                transition={softSpring}
              />
            );
          })}
        </div>
      </div>

      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={current}
          initial={{ opacity: 0, x: 24 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -24 }}
          transition={{ duration: 0.26, ease }}
        >
          <h2 className="mt-6 text-[1.55rem] leading-snug text-ink">
            <MathText>{question.question}</MathText>
          </h2>

          <div className="mt-6 space-y-3" role="radiogroup" aria-label="Answers">
            {question.options.map((option, idx) => {
              const isCorrect = idx === question.correctOptionIndex;
              const isPicked = answer === idx;
              const state = !hasAnswered ? 'idle' : isCorrect ? 'right' : isPicked ? 'wrong' : 'muted';
              return (
                <motion.button
                  key={idx}
                  role="radio"
                  aria-checked={isPicked}
                  onClick={() => choose(idx)}
                  disabled={hasAnswered}
                  whileHover={!hasAnswered ? { x: 4 } : undefined}
                  whileTap={!hasAnswered ? { scale: 0.98 } : undefined}
                  animate={state === 'wrong' ? { x: [0, -8, 8, -5, 5, 0] } : state === 'right' && isPicked ? { scale: [1, 1.03, 1] } : {}}
                  transition={{ duration: 0.4 }}
                  className={`flex w-full items-center gap-4 rounded-2xl border-2 p-4 text-left text-[1.05rem] transition-colors disabled:cursor-default ${
                    state === 'idle'
                      ? 'border-line bg-surface text-ink hover:border-sky'
                      : state === 'right'
                      ? 'border-mint bg-mint-soft text-ink'
                      : state === 'wrong'
                      ? 'border-coral bg-coral-soft text-ink'
                      : 'border-line bg-surface text-ink-faint'
                  }`}
                >
                  <span
                    className={`flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full text-sm ${
                      state === 'right' ? 'bg-mint text-on-sky' : state === 'wrong' ? 'bg-coral text-on-sky' : 'bg-raised text-ink-soft'
                    }`}
                  >
                    {state === 'right' ? <Check className="h-4 w-4" strokeWidth={3} /> : state === 'wrong' ? <X className="h-4 w-4" strokeWidth={3} /> : String.fromCharCode(65 + idx)}
                  </span>
                  <span><MathText>{option}</MathText></span>
                </motion.button>
              );
            })}
          </div>

          <AnimatePresence>
            {hasAnswered && question.explanation && (
              <motion.p
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="mt-5 overflow-hidden rounded-2xl bg-sky-soft px-4 py-3 text-ink"
              >
                <MathText>{question.explanation}</MathText>
              </motion.p>
            )}
          </AnimatePresence>
        </motion.div>
      </AnimatePresence>

      <div className="mt-8 flex min-h-12 justify-end">
        <AnimatePresence>
          {hasAnswered && (
            <motion.button
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              onClick={advance}
              className="flex items-center gap-2 rounded-full bg-ink px-6 py-3 text-paper active:scale-95"
            >
              {isLast ? 'Show Results' : 'Next Question'}
              <ArrowRight className="h-4 w-4" />
            </motion.button>
          )}
        </AnimatePresence>
      </div>
    </Shell>
  );
}
