'use client';

import { FileText, Sun, Moon, Pencil, Check, X, Plus, Trash2, Flag, Bell, GraduationCap } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import SectionProgressList, { SectionInfo } from './section-progress';
import KnowledgeGraphMini from './knowledge-graph-mini';
import { BACKEND_API_URL } from '@/app/lib/constants';
import type { KnowledgeGraph } from '@/app/lib/api-types';
import { AUDIENCES, DEFAULT_AUDIENCE, toAudience, type Audience } from '@/app/lib/study-kinds';
import { spring } from '../motion';

export interface SavedSource {
  id: string;
  filename: string;
  isActive: boolean;
}

interface SidebarProps {
  onAddClick?: () => void;
  sources?: SavedSource[];
  onSourceClick?: (id: string) => void;
  onSourceRenamed?: (id: string, newName: string) => void;
  onSourceDelete?: (id: string) => void;
  sections?: SectionInfo[];
  currentSectionId?: string | null;
  onSectionClick?: (sectionId: string) => void;
  knowledgeGraph?: KnowledgeGraph | null;
  /** Shown while a study session runs. */
  onEndSession?: () => void;
  endingSession?: boolean;
  /** Reminders when the student leaves for another tab or app. */
  remindersOn?: boolean;
  onRemindersChange?: (on: boolean) => void;
  /** Who new study material is written for. */
  audience?: Audience;
  onAudienceChange?: (audience: Audience) => void;
}

function Wordmark() {
  return (
    <div className="flex items-center gap-2.5">
      <svg viewBox="0 0 32 32" className="h-8 w-8" aria-hidden="true">
        <rect width="32" height="32" rx="10" fill="var(--sky)" />
        <path d="M8 21 C 12 21, 13 11, 17 11 S 22 17, 25 11" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" />
        <circle cx="25" cy="11" r="3" fill="var(--sun)" />
      </svg>
      <span className="text-xl tracking-tight text-ink">StudyPilot</span>
    </div>
  );
}

function ThemeToggle() {
  const [isDark, setIsDark] = useState(false);

  useEffect(() => {
    setIsDark(document.documentElement.classList.contains('dark'));
  }, []);

  const toggle = () => {
    const next = !document.documentElement.classList.contains('dark');
    document.documentElement.classList.toggle('dark', next);
    setIsDark(next);
    try {
      localStorage.setItem('sp-theme', next ? 'dark' : 'light');
    } catch {
      /* Storage can be unavailable, and the toggle still works for this visit. */
    }
  };

  return (
    <button
      onClick={toggle}
      aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
      className="relative flex h-9 w-9 items-center justify-center overflow-hidden rounded-full text-ink-soft transition-colors hover:bg-raised hover:text-ink"
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={isDark ? 'sun' : 'moon'}
          initial={{ y: 14, opacity: 0, rotate: -40 }}
          animate={{ y: 0, opacity: 1, rotate: 0 }}
          exit={{ y: -14, opacity: 0, rotate: 40 }}
          transition={{ duration: 0.22 }}
        >
          {isDark ? <Sun className="h-[18px] w-[18px]" /> : <Moon className="h-[18px] w-[18px]" />}
        </motion.span>
      </AnimatePresence>
    </button>
  );
}

export default function Sidebar({
  onAddClick,
  sources = [],
  onSourceClick,
  onSourceRenamed,
  onSourceDelete,
  sections = [],
  currentSectionId,
  onSectionClick,
  knowledgeGraph,
  onEndSession,
  endingSession = false,
  remindersOn = true,
  onRemindersChange,
  audience = DEFAULT_AUDIENCE,
  onAudienceChange,
}: SidebarProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const startRename = (source: SavedSource) => {
    setEditingId(source.id);
    setEditName(source.filename.replace(/\.[^.]+$/, ''));
  };

  const confirmRename = async (id: string) => {
    if (!editName.trim()) {
      setEditingId(null);
      return;
    }
    try {
      await fetch(`${BACKEND_API_URL}/api/documents/${id}/rename`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: editName.trim() }),
      });
      onSourceRenamed?.(id, editName.trim());
    } catch { /* The old name stays when the rename does not reach the server. */ }
    setEditingId(null);
  };

  return (
    <aside className="flex h-full w-full flex-col overflow-y-auto bg-surface px-5 pb-6 pt-5">
      <div className="flex items-center justify-between">
        <Wordmark />
        <ThemeToggle />
      </div>

      <motion.button
        onClick={onAddClick}
        whileHover={{ y: -1 }}
        whileTap={{ scale: 0.97 }}
        transition={spring}
        className="mt-6 flex w-full items-center justify-center gap-2 rounded-2xl bg-sky px-4 py-3 text-base text-on-sky shadow-[0_10px_24px_-12px_var(--sky)]"
      >
        <Plus className="h-[18px] w-[18px]" strokeWidth={2.5} />
        Add material
      </motion.button>

      {onEndSession && (
        <button
          onClick={onEndSession}
          disabled={endingSession}
          className="mt-2 flex w-full items-center justify-center gap-2 rounded-2xl border border-line px-4 py-2.5 text-sm text-ink-soft transition-colors hover:bg-raised hover:text-ink disabled:opacity-60"
        >
          <Flag className="h-4 w-4" aria-hidden="true" />
          {endingSession ? 'Ending session...' : 'End session'}
        </button>
      )}

      {onRemindersChange && (
        <label className="mt-2 flex cursor-pointer items-center justify-between gap-3 rounded-2xl px-4 py-2 text-sm text-ink-soft hover:bg-raised">
          <span className="flex items-center gap-2">
            <Bell className="h-4 w-4" aria-hidden="true" />
            Remind me to come back
          </span>
          <input
            type="checkbox"
            role="switch"
            checked={remindersOn}
            aria-checked={remindersOn}
            onChange={(e) => onRemindersChange(e.target.checked)}
            className="peer sr-only"
          />
          <span
            aria-hidden="true"
            className="relative h-5 w-9 flex-shrink-0 rounded-full bg-line transition-colors peer-checked:bg-sky peer-focus-visible:ring-2 peer-focus-visible:ring-sky after:absolute after:left-0.5 after:top-0.5 after:h-4 after:w-4 after:rounded-full after:bg-surface after:transition-transform peer-checked:after:translate-x-4"
          />
        </label>
      )}

      {onAudienceChange && (
        <div className="mt-1 px-4 py-2 text-sm text-ink-soft">
          <label className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-2 whitespace-nowrap">
              <GraduationCap className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
              Write for
            </span>
            <select
              value={audience}
              onChange={(e) => onAudienceChange(toAudience(e.target.value))}
              aria-describedby="sp-audience-note"
              className="min-w-0 rounded-xl border border-line bg-surface px-2 py-1.5 text-sm text-ink focus:border-sky focus:outline-none"
            >
              {AUDIENCES.map((a) => (
                <option key={a.value} value={a.value}>{a.label}</option>
              ))}
            </select>
          </label>
          <p id="sp-audience-note" className="mt-1 text-xs text-ink-faint">Used for new uploads, study tools and answers.</p>
        </div>
      )}

      {sources.length > 0 && (
        <section className="mt-7" aria-label="Your materials">
          <h3 className="text-base text-ink">Your materials</h3>
          <ul className="mt-2 space-y-0.5">
            {sources.map((source) => (
              <li key={source.id} className="group">
                {editingId === source.id ? (
                  <div className="flex items-center gap-1 rounded-xl bg-raised px-2 py-1.5">
                    <input
                      autoFocus
                      aria-label="New name"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') confirmRename(source.id);
                        if (e.key === 'Escape') setEditingId(null);
                      }}
                      className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-2 py-1 text-sm text-ink focus:border-sky focus:outline-none"
                    />
                    <button onClick={() => confirmRename(source.id)} aria-label="Save name" className="rounded-md p-1 text-mint hover:bg-surface">
                      <Check className="h-4 w-4" />
                    </button>
                    <button onClick={() => setEditingId(null)} aria-label="Cancel rename" className="rounded-md p-1 text-ink-faint hover:bg-surface">
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                ) : confirmId === source.id ? (
                  <div className="flex items-center gap-2 rounded-xl bg-coral-soft px-2.5 py-2 text-sm text-ink">
                    <span className="min-w-0 flex-1 truncate">Delete {source.filename.replace(/\.[^.]+$/, '')}?</span>
                    <button
                      onClick={() => {
                        setConfirmId(null);
                        onSourceDelete?.(source.id);
                      }}
                      className="rounded-full bg-coral px-3 py-1 text-xs text-on-sky"
                    >
                      Delete
                    </button>
                    <button onClick={() => setConfirmId(null)} className="rounded-full px-2 py-1 text-xs text-ink-soft hover:text-ink">
                      Keep
                    </button>
                  </div>
                ) : (
                  <div
                    className={`relative flex items-center gap-1 rounded-xl px-2.5 py-2 text-sm transition-colors ${
                      source.isActive ? 'text-ink' : 'text-ink-soft hover:bg-raised/70 hover:text-ink'
                    }`}
                  >
                    {source.isActive && (
                      <motion.span layoutId="sp-active-source" className="absolute inset-0 rounded-xl bg-raised" transition={spring} />
                    )}
                    <button
                      onClick={() => onSourceClick?.(source.id)}
                      className="relative mr-1 flex min-w-0 flex-1 items-center gap-2.5 text-left"
                    >
                      <FileText className={`h-4 w-4 flex-shrink-0 ${source.isActive ? 'text-sky' : 'text-ink-faint'}`} />
                      <span className="truncate">{source.filename.replace(/\.[^.]+$/, '')}</span>
                    </button>
                    <button
                      onClick={() => startRename(source)}
                      aria-label={`Rename ${source.filename}`}
                      className="relative flex-shrink-0 rounded-md p-1 text-ink-faint opacity-0 transition-opacity hover:text-ink focus-visible:opacity-100 group-hover:opacity-100"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    {onSourceDelete && (
                      <button
                        onClick={() => setConfirmId(source.id)}
                        aria-label={`Delete ${source.filename}`}
                        className="relative flex-shrink-0 rounded-md p-1 text-ink-faint opacity-0 transition-opacity hover:text-coral focus-visible:opacity-100 group-hover:opacity-100"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {sections.length > 0 && onSectionClick && (
        <SectionProgressList sections={sections} currentSectionId={currentSectionId} onSectionClick={onSectionClick} />
      )}

      {knowledgeGraph?.concepts && sections.length > 0 && (
        <KnowledgeGraphMini
          // A new document starts with no concept picked.
          key={sections[0].id}
          concepts={knowledgeGraph.concepts}
          sections={sections}
          onSectionClick={onSectionClick}
        />
      )}

      {sources.length === 0 && sections.length === 0 && (
        <div className="mt-8 rounded-2xl border border-dashed border-line p-5 text-sm text-ink-soft">
          Your notes, PDFs and study path will show up here once you add something.
        </div>
      )}
    </aside>
  );
}
