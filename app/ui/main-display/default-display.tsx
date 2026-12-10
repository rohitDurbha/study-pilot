'use client';

import React from 'react';
import { motion } from 'framer-motion';
import { Upload, BookOpen, Layers, CircleHelp, MessageCircle } from 'lucide-react';
import { ease } from '../motion';

const STEPS = [
  { icon: BookOpen, text: 'Read it in short sections, or have it read aloud' },
  { icon: Layers, text: 'Practise with flashcards and a matching game' },
  { icon: CircleHelp, text: 'Take a quiz to unlock the next stop' },
  { icon: MessageCircle, text: 'Ask the study assistant anything about it' },
];

export default function DefaultDisplay({ onUpload }: { onUpload?: () => void }) {
  return (
    <div className="flex min-h-[70vh] w-full max-w-xl flex-col justify-center">
      <h2 className="text-4xl leading-tight tracking-tight text-ink">What are we learning today?</h2>
      <p className="mt-3 text-lg text-ink-soft">
        Add a PDF, a text file or some pasted notes. StudyPilot splits it into short sections and turns each one into practice.
      </p>

      <ul className="mt-8 space-y-3">
        {STEPS.map((step, i) => (
          <motion.li
            key={step.text}
            className="flex items-center gap-3 text-ink"
            initial={{ opacity: 0, x: -8 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: 0.1 + i * 0.07, duration: 0.4, ease }}
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-soft text-sky">
              <step.icon className="h-[18px] w-[18px]" aria-hidden="true" />
            </span>
            {step.text}
          </motion.li>
        ))}
      </ul>

      <motion.button
        onClick={onUpload}
        whileHover={{ y: -2 }}
        whileTap={{ scale: 0.98 }}
        className="mt-10 flex w-fit items-center gap-2.5 rounded-2xl bg-ink px-6 py-3.5 text-base text-paper shadow-[var(--shadow-lift)]"
      >
        <Upload className="h-[18px] w-[18px]" aria-hidden="true" />
        Add your first material
      </motion.button>
    </div>
  );
}
