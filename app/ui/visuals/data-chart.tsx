'use client';

import React from 'react';
import { Bar, BarChart, CartesianGrid, LabelList, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { ChartVisual } from '@/app/lib/api-types';

const TICK = { fill: 'var(--ink-soft)', fontSize: 12 };
const TOOLTIP = { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12, color: 'var(--ink)' };

/** Numbers from the material, as bars or as a line for change over time. */
export default function DataChart({ visual }: { visual: ChartVisual }) {
  const { data, unit } = visual;
  const name = unit || 'Value';
  const common = { data, margin: { top: 20, right: 16, bottom: 4, left: 0 } };
  // An array, because Recharts does not look inside a fragment under React 19.
  const axes = [
    <CartesianGrid key="grid" vertical={false} stroke="var(--line)" />,
    <XAxis key="x" dataKey="label" tick={TICK} tickLine={false} axisLine={{ stroke: 'var(--line)' }} />,
    <YAxis key="y" tick={TICK} tickLine={false} axisLine={false} width={56} />,
    <Tooltip key="tip" contentStyle={TOOLTIP} cursor={{ fill: 'var(--raised)', stroke: 'var(--line)' }} />,
  ];
  return (
    <div>
      {unit && <p className="mb-1 text-xs text-ink-soft">{unit}</p>}
      <div className="h-64 w-full" aria-hidden="true">
        <ResponsiveContainer width="100%" height="100%">
          {visual.chart === 'line' ? (
            <LineChart {...common}>
              {axes}
              <Line dataKey="value" name={name} stroke="var(--sky)" strokeWidth={2} dot={{ r: 4, fill: 'var(--sky)' }} isAnimationActive={false} />
            </LineChart>
          ) : (
            <BarChart {...common}>
              {axes}
              <Bar dataKey="value" name={name} fill="var(--sky)" radius={[4, 4, 0, 0]} maxBarSize={56} isAnimationActive={false}>
                <LabelList dataKey="value" position="top" fill="var(--ink)" fontSize={12} />
              </Bar>
            </BarChart>
          )}
        </ResponsiveContainer>
      </div>
      {/* The same numbers for screen readers, which cannot read the drawing. */}
      <table className="sr-only">
        <caption>{visual.title || 'Chart data'}</caption>
        <tbody>
          {data.map((point, i) => (
            <tr key={i}>
              <th scope="row">{point.label}</th>
              <td>{point.value} {unit}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
