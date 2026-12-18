'use client';

import React, { useState, useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { BookOpen, Network, Layers, CircleHelp, Puzzle } from 'lucide-react';
import TextContent from './content/text-content';
import DefaultDisplay from './default-display';
import FlipCardContent from './content/flip-card-content';
import QuizContent from './content/quiz-content';
import MiniGameContent from './content/mini-game-content';
import MindmapContent from './content/mindmap-content';
import { Spinner } from '../dashboard/redirect';
import type { ContentData } from '@/app/lib/api-types';
import type { ExplainMode } from '@/app/lib/explain';
import { spring, swap } from '../motion';

interface MainDisplayProps {
  isLoading?: boolean;
  contentData?: ContentData | null;
  onUpload?: () => void;
  onContentTypeRequest?: (type: string) => void;
  onQuizComplete?: (score: number, total: number) => void;
  /** One quiz or game answer, with how long it took. Feeds the focus model. */
  onAnswer?: (correct: boolean, ms: number) => void;
  onSectionDone?: () => void;
  onExplain?: (mode: ExplainMode, passage: string) => void;
}

const CONTENT_TABS = [
  { type: 'text', label: 'Reading', icon: BookOpen, waiting: 'Opening the section' },
  { type: 'flipcard', label: 'Flashcards', icon: Layers, waiting: 'Making your flashcards' },
  { type: 'quiz', label: 'Quiz', icon: CircleHelp, waiting: 'Writing your quiz questions' },
  { type: 'mindmap', label: 'Mind Map', icon: Network, waiting: 'Drawing the mind map' },
  { type: 'mini-game', label: 'Game', icon: Puzzle, waiting: 'Setting up a matching game' },
];

function Waiting({ message }: { message: string }) {
  return (
    <div className="flex h-full min-h-[50vh] w-full flex-col items-center justify-center gap-5">
      <Spinner label={message} />
      <p className="text-base text-ink-soft">{message}</p>
      <div className="mt-2 w-full max-w-md space-y-2.5" aria-hidden="true">
        <div className="sp-shimmer h-3 w-full rounded-full" />
        <div className="sp-shimmer h-3 w-5/6 rounded-full" />
        <div className="sp-shimmer h-3 w-2/3 rounded-full" />
      </div>
    </div>
  );
}

export default function MainDisplay({
  isLoading = false,
  contentData = null,
  onUpload,
  onContentTypeRequest,
  onQuizComplete,
  onAnswer,
  onSectionDone,
  onExplain,
}: MainDisplayProps) {
  const [activeTab, setActiveTab] = useState<string>('text');

  useEffect(() => {
    if (contentData?.type) setActiveTab(contentData.type);
  }, [contentData]);

  const handleTabClick = (type: string) => {
    setActiveTab(type);
    onContentTypeRequest?.(type);
  };

  const renderContent = () => {
    if (!contentData) return <DefaultDisplay onUpload={onUpload} />;
    switch (contentData.type) {
      case 'text':
        return <TextContent data={contentData.data} onSectionDone={onSectionDone} onExplain={onExplain} />;
      case 'flipcard':
        return <FlipCardContent data={contentData.data} />;
      case 'mindmap':
        return <MindmapContent data={contentData.data} />;
      case 'quiz':
        return <QuizContent data={contentData.data} onQuizComplete={onQuizComplete} onAnswer={onAnswer} />;
      case 'mini-game':
        return <MiniGameContent data={contentData.data} onAnswer={onAnswer} />;
    }
  };

  const waitingMessage = contentData
    ? CONTENT_TABS.find((t) => t.type === activeTab)?.waiting ?? 'Working on it'
    : 'Reading your material and building a study path';

  // Each piece of content gets its own key, so a fresh quiz animates in even
  // when the previous view was also a quiz.
  const contentKey = isLoading
    ? `loading-${activeTab}`
    : contentData
    ? `${contentData.type}-${'title' in contentData.data ? contentData.data.title : ''}`
    : 'empty';

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {contentData && (
        <nav className="flex justify-center px-4 pt-5" aria-label="Study modes">
          <div className="flex max-w-full gap-1 overflow-x-auto rounded-full border border-line bg-surface p-1 shadow-[var(--shadow-soft)]">
            {CONTENT_TABS.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.type;
              return (
                <button
                  key={tab.type}
                  onClick={() => handleTabClick(tab.type)}
                  aria-pressed={isActive}
                  className={`relative flex flex-shrink-0 items-center gap-2 rounded-full px-4 py-2 text-[0.95rem] transition-colors ${
                    isActive ? 'text-paper' : 'text-ink-soft hover:text-ink'
                  }`}
                >
                  {isActive && (
                    <motion.span layoutId="sp-tab-pill" className="absolute inset-0 rounded-full bg-ink" transition={spring} />
                  )}
                  <Icon className="relative h-4 w-4" aria-hidden="true" />
                  <span className="relative">{tab.label}</span>
                </button>
              );
            })}
          </div>
        </nav>
      )}

      <div className="relative min-h-0 flex-1 overflow-y-auto" data-reading-scroll>
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={contentKey} className="flex min-h-full w-full justify-center px-4 pb-28 pt-6 sm:px-8" {...swap}>
            {isLoading ? <Waiting message={waitingMessage} /> : renderContent()}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}
