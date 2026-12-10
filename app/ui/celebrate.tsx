'use client';

import { useEffect, useMemo, useState } from 'react';
import { animate, motion, useReducedMotion } from 'framer-motion';

const COLORS = ['var(--sun)', 'var(--sky)', 'var(--mint)', 'var(--coral)'];

/** A short confetti burst from the centre of its parent, shown once. */
export function Confetti({ pieces = 28 }: { pieces?: number }) {
  const reduce = useReducedMotion();
  const bits = useMemo(
    () =>
      Array.from({ length: pieces }, (_, i) => {
        const angle = (i / pieces) * Math.PI * 2 + Math.random() * 0.4;
        const dist = 140 + Math.random() * 160;
        return {
          x: Math.cos(angle) * dist,
          y: Math.sin(angle) * dist * 0.7 - 60,
          rotate: Math.random() * 540 - 270,
          color: COLORS[i % COLORS.length],
          round: i % 3 === 0,
          delay: Math.random() * 0.08,
        };
      }),
    [pieces],
  );

  if (reduce) return null;

  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-visible" aria-hidden="true">
      {bits.map((b, i) => (
        <motion.span
          key={i}
          className="absolute block"
          style={{
            width: b.round ? 9 : 7,
            height: b.round ? 9 : 13,
            borderRadius: b.round ? 999 : 2,
            background: b.color,
          }}
          initial={{ x: 0, y: 0, opacity: 1, rotate: 0, scale: 0.6 }}
          animate={{ x: b.x, y: [0, b.y, b.y + 140], opacity: [1, 1, 0], rotate: b.rotate, scale: 1 }}
          transition={{ duration: 1.5, delay: b.delay, ease: [0.16, 0.84, 0.44, 1] }}
        />
      ))}
    </div>
  );
}

/** Counts up to a number, so scores land with a little energy. */
export function CountUp({ value, duration = 0.9 }: { value: number; duration?: number }) {
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(reduce ? value : 0);

  useEffect(() => {
    if (reduce) {
      setShown(value);
      return;
    }
    const controls = animate(0, value, {
      duration,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (v) => setShown(Math.round(v)),
    });
    return () => controls.stop();
  }, [value, duration, reduce]);

  return <>{shown}</>;
}
