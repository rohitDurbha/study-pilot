'use client';

import React from 'react';
import dynamic from 'next/dynamic';
import type { SectionVisual } from '@/app/lib/api-types';
import Diagram from './diagram';

const DataChart = dynamic(() => import('./data-chart'), {
  ssr: false,
  loading: () => <div className="sp-shimmer h-64 w-full rounded-2xl" aria-hidden="true" />,
});

/** The diagrams and charts of a section, each with its description below it. */
export default function SectionVisuals({ visuals }: { visuals?: SectionVisual[] | null }) {
  if (!visuals?.length) return null;
  return (
    <div className="mt-10 space-y-6">
      {visuals.map((visual, i) => (
        <figure key={i} data-visual={visual.type} className="rounded-[1.25rem] border border-line bg-paper p-5">
          {visual.title && <p className="mb-4 text-[1.1rem] text-ink">{visual.title}</p>}
          {visual.type === 'diagram' && <Diagram code={visual.code} label={visual.text || visual.title || 'Diagram'} fallback={null} />}
          {visual.type === 'chart' && <DataChart visual={visual} />}
          {visual.text && <figcaption className="mt-3 text-[0.95rem] leading-relaxed text-ink-soft">{visual.text}</figcaption>}
        </figure>
      ))}
    </div>
  );
}
