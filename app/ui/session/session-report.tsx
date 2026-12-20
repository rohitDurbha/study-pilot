'use client';

import React from 'react';
import { motion } from 'framer-motion';
import { Clock, Brain, Coffee, ArrowRightLeft, X } from 'lucide-react';
import type { SessionSummary } from '@/app/lib/session-recorder';
import { describeReport, type TimelineView } from '@/app/lib/session-report';
import { spring } from '../motion';

interface SessionReportProps {
  report: SessionSummary;
  /** The focus timeline, drawn when the session has enough readings. */
  timeline?: TimelineView | null;
  onClose: () => void;
}

function markerClass(helped: boolean | null): string {
  if (helped === true) return 'fill-mint';
  if (helped === false) return 'fill-ink-faint';
  return 'fill-surface stroke-ink-faint';
}

function FocusTimelineChart({ view }: { view: TimelineView }) {
  const mid = view.height / 2;
  return (
    <section className="mt-6" aria-label="Focus over the session">
      <h3 className="text-sm text-ink-soft">Focus over the session</h3>
      <svg
        viewBox={`0 0 ${view.width} ${view.height}`}
        className="mt-3 block h-auto w-full overflow-visible"
        role="img"
        aria-label={`Focus timeline. ${view.summary}`}
      >
        {view.away.map((band, i) => (
          <rect key={`a${i}`} x={band.x} y={0} width={band.width} height={view.height} rx={3} className="fill-raised">
            <title>{band.label}</title>
          </rect>
        ))}
        <line x1={0} x2={view.width} y1={mid} y2={mid} className="stroke-line" strokeWidth={1} strokeDasharray="3 4" />
        <path d={view.path} fill="none" className="stroke-sky" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {view.markers.map((m, i) => (
          <g key={`m${i}`}>
            <circle cx={m.x} cy={m.y} r={9} fill="transparent">
              <title>{m.detail}</title>
            </circle>
            <circle cx={m.x} cy={m.y} r={4.5} strokeWidth={2} className={`${markerClass(m.helped)} pointer-events-none`} style={m.helped === null ? undefined : { stroke: 'var(--surface)' }} />
          </g>
        ))}
      </svg>
      <div className="mt-1 flex justify-between text-xs text-ink-faint">
        <span>Start</span>
        <span>{view.endLabel}</span>
      </div>
      {(view.markers.length > 0 || view.away.length > 0) && (
        <ul className="mt-3 space-y-1.5 text-xs text-ink-soft">
          {view.markers.map((m, i) => (
            <li key={`l${i}`} className="flex items-center gap-2">
              <svg viewBox="0 0 12 12" className="h-3 w-3 flex-shrink-0" aria-hidden="true">
                <circle cx={6} cy={6} r={4} strokeWidth={1.5} className={markerClass(m.helped)} />
              </svg>
              <span>{m.detail}{m.helped ? ', brought focus back' : ''}</span>
            </li>
          ))}
          {view.away.length > 0 && (
            <li className="flex items-center gap-2">
              <span className="h-3 w-3 flex-shrink-0 rounded-sm bg-raised" aria-hidden="true" />
              <span>Time away from the page</span>
            </li>
          )}
        </ul>
      )}
      <p className="mt-3 text-sm text-ink">{view.summary}</p>
    </section>
  );
}

export default function SessionReport({ report, timeline, onClose }: SessionReportProps) {
  const view = describeReport(report);
  const tiles = [
    { icon: Clock, value: view.duration, label: 'Studied', tint: 'bg-sky-soft text-sky-ink' },
    { icon: Brain, value: view.focusedShare, label: 'Time on the page', tint: 'bg-mint-soft text-mint' },
    { icon: Coffee, value: view.distractions, label: 'Breaks and drifts', tint: 'bg-sun-soft text-ink' },
    { icon: ArrowRightLeft, value: view.switches, label: 'Study modes tried', tint: 'bg-coral-soft text-coral' },
  ];

  return (
    <motion.div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-ink/40 p-4 backdrop-blur-[2px]"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={onClose}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-labelledby="sp-session-report-title"
        className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-[1.75rem] border border-line bg-surface p-6 text-ink shadow-[var(--shadow-lift)]"
        initial={{ y: 24, scale: 0.97, opacity: 0 }}
        animate={{ y: 0, scale: 1, opacity: 1 }}
        exit={{ y: 16, scale: 0.98, opacity: 0 }}
        transition={spring}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 id="sp-session-report-title" className="text-xl">Session report</h2>
          <button onClick={onClose} aria-label="Close the session report" className="rounded-full p-1.5 text-ink-faint hover:bg-raised hover:text-ink">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-3 min-[400px]:grid-cols-2">
          {tiles.map(({ icon: Icon, value, label, tint }) => (
            <div key={label} className="flex items-center gap-3 rounded-2xl border border-line bg-paper p-3.5">
              <span className={`flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl ${tint}`}>
                <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="text-base leading-tight">{value}</p>
                <p className="text-xs text-ink-soft">{label}</p>
              </div>
            </div>
          ))}
        </div>

        {view.modes.length > 0 && (
          <section className="mt-6" aria-label="Focus by study mode">
            <h3 className="text-sm text-ink-soft">Focus by study mode</h3>
            <ul className="mt-3 space-y-2.5">
              {view.modes.map((mode) => (
                <li key={mode.label} className="flex items-center gap-3">
                  <span className="w-24 text-sm">{mode.label}</span>
                  <span className="h-2 flex-1 overflow-hidden rounded-full bg-raised">
                    <motion.span
                      className="block h-full rounded-full bg-sky"
                      initial={{ width: 0 }}
                      animate={{ width: `${Math.min(Math.max(mode.focus, 0), 100)}%` }}
                      transition={spring}
                    />
                  </span>
                  <span className="w-10 text-right text-sm">{mode.focus}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {timeline && <FocusTimelineChart view={timeline} />}

        <p className="mt-6 rounded-2xl bg-sky-soft p-4 text-sm text-sky-ink">{view.insight}</p>

        <button onClick={onClose} className="mt-6 w-full rounded-2xl bg-sky px-4 py-3 text-base text-on-sky">
          Keep studying
        </button>
      </motion.div>
    </motion.div>
  );
}
