'use client';

import { useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { FileUp } from 'lucide-react';
import { bouncy } from '../motion';

interface UploadAreaProps {
  onFilesSelected?: (files: File[]) => void;
  onUploadComplete?: () => void;
}

const FORMATS = ['PDF', 'Text', 'Markdown'];

/**
 * Drop zone for a file. The dashboard does the upload and shows its progress,
 * so this hands the file over and closes the dialog straight away.
 */
export default function UploadArea({ onFilesSelected, onUploadComplete }: UploadAreaProps) {
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const accept = (list: FileList | null) => {
    if (!list || list.length === 0) return;
    onFilesSelected?.(Array.from(list));
    onUploadComplete?.();
  };

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label="Choose a file to upload"
      onClick={() => fileInputRef.current?.click()}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          fileInputRef.current?.click();
        }
      }}
      onDragEnter={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        if (!isDragging) setIsDragging(true);
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        setIsDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        accept(e.dataTransfer.files);
      }}
      className={`flex cursor-pointer flex-col items-center rounded-[1.5rem] border-2 border-dashed px-6 py-12 text-center transition-colors ${
        isDragging ? 'border-sky bg-sky-soft' : 'border-line bg-paper hover:border-sky/60'
      }`}
    >
      <motion.span
        className="flex h-14 w-14 items-center justify-center rounded-2xl bg-sky text-on-sky"
        animate={isDragging ? { y: -6, rotate: -6, scale: 1.08 } : { y: 0, rotate: 0, scale: 1 }}
        transition={bouncy}
      >
        <FileUp className="h-6 w-6" aria-hidden="true" />
      </motion.span>
      <p className="mt-4 text-lg text-ink">{isDragging ? 'Let go to add it' : 'Drop a file here or click to choose one'}</p>
      <div className="mt-3 flex gap-2">
        {FORMATS.map((f) => (
          <span key={f} className="rounded-full bg-raised px-3 py-1 text-xs text-ink-soft">
            {f}
          </span>
        ))}
      </div>
      <p className="mt-3 text-sm text-ink-faint">Up to 4 MB</p>
      <input
        type="file"
        ref={fileInputRef}
        onChange={(e) => accept(e.target.files)}
        onClick={(e) => e.stopPropagation()}
        className="hidden"
        accept=".pdf,.txt,.md"
      />
    </div>
  );
}
