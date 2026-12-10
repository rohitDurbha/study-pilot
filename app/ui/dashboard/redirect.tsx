'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { ease } from '../motion';

/** Three dots that hop in turn, used wherever the app is waiting. */
export const Spinner = ({ label }: { label?: string }) => (
  <div className="flex items-center justify-center gap-1.5" role="status" aria-label={label ?? 'Loading'}>
    {[0, 1, 2].map((i) => (
      <motion.span
        key={i}
        className="block h-2.5 w-2.5 rounded-full bg-sky"
        animate={{ y: [0, -7, 0], opacity: [0.55, 1, 0.55] }}
        transition={{ duration: 0.9, repeat: Infinity, delay: i * 0.14, ease: 'easeInOut' }}
      />
    ))}
  </div>
);

const STOPS = [
  { x: 60, y: 150, label: 'Read' },
  { x: 220, y: 70, label: 'Practice' },
  { x: 380, y: 140, label: 'Quiz' },
  { x: 540, y: 60, label: 'Master' },
];
const ROUTE = 'M60 150 C 120 150, 150 70, 220 70 S 320 140, 380 140 S 480 60, 540 60';

export default function Redirect() {
  const router = useRouter();
  const reduce = useReducedMotion();

  useEffect(() => {
    router.prefetch('/dashboard');
    const timeout = setTimeout(() => router.push('/dashboard'), reduce ? 300 : 2200);
    return () => clearTimeout(timeout);
  }, [router, reduce]);

  return (
    <main className="sp-dots flex min-h-screen flex-col items-center justify-center bg-paper px-6 text-ink">
      <motion.h1
        className="text-5xl tracking-tight sm:text-6xl"
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6, ease }}
      >
        StudyPilot
      </motion.h1>
      <motion.p
        className="mt-7 max-w-md text-center text-lg text-ink-soft"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.25, duration: 0.6 }}
      >
        Drop in your notes and follow a path from reading to mastery.
      </motion.p>

      <svg viewBox="0 0 600 200" className="mt-10 w-full max-w-xl" aria-hidden="true">
        <motion.path
          d={ROUTE}
          fill="none"
          stroke="var(--line)"
          strokeWidth="3"
          strokeDasharray="2 10"
          strokeLinecap="round"
        />
        <motion.path
          d={ROUTE}
          fill="none"
          stroke="var(--sky)"
          strokeWidth="3"
          strokeLinecap="round"
          initial={{ pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 1.5, delay: 0.4, ease: 'easeInOut' }}
        />
        {STOPS.map((stop, i) => (
          <motion.g
            key={stop.label}
            initial={{ opacity: 0, scale: 0.4 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ delay: 0.45 + i * 0.37, type: 'spring', stiffness: 500, damping: 20 }}
            style={{ transformOrigin: `${stop.x}px ${stop.y}px` }}
          >
            <circle
              cx={stop.x}
              cy={stop.y}
              r="13"
              fill={i === STOPS.length - 1 ? 'var(--sun)' : 'var(--surface)'}
              stroke="var(--sky)"
              strokeWidth="3"
            />
            <text
              x={stop.x}
              y={stop.y + 38}
              textAnchor="middle"
              fontSize="17"
              fill="var(--ink-soft)"
              fontFamily="var(--font-brodine)"
            >
              {stop.label}
            </text>
          </motion.g>
        ))}
      </svg>

      <motion.button
        onClick={() => router.push('/dashboard')}
        className="mt-10 rounded-full bg-ink px-7 py-3 text-base text-paper shadow-[var(--shadow-lift)]"
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.9, duration: 0.5, ease }}
        whileHover={{ y: -2 }}
        whileTap={{ scale: 0.97 }}
      >
        Open my study desk
      </motion.button>
    </main>
  );
}
