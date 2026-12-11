import { describe, expect, it } from 'vitest';
import { describeReport } from './session-report';
import type { SessionSummary } from './session-recorder';

const base: SessionSummary = {
  total_duration_min: 12.4,
  focused_time_min: 11,
  focus_percentage: 88.7,
  avg_focus_score: 70,
  distraction_count: 2,
  avg_distraction_sec: 30,
  content_switches: 1,
  content_effectiveness: {
    text: { avg_focus: 61.5, time_pct: 50 },
    quiz: { avg_focus: 78.2, time_pct: 50 },
  },
};

describe('describeReport', () => {
  it('names the best mode first and words the numbers', () => {
    expect(describeReport(base)).toEqual({
      duration: '12 minutes',
      focusedShare: '89%',
      distractions: '2 times away',
      switches: '1 mode switch',
      modes: [{ label: 'Quiz', focus: 78 }, { label: 'Reading', focus: 62 }],
      insight: 'Your focus was highest with Quiz (78 on average). Try starting there next time.',
    });
  });

  it('handles a short session without camera readings', () => {
    const view = describeReport({
      ...base,
      total_duration_min: 0.3,
      distraction_count: 1,
      content_switches: 0,
      content_effectiveness: {},
    });

    expect(view.duration).toBe('Under a minute');
    expect(view.distractions).toBe('1 time away');
    expect(view.switches).toBe('0 mode switches');
    expect(view.modes).toEqual([]);
    expect(view.insight).toMatch(/Turn on the camera/);
  });

  it('suggests mixing modes when only one was used', () => {
    const view = describeReport({ ...base, total_duration_min: 1, content_effectiveness: { 'mini-game': { avg_focus: 90, time_pct: 100 } } });

    expect(view.duration).toBe('1 minute');
    expect(view.modes).toEqual([{ label: 'Game', focus: 90 }]);
    expect(view.insight).toMatch(/You stayed with Game/);
  });
});
