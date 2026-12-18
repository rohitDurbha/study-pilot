import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FocusModel,
  activityScore,
  answerScore,
  expectedReadingMs,
  focusTrend,
  paceScore,
  type FocusReadout,
} from './focus-model';
import { predictFocus } from './focus-predictor';

afterEach(() => {
  vi.useRealTimers();
});

describe('parts', () => {
  it('gives full activity marks while reading quietly, then falls to the floor', () => {
    expect(activityScore(0)).toBe(100);
    expect(activityScore(45_000)).toBe(100);
    expect(activityScore(112_500)).toBeCloseTo(57.5);
    expect(activityScore(180_000)).toBe(15);
    expect(activityScore(600_000)).toBe(15);
  });

  it('scores pace near the expected reading speed as full, and skimming or stalling lower', () => {
    expect(paceScore(0.5, 60_000, 120_000)).toBe(100);
    expect(paceScore(1, 120_000, 120_000)).toBe(100);
    // Whole text scrolled in a fifth of the expected time.
    expect(paceScore(1, 24_000, 120_000)).toBe(20);
    // Still at the top halfway through the expected time.
    expect(paceScore(0, 60_000, 120_000)).toBe(40);
    expect(paceScore(0.1, 60_000, 120_000)).toBe(64);
  });

  it('counts quick answers as guesses', () => {
    expect(answerScore({ correct: true, ms: 8_000 })).toBe(100);
    expect(answerScore({ correct: false, ms: 8_000 })).toBe(55);
    expect(answerScore({ correct: true, ms: 600 })).toBe(25);
  });

  it('expects 230 words a minute and at least 20 seconds', () => {
    expect(expectedReadingMs('word '.repeat(460))).toBe(120_000);
    expect(expectedReadingMs('short note')).toBe(20_000);
  });
});

describe('FocusModel', () => {
  const clock = () => {
    let t = 0;
    return { now: () => t, advance: (ms: number) => { t += ms; } };
  };

  it('gives a useful score without a camera', () => {
    const c = clock();
    const model = new FocusModel({ now: c.now });
    const r = model.read();
    expect(r.usesCamera).toBe(false);
    expect(r.score).toBe(100);
    expect(r.state).toBe('focused');
    c.advance(150_000);
    expect(model.read().score).toBe(34);
    expect(model.read().state).toBe('idle');
  });

  it('weighs the camera at half when every part is present', () => {
    const c = clock();
    const model = new FocusModel({ now: c.now });
    model.startReading(120_000);
    model.noteScroll(0.5);
    model.noteAnswer(true, 5_000);
    c.advance(30_000);
    model.noteInput();
    model.noteCamera(20);
    const r = model.read();
    expect(r.parts).toEqual({ camera: 20, activity: 100, pace: 100, answers: 100 });
    expect(r.score).toBe(60);
    expect(r.usesCamera).toBe(true);
  });

  it('drops a camera reading that has gone stale and counts a missing face as 0', () => {
    const c = clock();
    const model = new FocusModel({ now: c.now });
    model.noteCamera(90);
    c.advance(6_000);
    model.noteInput();
    expect(model.read().usesCamera).toBe(false);
    model.noteCamera(90);
    model.noteFaceMissing(true);
    c.advance(20_000);
    expect(model.read().parts.camera).toBe(0);
    model.noteCameraOff();
    expect(model.read().usesCamera).toBe(false);
  });

  it('scores time on another tab as 0 and restarts the idle clock on return', () => {
    const c = clock();
    const model = new FocusModel({ now: c.now });
    model.noteCamera(95);
    model.noteAway(true);
    expect(model.read()).toEqual({ score: 0, state: 'away', parts: {}, usesCamera: false });
    c.advance(200_000);
    model.noteAway(false);
    expect(model.idleMs).toBe(0);
  });

  it('ignores pace until the warm up and when the text fits on screen', () => {
    const c = clock();
    const model = new FocusModel({ now: c.now });
    model.startReading(60_000);
    model.noteScroll(1);
    c.advance(10_000);
    expect(model.read().parts.pace).toBeUndefined();
    c.advance(10_000);
    expect(model.read().parts.pace).toBeDefined();
    model.noteScroll(null);
    expect(model.read().parts.pace).toBeUndefined();
    model.stopReading();
    model.noteScroll(0.5);
    expect(model.read().parts.pace).toBeUndefined();
  });

  it('keeps only the last six answers from the last five minutes', () => {
    const c = clock();
    const model = new FocusModel({ now: c.now });
    for (let i = 0; i < 6; i += 1) model.noteAnswer(false, 500);
    model.noteAnswer(true, 5_000);
    expect(model.read().parts.answers).toBe(Math.round((25 * 5 + 100) / 6));
    c.advance(5 * 60_000 + 1);
    model.noteInput();
    expect(model.read().parts.answers).toBeUndefined();
  });
});

/**
 * Synthetic traces. Each step is one second of a session: what the camera
 * reported (null when it is off), whether the student touched the page,
 * where the reading view was scrolled and whether the tab was hidden.
 */
interface Step {
  camera?: number | null;
  faceMissing?: boolean;
  input?: boolean;
  scroll?: number;
  away?: boolean;
  answer?: { correct: boolean; ms: number };
}

function replay(steps: Step[], expectedMs = 240_000) {
  const start = 1_700_000_000_000;
  let t = start;
  vi.useFakeTimers();
  vi.setSystemTime(t);
  const model = new FocusModel({ now: () => t });
  model.startReading(expectedMs);
  const readouts: FocusReadout[] = [];
  const history: { score: number; timestamp: number }[] = [];
  for (const step of steps) {
    t += 1_000;
    vi.setSystemTime(t);
    if (step.away !== undefined) model.noteAway(step.away);
    if (step.camera === null) model.noteCameraOff();
    else if (step.camera !== undefined) model.noteCamera(step.camera);
    if (step.faceMissing !== undefined) model.noteFaceMissing(step.faceMissing);
    if (step.input) model.noteInput();
    if (step.scroll !== undefined) model.noteScroll(step.scroll);
    if (step.answer) model.noteAnswer(step.answer.correct, step.answer.ms);
    const r = model.read();
    readouts.push(r);
    history.push({ score: r.score, timestamp: t });
  }
  const recent = history.filter((h) => t - h.timestamp < 60_000);
  return {
    last: readouts[readouts.length - 1],
    readouts,
    trend: predictFocus(recent),
    drift: focusTrend(history, t),
  };
}

/** Scroll a little every five seconds at the expected pace. */
const steadyReader = (seconds: number, camera: (i: number) => number | null, expectedMs = 240_000): Step[] =>
  Array.from({ length: seconds }, (_, i) => ({
    camera: camera(i),
    input: i % 5 === 0,
    scroll: Math.min(1, ((i + 1) * 1000) / expectedMs),
  }));

describe('trace replay', () => {
  it('classifies a focused reader as focused, with and without the camera', () => {
    for (const camera of [() => 88, () => null]) {
      const { last, readouts, trend } = replay(steadyReader(120, camera));
      expect(last.state).toBe('focused');
      expect(last.score).toBeGreaterThanOrEqual(85);
      expect(readouts.every((r) => r.state === 'focused')).toBe(true);
      expect(trend.isDecliningSteadily).toBe(false);
      expect(replay(steadyReader(120, camera)).drift.trend).toBe('steady');
    }
  });

  it('sees a slow drift as a steady decline that ends drifting, before it turns low', () => {
    // The camera score sinks from 90 to 30 over two minutes while the reader
    // scrolls less and less, stops scrolling a fifth of the way down and
    // stops touching the page for the last 50 seconds.
    const steps: Step[] = Array.from({ length: 120 }, (_, i) => ({
      camera: 90 - i * 0.5,
      input: i < 70 && i % (5 + Math.floor(i / 10)) === 0,
      scroll: Math.min(0.2, i / 300),
    }));
    const { last, readouts, trend, drift } = replay(steps);
    expect(readouts[10].state).toBe('focused');
    expect(last.state).toBe('drifting');
    expect(drift.trend).toBe('declining');
    expect(trend.predictedScore).toBeLessThan(last.score);
  });

  it('marks a tab switch as away straight away and comes back on return', () => {
    const steps: Step[] = [
      ...steadyReader(30, () => 85),
      ...Array.from({ length: 40 }, (_, i) => ({ away: true, faceMissing: i > 2 })),
      { away: false, camera: 80, input: true },
      ...steadyReader(10, () => 82),
    ];
    const { readouts, last } = replay(steps);
    expect(readouts[30].state).toBe('away');
    expect(readouts[30].score).toBe(0);
    expect(readouts.slice(30, 70).every((r) => r.state === 'away')).toBe(true);
    expect(readouts[70].state).toBe('focused');
    expect(last.state).toBe('focused');
  });

  it('flags a phone check as idle even while the camera still sees a face', () => {
    // The student looks down at a phone in their lap. The face stays in view,
    // gaze drifts so the camera score halves, and nothing on the page moves.
    const steps: Step[] = [
      ...steadyReader(20, () => 85),
      ...Array.from({ length: 100 }, () => ({ camera: 45 })),
    ];
    const { readouts, last } = replay(steps);
    expect(readouts[40].state).not.toBe('idle');
    expect(last.state).toBe('idle');
    expect(last.usesCamera).toBe(true);
  });

  it('flags a phone check as idle without a camera too', () => {
    const steps: Step[] = [...steadyReader(20, () => null), ...Array.from({ length: 100 }, () => ({}))];
    const { last } = replay(steps);
    expect(last.state).toBe('idle');
    expect(last.usesCamera).toBe(false);
  });

  it('lowers the score for quiz guesses without a camera', () => {
    const guesses: Step[] = Array.from({ length: 30 }, (_, i) => ({
      input: true,
      ...(i % 5 === 0 ? { answer: { correct: i % 10 === 0, ms: 700 } } : {}),
    }));
    const thoughtful: Step[] = Array.from({ length: 30 }, (_, i) => ({
      input: true,
      ...(i % 5 === 0 ? { answer: { correct: true, ms: 9_000 } } : {}),
    }));
    const a = replay(guesses).last;
    const b = replay(thoughtful).last;
    expect(a.score).toBeLessThan(b.score);
    expect(b.state).toBe('focused');
  });
});

describe('focusTrend', () => {
  const series = (perSecond: number, seconds: number, start = 80) =>
    Array.from({ length: seconds }, (_, i) => ({ score: start + perSecond * i, timestamp: i * 1_000 }));

  it('needs half the window of history before it calls a trend', () => {
    expect(focusTrend(series(-0.5, 30), 29_000).trend).toBe('steady');
  });

  it('calls a fall of nine points a minute or more a decline', () => {
    expect(focusTrend(series(-0.2, 90), 89_000)).toEqual({ trend: 'declining', perMinute: -12 });
    expect(focusTrend(series(-0.1, 90), 89_000).trend).toBe('steady');
    expect(focusTrend(series(0.2, 90, 20), 89_000).trend).toBe('rising');
  });

  it('ignores a noisy line with no clear direction', () => {
    const noisy = Array.from({ length: 90 }, (_, i) => ({ score: i % 2 ? 90 : 30, timestamp: i * 1_000 }));
    expect(focusTrend(noisy, 89_000).trend).toBe('steady');
  });
});
