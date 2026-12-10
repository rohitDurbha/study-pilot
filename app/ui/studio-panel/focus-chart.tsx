'use client';

import { TrendingUp, TrendingDown } from 'lucide-react';
import { Area, AreaChart, XAxis, YAxis, ResponsiveContainer, Tooltip } from 'recharts';

interface FocusChartProps {
  focusHistory: { score: number; timestamp: number }[];
}

export default function FocusChart({ focusHistory }: FocusChartProps) {
  const chartData = focusHistory
    .filter((_, i) => i % 3 === 0)
    .map((entry) => ({
      time: new Date(entry.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      focus: entry.score,
    }));

  const scores = focusHistory.map((h) => h.score);
  const avg = scores.length > 0 ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : 0;

  let trend = 0;
  if (scores.length >= 6) {
    const half = Math.floor(scores.length / 2);
    const first = scores.slice(0, half).reduce((a, b) => a + b, 0) / half;
    const second = scores.slice(half).reduce((a, b) => a + b, 0) / (scores.length - half);
    if (first > 0) trend = Math.round(((second - first) / first) * 100);
  }

  const hasData = chartData.length > 2;

  return (
    <section className="rounded-[1.5rem] border border-line bg-surface p-5" aria-label="Focus this session">
      <div className="flex items-baseline justify-between">
        <h3 className="text-base text-ink">This session</h3>
        {hasData && <span className="text-sm text-ink-soft">Average {avg}</span>}
      </div>

      {hasData ? (
        <div className="mt-3 h-28">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chartData} margin={{ left: 0, right: 0, top: 6, bottom: 0 }}>
              <defs>
                <linearGradient id="sp-focus-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--sky)" stopOpacity={0.35} />
                  <stop offset="100%" stopColor="var(--sky)" stopOpacity={0} />
                </linearGradient>
              </defs>
              <XAxis dataKey="time" hide />
              <YAxis domain={[0, 100]} hide />
              <Tooltip
                cursor={{ stroke: 'var(--line)' }}
                contentStyle={{
                  background: 'var(--surface)',
                  border: '1px solid var(--line)',
                  borderRadius: 12,
                  color: 'var(--ink)',
                  fontFamily: 'var(--font-brodine)',
                  fontSize: 12,
                }}
                formatter={(v) => [`${v}`, 'Focus']}
              />
              <Area dataKey="focus" type="monotone" stroke="var(--sky)" strokeWidth={2.5} fill="url(#sp-focus-fill)" animationDuration={600} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <p className="mt-3 flex h-28 items-center justify-center rounded-2xl bg-raised px-4 text-center text-sm text-ink-soft">
          Your focus line appears after a minute of tracking.
        </p>
      )}

      {hasData && scores.length >= 6 && (
        <p className={`mt-2 flex items-center gap-1.5 text-sm ${trend >= 0 ? 'text-mint' : 'text-coral'}`}>
          {trend >= 0 ? <TrendingUp className="h-4 w-4" /> : <TrendingDown className="h-4 w-4" />}
          {trend >= 0 ? `Up ${Math.abs(trend)}% since you started` : `Down ${Math.abs(trend)}% since you started`}
        </p>
      )}
    </section>
  );
}
