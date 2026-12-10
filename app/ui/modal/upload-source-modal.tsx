'use client';

import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { X, Upload, ClipboardPaste } from 'lucide-react';
import UploadArea from '@/app/ui/modal/upload-area';
import { ease, spring } from '../motion';

interface UploadSourcesModalProps {
  onClose?: () => void;
  handleFileUpload?: (files: File[]) => void;
}

const MODES = [
  { id: 'file', label: 'Upload file', icon: Upload },
  { id: 'text', label: 'Paste text', icon: ClipboardPaste },
] as const;

export default function UploadSourcesModal({ onClose, handleFileUpload }: UploadSourcesModalProps) {
  const [mode, setMode] = useState<'file' | 'text'>('file');
  const [pastedText, setPastedText] = useState('');

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose?.();
    };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [onClose]);

  const submitText = () => {
    if (!pastedText.trim()) return;
    const file = new File([new Blob([pastedText], { type: 'text/plain' })], 'pasted-notes.txt', { type: 'text/plain' });
    handleFileUpload?.([file]);
    onClose?.();
  };

  return (
    <motion.div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-ink/40 p-0 backdrop-blur-sm sm:items-center sm:p-6"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      onClick={onClose}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-labelledby="sp-upload-title"
        className="w-full max-w-xl rounded-t-[2rem] border border-line bg-surface p-6 shadow-[var(--shadow-lift)] sm:rounded-[2rem] sm:p-8"
        initial={{ y: 40, opacity: 0, scale: 0.97 }}
        animate={{ y: 0, opacity: 1, scale: 1 }}
        exit={{ y: 24, opacity: 0, scale: 0.98 }}
        transition={spring}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="sp-upload-title" className="text-2xl tracking-tight text-ink">
              Add study material
            </h2>
            <p className="mt-1 text-ink-soft">A chapter, a handout or your own notes all work well.</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="rounded-full p-2 text-ink-soft transition-colors hover:bg-raised hover:text-ink">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-6 inline-flex rounded-full bg-raised p-1" role="tablist">
          {MODES.map((m) => (
            <button
              key={m.id}
              role="tab"
              aria-selected={mode === m.id}
              onClick={() => setMode(m.id)}
              className={`relative flex items-center gap-2 rounded-full px-4 py-2 text-sm transition-colors ${mode === m.id ? 'text-ink' : 'text-ink-soft hover:text-ink'}`}
            >
              {mode === m.id && <motion.span layoutId="sp-upload-mode" className="absolute inset-0 rounded-full bg-surface shadow-[var(--shadow-soft)]" transition={spring} />}
              <m.icon className="relative h-4 w-4" aria-hidden="true" />
              <span className="relative">{m.label}</span>
            </button>
          ))}
        </div>

        <div className="mt-5">
          <AnimatePresence mode="wait" initial={false}>
            {mode === 'text' ? (
              <motion.div key="text" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.2, ease }}>
                <textarea
                  value={pastedText}
                  onChange={(e) => setPastedText(e.target.value)}
                  placeholder="Paste your notes, a chapter or any text you want to learn"
                  aria-label="Text to study"
                  className="h-56 w-full resize-none rounded-2xl border-2 border-line bg-paper p-4 text-ink placeholder:text-ink-faint focus:border-sky focus:outline-none"
                />
                <button
                  onClick={submitText}
                  disabled={!pastedText.trim()}
                  className="mt-4 w-full rounded-2xl bg-ink py-3.5 text-paper transition-opacity disabled:opacity-35"
                >
                  Build my study path
                </button>
              </motion.div>
            ) : (
              <motion.div key="file" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.2, ease }}>
                <UploadArea onFilesSelected={(files) => handleFileUpload?.(files)} onUploadComplete={onClose} />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </motion.div>
    </motion.div>
  );
}
