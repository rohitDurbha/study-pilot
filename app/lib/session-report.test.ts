import { describe, expect, it } from 'vitest';
import { describeReport, describeTimeline } from './session-report';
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

describe('describeTimeline', () => {
  const MIN = 60_000;
  const timeline = {
    durationMs: 10 * MIN,
    points: [
      { t: 0, score: 80 }, { t: 1 * MIN, score: 70 }, { t: 2 * MIN, score: 30 },
      // away from 2.5 to 4 minutes
      { t: 4 * MIN, score: 25 }, { t: 5 * MIN, score: 75 }, { t: 6 * MIN, score: 30 },
      { t: 7 * MIN, score: 35 }, { t: 10 * MIN, score: 60 },
    ],
    away: [{ start: 2.5 * MIN, end: 4 * MIN }],
    switches: [
      { t: 4.5 * MIN, from: 'text', to: 'flipcard', at: 1_000_000 + 4.5 * MIN },
      { t: 6.5 * MIN, from: 'flipcard', to: 'mindmap', at: 1_000_000 + 6.5 * MIN },
      { t: 8 * MIN, from: 'mindmap', to: 'quiz', at: 1_000_000 + 8 * MIN },
    ],
  };
  const measured = [
    { toContentType: 'flipcard', delta: 40, timestamp: 1_000_000 + 4.5 * MIN + 500 },
    { toContentType: 'mindmap', delta: 3, timestamp: 1_000_000 + 6.5 * MIN },
  ];

  it('draws the focus line inside the box and breaks it across time away', () => {
    const view = describeTimeline(timeline, measured)!;
    expect(view.path.startsWith('M')).toBe(true);
    expect(view.path.match(/M/g)).toHaveLength(2);
    const numbers = view.path.replace(/[ML]/g, ' ').trim().split(/\s+/).map(Number);
    expect(numbers.every((n) => n >= 0 && n <= view.width)).toBe(true);
    expect(view.endLabel).toBe('10 min');
  });

  it('shades time away with how long it lasted', () => {
    const [band] = describeTimeline(timeline, measured)!.away;
    expect(band.width).toBeGreaterThan(0);
    expect(band.label).toBe('Away for 90 s at 3 min');
  });

  it('marks which switches brought focus back', () => {
    const view = describeTimeline(timeline, measured)!;
    expect(view.markers.map((m) => [m.label, m.helped])).toEqual([
      ['Flashcards', true], ['Mind Map', false], ['Quiz', null],
    ]);
    expect(view.markers[0].detail).toBe('Flashcards at 5 min, focus up 40 in the next 30 seconds');
    expect(view.markers[1].detail).toMatch(/up 3/);
    expect(view.summary).toBe('Flashcards brought your focus back once.');
    // Markers sit higher on the chart when focus is higher.
    expect(view.markers[0].y).toBeGreaterThan(0);
  });

  it('says so when no switch helped, and draws nothing with too few readings', () => {
    expect(describeTimeline(timeline, [measured[1]])!.summary).toMatch(/No switch lifted/);
    expect(describeTimeline({ ...timeline, switches: [] })!.summary).toMatch(/time away/);
    expect(describeTimeline({ ...timeline, points: [{ t: 0, score: 50 }] })).toBeNull();
    expect(describeTimeline(null)).toBeNull();
  });
});
