import type { Transition } from 'framer-motion';

// One small set of springs keeps every movement in the app feeling related.
export const spring: Transition = { type: 'spring', stiffness: 420, damping: 34, mass: 0.8 };
export const softSpring: Transition = { type: 'spring', stiffness: 260, damping: 30 };
export const bouncy: Transition = { type: 'spring', stiffness: 500, damping: 22 };
export const ease = [0.22, 1, 0.36, 1] as const;

/** Content swaps fade and lift a little, with a short blur to soften the change. */
export const swap = {
  initial: { opacity: 0, y: 10, filter: 'blur(4px)' },
  animate: { opacity: 1, y: 0, filter: 'blur(0px)' },
  exit: { opacity: 0, y: -6, filter: 'blur(4px)' },
  transition: { duration: 0.28, ease },
};
