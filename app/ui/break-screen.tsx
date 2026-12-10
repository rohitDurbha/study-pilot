'use client';

import React, { useState, useEffect, useRef } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';

interface BreakScreenProps {
  onBack: () => void;
}

/** A calm break with a breathing guide: four seconds in, four seconds out. */
export default function BreakScreen({ onBack }: BreakScreenProps) {
  const [elapsed, setElapsed] = useState(0);
  const startTime = useRef(Date.now());
  const reduce = useReducedMotion();

  useEffect(() => {
    const interval = setInterval(() => setElapsed(Math.floor((Date.now() - startTime.current) / 1000)), 1000);
    return () => clearInterval(interval);
  }, []);

  const minutes = Math.floor(elapsed / 60);
  const seconds = elapsed % 60;
  const breathingIn = elapsed % 8 < 4;

  return (
    <motion.div
      className="absolute inset-0 z-50 flex items-center justify-center bg-paper/95 backdrop-blur-md"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
    >
      <div className="px-6 text-center">
        <div className="relative mx-auto flex h-56 w-56 items-center justify-center">
          <motion.span
            className="absolute inset-0 rounded-full bg-sky-soft"
            animate={reduce ? undefined : { scale: [0.78, 1, 0.78] }}
            transition={{ duration: 8, repeat: Infinity, ease: 'easeInOut' }}
          />
          <motion.span
            className="absolute inset-8 rounded-full bg-sky/20"
            animate={reduce ? undefined : { scale: [0.85, 1, 0.85] }}
            transition={{ duration: 8, repeat: Infinity, ease: 'easeInOut' }}
          />
          <div className="relative">
            <AnimatePresence mode="wait">
              <motion.p
                key={breathingIn ? 'in' : 'out'}
                className="text-lg text-sky-ink"
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
              >
                {breathingIn ? 'Breathe in' : 'Breathe out'}
              </motion.p>
            </AnimatePresence>
            <p className="mt-1 text-3xl tabular-nums text-ink">
              {String(minutes).padStart(2, '0')}:{String(seconds).padStart(2, '0')}
            </p>
          </div>
        </div>

        <h2 className="mt-8 text-2xl text-ink">Take a breather</h2>
        <p className="mx-auto mt-2 max-w-xs text-ink-soft">Stand up, stretch or rest your eyes for a moment. Your place is saved.</p>

        <motion.button
          onClick={onBack}
          whileHover={{ y: -2 }}
          whileTap={{ scale: 0.97 }}
          className="mt-8 rounded-full bg-ink px-8 py-3 text-paper shadow-[var(--shadow-lift)]"
        >
          Back to studying
        </motion.button>

        {elapsed > 60 && <p className="mt-6 text-sm text-ink-faint">A short break every 25 minutes helps new ideas stick.</p>}
      </div>
    </motion.div>
  );
}
