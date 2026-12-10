'use client';

import React from 'react';
import { motion } from 'framer-motion';
import { X } from 'lucide-react';
import { spring } from '../motion';

interface AgentButton {
  label: string;
  action: string;
  section_id?: string;
  content_type?: string;
}

interface AgentCardProps {
  message: string;
  buttons: AgentButton[];
  onAction: (action: string, data?: Record<string, string>) => void;
  onDismiss: () => void;
}

/** The study guide's suggestion for what to do next, shown above the content. */
export default function AgentCard({ message, buttons, onAction, onDismiss }: AgentCardProps) {
  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: -16, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -10, scale: 0.98 }}
      transition={spring}
      role="status"
      className="mx-auto mt-4 flex w-[calc(100%-2rem)] max-w-3xl gap-3.5 rounded-[1.5rem] border border-sun/50 bg-sun-soft p-4 sm:p-5"
    >
      <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-2xl bg-sun" aria-hidden="true">
        <svg viewBox="0 0 24 24" className="h-5 w-5">
          <path d="M4 15 C 7 15, 8 8, 12 8 S 17 13, 20 8" fill="none" stroke="var(--ink)" strokeWidth="2.2" strokeLinecap="round" />
          <circle cx="20" cy="8" r="2.2" fill="var(--ink)" />
        </svg>
      </span>
      <div className="min-w-0 flex-1">
        <p className="leading-relaxed text-ink">{message}</p>
        {buttons.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2">
            {buttons.map((btn, i) => (
              <motion.button
                key={i}
                whileTap={{ scale: 0.96 }}
                onClick={() =>
                  onAction(btn.action, {
                    section_id: btn.section_id || '',
                    content_type: btn.content_type || '',
                  })
                }
                className={`rounded-full px-4 py-2 text-sm transition-colors ${
                  i === 0 ? 'bg-ink text-paper' : 'border border-ink/15 bg-surface text-ink hover:bg-raised'
                }`}
              >
                {btn.label}
              </motion.button>
            ))}
          </div>
        )}
      </div>
      <button onClick={onDismiss} aria-label="Dismiss suggestion" className="h-fit rounded-full p-1.5 text-ink-soft hover:bg-sun/40 hover:text-ink">
        <X className="h-4 w-4" />
      </button>
    </motion.div>
  );
}
