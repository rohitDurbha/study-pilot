'use client';

import React, { useState, useRef, useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowUp, BookOpen, Zap, MessageCircle, Minus, Maximize2, Minimize2, ChevronDown } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import { remarkPlugins, rehypePlugins } from '../math-text';
import { markdownParts } from '../markdown-parts';
import { normalizeMath } from '@/app/lib/math';
import { chatWithAgent, getChatHistory, AgentContext, ChatSource } from '@/app/services/agentService';
import { BackendError } from '@/app/services/backend-error';
import { CHAT_MESSAGE_MAX_CHARS } from '@/app/lib/constants';
import { spring } from '../motion';

interface Message {
  role: 'user' | 'assistant';
  content: string;
  sources?: ChatSource[];
  pipeline?: 'rag' | 'full_context';
}

interface AgentChatProps {
  context: AgentContext;
  sessionId: string | null;
  isVisible: boolean;
  onCommand?: (command: string) => void;
  onScrollToSection?: (sectionId: string) => void;
  /** Distance from the right edge, so the chat clears the focus panel. */
  rightOffset?: number;
  /** A question asked from outside the chat. A new id opens the chat and sends it. */
  request?: { id: number; message: string } | null;
}

/** Answer text with numbered citation badges that preview and open their source. */
function CitationText({
  content,
  sources,
  onNavigate,
}: {
  content: string;
  sources: ChatSource[];
  onNavigate?: (sectionId: string) => void;
}) {
  const [tooltip, setTooltip] = useState<{ idx: number; x: number; y: number } | null>(null);

  const withBadges = (node: React.ReactNode): React.ReactNode => {
    if (typeof node !== 'string') return node;
    const parts = node.split(/(\[\d+\])/g);
    if (parts.length === 1) return node;
    return parts.map((part, pi) => {
      const match = part.match(/^\[(\d+)\]$/);
      const source = match ? sources[parseInt(match[1]) - 1] : undefined;
      if (!match || !source) return part;
      const idx = parseInt(match[1]) - 1;
      return (
        <button
          key={pi}
          type="button"
          aria-label={`Source ${match[1]}, ${source.section_title}`}
          onMouseEnter={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            setTooltip({ idx, x: rect.left, y: rect.top });
          }}
          onMouseLeave={() => setTooltip(null)}
          onClick={() => onNavigate?.(source.section_id)}
          className="mx-0.5 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-mint-soft px-1 align-middle text-[10px] text-ink transition-transform hover:scale-110"
        >
          {match[1]}
        </button>
      );
    });
  };

  return (
    <>
      <ReactMarkdown
        remarkPlugins={remarkPlugins}
        rehypePlugins={rehypePlugins}
        components={{
          p: ({ children }) => <p>{Array.isArray(children) ? children.map(withBadges) : withBadges(children)}</p>,
        }}
      >
        {normalizeMath(content)}
      </ReactMarkdown>
      {tooltip && sources[tooltip.idx] && (
        <div
          className="pointer-events-none fixed z-[100] w-72 -translate-y-full rounded-2xl border border-line bg-surface p-3 shadow-[var(--shadow-lift)]"
          style={{ left: Math.min(tooltip.x, window.innerWidth - 300), top: tooltip.y - 8 }}
        >
          <p className="truncate text-sm text-ink">{sources[tooltip.idx].section_title}</p>
          <p className="mt-1 line-clamp-4 text-xs leading-relaxed text-ink-soft">{sources[tooltip.idx].text}</p>
          <p className="mt-2 text-[11px] text-ink-faint">{Math.round(sources[tooltip.idx].score * 100)}% match. Click to open the section.</p>
        </div>
      )}
    </>
  );
}

const QUICK = [
  { label: 'Quiz me', cmd: 'quiz' },
  { label: 'Flashcards', cmd: 'flipcard' },
  { label: 'Mind map', cmd: 'mindmap' },
  { label: 'Next section', cmd: 'next_section' },
];

export default function AgentChat({ context, sessionId, isVisible, onCommand, onScrollToSection, rightOffset = 20, request = null }: AgentChatProps) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [isLarge, setIsLarge] = useState(false);
  const [pipeline, setPipeline] = useState<'rag' | 'full_context'>('rag');
  const [expandedSources, setExpandedSources] = useState<number | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const hasLoadedHistory = useRef(false);

  useEffect(() => {
    if (!sessionId || hasLoadedHistory.current) return;
    hasLoadedHistory.current = true;
    getChatHistory(sessionId)
      .then((res) => {
        if (res.messages && res.messages.length > 0) setMessages(res.messages);
      })
      .catch(() => {});
  }, [sessionId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading]);

  const ask = async (userMessage: string, mode: 'rag' | 'full_context') => {
    setMessages((prev) => [...prev, { role: 'user', content: userMessage }]);
    setIsLoading(true);
    try {
      const result = await chatWithAgent(userMessage, sessionId, context, mode);
      setMessages((prev) => [...prev, { role: 'assistant', content: result.response, sources: result.sources, pipeline: mode }]);
    } catch (err) {
      const content = err instanceof BackendError ? err.message : 'The assistant could not answer just now. Please send the question again.';
      setMessages((prev) => [...prev, { role: 'assistant', content }]);
    } finally {
      setIsLoading(false);
    }
  };

  const lastRequest = useRef(0);
  useEffect(() => {
    if (!request || request.id === lastRequest.current || isLoading) return;
    lastRequest.current = request.id;
    setIsOpen(true);
    // Explaining needs more than the retrieved passages, so it reads the whole section.
    void ask(request.message, 'full_context');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- ask reads the latest context when it runs
  }, [request, isLoading]);

  if (!isVisible) return null;

  const say = (user: string, assistant: string) =>
    setMessages((prev) => [...prev, { role: 'user', content: user }, { role: 'assistant', content: assistant }]);

  const handleSend = async () => {
    if (!input.trim() || isLoading) return;
    const userMessage = input.trim();
    setInput('');

    // Short commands switch the study mode without a model call.
    const commands: [RegExp, string, string][] = [
      [/^(quiz|test)\s*me/i, 'quiz', 'Making a quiz for you.'],
      [/^(flash\s*cards?|show\s*cards)/i, 'flipcard', 'Making flashcards.'],
      [/^(next\s*section|move\s*on|continue)/i, 'next_section', 'Moving to the next section.'],
      [/^(mind\s*map|visual)/i, 'mindmap', 'Drawing a mind map.'],
      [/^(game|play)/i, 'mini-game', 'Setting up a matching game.'],
      [/^(read\s*aloud|speak|audio)/i, 'read_aloud', 'Use Read aloud at the top of the reading view.'],
    ];
    for (const [pattern, cmd, reply] of commands) {
      if (pattern.test(userMessage)) {
        say(userMessage, reply);
        onCommand?.(cmd);
        return;
      }
    }

    await ask(userMessage, pipeline);
  };

  const width = isLarge ? 640 : 440;
  const height = isLarge ? 760 : 600;

  return (
    <div className="fixed bottom-5 z-[60] flex flex-col items-end" style={{ right: rightOffset }}>
      <AnimatePresence mode="popLayout" initial={false}>
        {isOpen ? (
          <motion.section
            key="panel"
            aria-label="Study Assistant"
            className="flex max-h-[calc(100vh-2.5rem)] max-w-[calc(100vw-2.5rem)] origin-bottom-right flex-col overflow-hidden rounded-[1.75rem] border border-line bg-surface shadow-[var(--shadow-lift)]"
            style={{ width, height }}
            initial={{ opacity: 0, scale: 0.85, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0, width, height }}
            exit={{ opacity: 0, scale: 0.9, y: 16 }}
            transition={spring}
          >
            <header className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-sky text-on-sky">
                  <MessageCircle className="h-4 w-4" />
                </span>
                <span className="text-ink">Study Assistant</span>
              </div>
              <div className="flex items-center gap-1">
                <button onClick={() => setIsLarge(!isLarge)} aria-label={isLarge ? 'Make smaller' : 'Make larger'} className="rounded-full p-2 text-ink-soft hover:bg-raised hover:text-ink">
                  {isLarge ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
                </button>
                <button onClick={() => setIsOpen(false)} aria-label="Minimise assistant" className="rounded-full p-2 text-ink-soft hover:bg-raised hover:text-ink">
                  <Minus className="h-4 w-4" />
                </button>
              </div>
            </header>

            <div className="flex justify-center border-b border-line px-4 py-2.5">
              <div className="inline-flex rounded-full bg-raised p-1">
                {[
                  { id: 'rag' as const, label: 'From my notes', icon: BookOpen, hint: 'Finds the exact passages in your document and cites them' },
                  { id: 'full_context' as const, label: 'Quick answer', icon: Zap, hint: 'Answers straight from the language model' },
                ].map((p) => (
                  <button
                    key={p.id}
                    onClick={() => setPipeline(p.id)}
                    title={p.hint}
                    aria-pressed={pipeline === p.id}
                    className={`relative flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs transition-colors ${pipeline === p.id ? 'text-ink' : 'text-ink-soft hover:text-ink'}`}
                  >
                    {pipeline === p.id && <motion.span layoutId="sp-chat-mode" className="absolute inset-0 rounded-full bg-surface shadow-[var(--shadow-soft)]" transition={spring} />}
                    <p.icon className="relative h-3.5 w-3.5" />
                    <span className="relative">{p.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5">
              {messages.length === 0 && (
                <div className="mt-6 text-center">
                  <p className="text-lg text-ink">Ask anything about this material</p>
                  <p className="mx-auto mt-1 max-w-xs text-sm text-ink-soft">
                    {pipeline === 'rag'
                      ? 'Answers come from your document, with numbered links back to the sections they used.'
                      : 'Answers come straight from the model, which is quicker but does not cite your notes.'}
                  </p>
                </div>
              )}

              {messages.map((msg, i) => (
                <motion.div key={i} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }}>
                  <div className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                    <div
                      className={`max-w-[85%] rounded-[1.25rem] px-4 py-2.5 text-[0.95rem] leading-relaxed ${
                        msg.role === 'user' ? 'whitespace-pre-line rounded-br-md bg-sky text-on-sky' : 'rounded-bl-md bg-raised text-ink'
                      }`}
                    >
                      {msg.role === 'assistant' ? (
                        <div className="prose prose-sm max-w-none text-ink prose-p:my-1.5 prose-p:text-ink prose-strong:font-normal prose-strong:text-ink prose-li:text-ink">
                          {msg.sources && msg.sources.length > 0 ? (
                            <CitationText content={msg.content} sources={msg.sources} onNavigate={onScrollToSection} />
                          ) : (
                            <ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} components={markdownParts}>
                              {normalizeMath(msg.content)}
                            </ReactMarkdown>
                          )}
                        </div>
                      ) : (
                        msg.content
                      )}
                    </div>
                  </div>

                  {msg.role === 'assistant' && msg.sources && msg.sources.length > 0 && (
                    <div className="mt-2">
                      <button
                        onClick={() => setExpandedSources(expandedSources === i ? null : i)}
                        className="flex items-center gap-1.5 text-xs text-ink-soft hover:text-ink"
                        aria-expanded={expandedSources === i}
                      >
                        {msg.sources.length} source{msg.sources.length > 1 ? 's' : ''} from your document
                        <motion.span animate={{ rotate: expandedSources === i ? 180 : 0 }}>
                          <ChevronDown className="h-3.5 w-3.5" />
                        </motion.span>
                      </button>
                      <AnimatePresence initial={false}>
                        {expandedSources === i && (
                          <motion.ul
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: 'auto', opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            className="mt-2 space-y-2 overflow-hidden"
                          >
                            {msg.sources.map((source, si) => (
                              <li key={si}>
                                <button
                                  onClick={() => onScrollToSection?.(source.section_id)}
                                  className="w-full rounded-2xl border border-line bg-surface p-3 text-left transition-colors hover:border-mint"
                                >
                                  <span className="flex items-center gap-2">
                                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-mint-soft text-[10px] text-ink">{si + 1}</span>
                                    <span className="flex-1 truncate text-sm text-ink">{source.section_title}</span>
                                    <span className="text-[11px] text-ink-faint">{Math.round(source.score * 100)}%</span>
                                  </span>
                                  <span className="mt-1 line-clamp-2 block pl-7 text-xs text-ink-soft">{source.text}</span>
                                </button>
                              </li>
                            ))}
                          </motion.ul>
                        )}
                      </AnimatePresence>
                    </div>
                  )}
                </motion.div>
              ))}

              {isLoading && (
                <div className="flex w-fit gap-1.5 rounded-[1.25rem] rounded-bl-md bg-raised px-4 py-3.5" aria-label="The assistant is writing">
                  {[0, 1, 2].map((d) => (
                    <motion.span
                      key={d}
                      className="h-2 w-2 rounded-full bg-ink-faint"
                      animate={{ y: [0, -5, 0] }}
                      transition={{ duration: 0.8, repeat: Infinity, delay: d * 0.12 }}
                    />
                  ))}
                </div>
              )}
              <div ref={messagesEndRef} />
            </div>

            <div className="border-t border-line p-3.5">
              <div className="mb-2.5 flex flex-wrap gap-1.5">
                {QUICK.map((chip) => (
                  <button
                    key={chip.cmd}
                    onClick={() => {
                      onCommand?.(chip.cmd);
                      say(chip.label, `Opening ${chip.label.toLowerCase()}.`);
                    }}
                    className="rounded-full border border-line px-3 py-1 text-xs text-ink-soft transition-colors hover:border-sky hover:bg-sky-soft hover:text-ink"
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2 rounded-2xl border-2 border-line bg-paper py-1 pl-4 pr-1 focus-within:border-sky">
                <input
                  type="text"
                  value={input}
                  maxLength={CHAT_MESSAGE_MAX_CHARS}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      handleSend();
                    }
                  }}
                  placeholder={pipeline === 'rag' ? 'Search your notes or ask a question' : 'Search or ask anything'}
                  aria-label="Message the study assistant"
                  className="min-w-0 flex-1 bg-transparent py-2 text-[0.95rem] text-ink placeholder:text-ink-faint focus:outline-none"
                  disabled={isLoading}
                />
                <motion.button
                  whileTap={{ scale: 0.9 }}
                  onClick={handleSend}
                  disabled={isLoading || !input.trim()}
                  aria-label="Send"
                  className="flex h-9 w-9 items-center justify-center rounded-xl bg-ink text-paper transition-opacity disabled:opacity-30"
                >
                  <ArrowUp className="h-4 w-4" />
                </motion.button>
              </div>
            </div>
          </motion.section>
        ) : (
          <motion.button
            key="launcher"
            onClick={() => setIsOpen(true)}
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.8 }}
            whileHover={{ y: -2 }}
            whileTap={{ scale: 0.96 }}
            transition={spring}
            title="Study Assistant"
            className="relative flex h-14 w-14 items-center justify-center rounded-full bg-ink text-paper shadow-[var(--shadow-lift)]"
          >
            <MessageCircle className="h-6 w-6" aria-hidden="true" />
            <span className="sr-only">Study Assistant</span>
            {messages.length > 0 && (
              <span className="absolute -right-1 -top-1 flex h-6 min-w-6 items-center justify-center rounded-full bg-sun px-1.5 text-xs text-ink">
                {messages.length}
              </span>
            )}
          </motion.button>
        )}
      </AnimatePresence>
    </div>
  );
}
