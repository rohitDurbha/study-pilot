'use client';

import React, { useState, useRef, useEffect } from 'react';
import ReactMarkdown from 'react-markdown';
import { remarkPlugins, rehypePlugins } from '../../math-text';
import { markdownParts } from '../../markdown-parts';
import SectionVisuals from '../../visuals/section-visuals';
import KeyIdeasCard from './key-ideas';
import ExplainSelection from './explain-selection';
import type { ExplainMode } from '@/app/lib/explain';
import { mathForSpeech, normalizeMath } from '@/app/lib/math';
import { Volume2, VolumeX, Pause, Play, Loader2, Check } from 'lucide-react';
import { motion } from 'framer-motion';
import { BACKEND_API_URL, backendAssetUrl } from '@/app/lib/constants';
import type { TextData } from '@/app/lib/api-types';

interface TextContentProps {
  data: TextData;
  onSectionDone?: () => void;
  onExplain?: (mode: ExplainMode, passage: string) => void;
}

function cleanMarkdown(content: string, title?: string): string {
  if (!content) return '';
  let text = content
    .replace(/^```(?:markdown)?\s*/, '')
    .replace(/```$/, '')
    .trim();
  // Notes often open with a heading that repeats the section title shown above.
  // Some notes repeat it twice, once at each heading level.
  for (let first = text.match(/^#{1,3}\s+(.+)\n?/); first; first = text.match(/^#{1,3}\s+(.+)\n?/)) {
    if (!title || first[1].trim().toLowerCase() !== title.trim().toLowerCase()) break;
    text = text.slice(first[0].length).trimStart();
  }
  return normalizeMath(text);
}

function prepareForTTS(content: string): string {
  content = mathForSpeech(content);
  // Split by headings first — add a long pause after each heading
  const text = content
    // Tables are read row by row, without their ruler line
    .replace(/^\s*\|?[\s:|-]*-{3,}[\s:|-]*\|[\s:|-]*$/gm, '')
    .replace(/^\s*\|(.+)\|\s*$/gm, (_, row: string) => row.split('|').map((cell) => cell.trim()).filter(Boolean).join(', ') + '.')
    // Convert headings to spoken form with pauses
    .replace(/#{1,6}\s+(.*?)$/gm, '\n\n$1.\n\n')
    // Strip formatting
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/\*(.*?)\*/g, '$1')
    .replace(/`(.*?)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    // Convert bullet points to spoken sentences
    .replace(/^[-*+]\s+(.*?)$/gm, '$1.')
    // Convert numbered lists
    .replace(/^\d+\.\s+(.*?)$/gm, '$1.')
    // Strip blockquotes
    .replace(/^>\s/gm, '')
    // Strip horizontal rules
    .replace(/---+/g, '')
    // Ensure paragraphs have clear breaks (Edge TTS respects these)
    .replace(/\n{2,}/g, '\n\n');

  // Remove duplicate consecutive sentences
  const lines = text.split('\n');
  const processed: string[] = [];
  const seen = new Set<string>();

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      processed.push(''); // Keep empty lines as pauses
      continue;
    }
    const normalized = trimmed.toLowerCase().replace(/[.!?]+$/, '');
    if (!seen.has(normalized)) {
      seen.add(normalized);
      // Ensure each line ends with punctuation for natural pausing
      const withPunctuation = /[.!?]$/.test(trimmed) ? trimmed : trimmed + '.';
      processed.push(withPunctuation);
    }
  }

  // Join with double newlines for paragraph pauses
  return processed
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')  // Max 2 newlines (one pause)
    .replace(/\.{2,}/g, '.')      // No double periods
    .trim();
}

export default function TextContent({ data, onSectionDone, onExplain }: TextContentProps) {
  const [isLoading, setIsLoading] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [progress, setProgress] = useState(0);
  const readingRef = useRef<HTMLDivElement>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
    };
  }, []);

  const handleSpeak = async () => {
    if (isPlaying) return;

    setIsLoading(true);
    try {
      const text = prepareForTTS(data.content);
      const res = await fetch(`${BACKEND_API_URL}/api/tts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });

      if (!res.ok) throw new Error('TTS failed');
      const { url } = await res.json();

      const audio = new Audio(backendAssetUrl(url));
      audioRef.current = audio;

      audio.onplay = () => { setIsPlaying(true); setIsLoading(false); };
      audio.onpause = () => setIsPaused(true);
      audio.onended = () => { setIsPlaying(false); setIsPaused(false); setProgress(0); };
      audio.ontimeupdate = () => {
        if (audio.duration) {
          setProgress((audio.currentTime / audio.duration) * 100);
        }
      };

      await audio.play();
      setIsPaused(false);
    } catch (err) {
      console.error('TTS error:', err);
      // Fallback to Web Speech API
      const text = prepareForTTS(data.content);
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.rate = 0.95;
      utterance.onend = () => { setIsPlaying(false); setIsLoading(false); };
      window.speechSynthesis.speak(utterance);
      setIsPlaying(true);
      setIsLoading(false);
    }
  };

  const handlePause = () => {
    if (!audioRef.current) return;
    if (isPaused) {
      audioRef.current.play();
      setIsPaused(false);
    } else {
      audioRef.current.pause();
      setIsPaused(true);
    }
  };

  const handleStop = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current = null;
    }
    window.speechSynthesis.cancel();
    setIsPlaying(false);
    setIsPaused(false);
    setProgress(0);
    setIsLoading(false);
  };

  return (
    <div className="w-full max-w-[68ch]">
      <article className="rounded-[1.75rem] border border-line bg-surface px-6 py-8 shadow-[var(--shadow-soft)] sm:px-12 sm:py-11">
        {data.title && (
          <h1 className="text-[2rem] leading-tight tracking-tight text-ink sm:text-[2.4rem]">{data.title}</h1>
        )}

        {/* Read aloud */}
        <div className="mt-5 flex min-h-10 items-center gap-2">
          {!isPlaying && !isLoading ? (
            <motion.button
              whileTap={{ scale: 0.96 }}
              onClick={handleSpeak}
              className="flex items-center gap-2 rounded-full bg-sky-soft px-4 py-2 text-sm text-sky-ink transition-colors hover:bg-sky hover:text-on-sky"
            >
              <Volume2 className="h-4 w-4" />
              Read aloud
            </motion.button>
          ) : isLoading ? (
            <div className="flex items-center gap-2 rounded-full bg-raised px-4 py-2 text-sm text-ink-soft">
              <Loader2 className="h-4 w-4 animate-spin" />
              Preparing the audio
            </div>
          ) : (
            <>
              <button
                onClick={handlePause}
                className="flex items-center gap-2 rounded-full bg-sky px-4 py-2 text-sm text-on-sky"
              >
                {isPaused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
                {isPaused ? 'Resume' : 'Pause'}
              </button>
              <button
                onClick={handleStop}
                className="flex items-center gap-2 rounded-full bg-raised px-4 py-2 text-sm text-ink-soft hover:text-ink"
              >
                <VolumeX className="h-4 w-4" />
                Stop
              </button>
              <div className="ml-2 h-1.5 flex-1 overflow-hidden rounded-full bg-raised">
                <div className="h-full rounded-full bg-sky transition-[width] duration-200" style={{ width: `${progress}%` }} />
              </div>
            </>
          )}
        </div>

        {onExplain && <ExplainSelection within={readingRef} onExplain={onExplain} />}
        <div ref={readingRef}>
        <KeyIdeasCard ideas={data.key_ideas} />

        <div
          className="
            prose mt-8 max-w-none text-ink
            prose-headings:font-normal prose-headings:tracking-tight prose-headings:text-ink
            prose-h2:mb-3 prose-h2:mt-10 prose-h2:text-[1.45rem]
            prose-h3:mb-2 prose-h3:mt-8 prose-h3:text-[1.2rem]
            prose-p:text-[1.05rem] prose-p:leading-[1.8] prose-p:text-ink
            prose-li:text-[1.05rem] prose-li:leading-[1.75] prose-li:text-ink prose-li:marker:text-sky
            prose-strong:font-normal prose-strong:text-ink
            prose-a:text-sky-ink prose-a:underline-offset-4
            prose-code:rounded-md prose-code:bg-raised prose-code:px-1.5 prose-code:py-0.5 prose-code:font-normal prose-code:text-ink prose-code:before:content-none prose-code:after:content-none
            prose-pre:rounded-2xl prose-pre:bg-raised prose-pre:text-ink
            prose-blockquote:rounded-r-2xl prose-blockquote:border-l-4 prose-blockquote:border-sun prose-blockquote:bg-sun-soft prose-blockquote:px-5 prose-blockquote:py-3 prose-blockquote:not-italic prose-blockquote:text-ink
            prose-hr:border-line
            prose-th:font-normal prose-th:text-ink-soft prose-td:text-ink prose-tr:border-line prose-thead:border-line
          "
        >
          <ReactMarkdown
            remarkPlugins={remarkPlugins}
            rehypePlugins={rehypePlugins}
            components={{ ...markdownParts, strong: ({ children }) => <strong className="sp-mark">{children}</strong> }}
          >
            {cleanMarkdown(data.content, data.title)}
          </ReactMarkdown>
        </div>

        <SectionVisuals visuals={data.visuals} />
        </div>

        {onSectionDone && (
          <div className="mt-12 flex flex-col items-center gap-3 border-t border-line pt-8 text-center">
            <p className="text-ink-soft">Finished reading? Mark it done and pick your next step.</p>
            <motion.button
              onClick={onSectionDone}
              whileHover={{ y: -2 }}
              whileTap={{ scale: 0.97 }}
              className="flex items-center gap-2 rounded-2xl bg-mint px-6 py-3 text-base text-on-sky shadow-[0_12px_26px_-14px_var(--mint)]"
            >
              <Check className="h-[18px] w-[18px]" strokeWidth={3} />
              Done with this section
            </motion.button>
          </div>
        )}
      </article>
    </div>
  );
}
