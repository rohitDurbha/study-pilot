import { describe, expect, it } from 'vitest';
import {
  BASELINE_KEY,
  BaselineCollector,
  baselineStatus,
  cameraCalibration,
  forgetBaseline,
  mergeBaseline,
  median,
  needsCalibration,
  parseBaseline,
  readBaseline,
  writeBaseline,
  type FocusBaseline,
} from './focus-baseline';
import { FocusModel, expectedReadingMs, paceScore } from './focus-model';
import { computeCompositeScore, computeGazePosition } from './signal-processor';
import type { FocusSignals } from './types';

function clock(start = 1_000_000) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

/** Reads `words` at `wpm`, scrolling every second, for `seconds`, ticking the collector as the dashboard does. */
function readAt(c: BaselineCollector, time: ReturnType<typeof clock>, words: number, wpm: number, seconds: number, from = 0) {
  let progress = from;
  for (let s = 0; s < seconds; s++) {
    time.advance(1_000);
    progress = Math.min(1, progress + wpm / 60 / words);
    c.noteScroll(progress);
    c.tick();
  }
  return progress;
}

function memoryStore() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

const face = (over: Partial<FocusSignals> = {}): FocusSignals => ({
  ear: 0.23,
  gazeDeviation: 0.05,
  blinkRate: 28,
  facePresent: true,
  headPoseDeviation: 0.05,
  gaze: { x: 0.46, y: 0.42 },
  ...over,
});

describe('BaselineCollector', () => {
  it('learns a slow reader and a fast reader from how far they scroll', () => {
    for (const wpm of [120, 380]) {
      const time = clock();
      const c = new BaselineCollector({ now: time.now });
      c.tick();
      c.startReading(900);
      readAt(c, time, 900, wpm, 90);
      c.stopReading();
      expect(c.finish().readingWpm).toBeCloseTo(wpm, -1);
    }
  });

  it('finishes after two minutes on the page, not counting time away or a sleeping laptop', () => {
    const time = clock();
    const c = new BaselineCollector({ now: time.now });
    c.tick();
    for (let i = 0; i < 12; i++) {
      time.advance(5_000);
      expect(c.tick()).toBe(false);
    }
    // A minute on another tab counts for nothing.
    c.noteAway(true);
    time.advance(60_000);
    expect(c.tick()).toBe(false);
    c.noteAway(false);
    // A long gap, such as a closed lid, counts as 15 seconds at most.
    time.advance(600_000);
    expect(c.tick()).toBe(false);
    expect(c.progress).toBeCloseTo(0.625);
    for (let i = 0; i < 9; i++) {
      time.advance(5_000);
      c.tick();
    }
    expect(c.tick()).toBe(true);
    c.finish();
    expect(c.finished).toBe(true);
    expect(c.tick()).toBe(false);
  });

  it('splits reading at time away, so the time on another tab does not slow the pace', () => {
    const time = clock();
    const c = new BaselineCollector({ now: time.now });
    c.startReading(600);
    let p = readAt(c, time, 600, 200, 40);
    c.noteAway(true);
    time.advance(120_000);
    c.noteAway(false);
    p = readAt(c, time, 600, 200, 40, p);
    expect(p).toBeGreaterThan(0.4);
    expect(c.finish().readingWpm).toBeCloseTo(200, -1);
  });

  it('ignores idle time after the last scroll, skimming and passages that never scroll', () => {
    const time = clock();
    const c = new BaselineCollector({ now: time.now });
    c.startReading(800);
    readAt(c, time, 800, 240, 45);
    // Sitting on the finished passage for three minutes.
    time.advance(180_000);
    c.stopReading();
    // Racing to the bottom of a long passage in five seconds is not reading.
    c.startReading(3_000);
    time.advance(35_000);
    c.noteScroll(1);
    c.stopReading();
    // A short note that fits on screen gives nothing to measure.
    c.startReading(80);
    c.noteScroll(null);
    time.advance(60_000);
    c.stopReading();
    expect(c.finish().readingWpm).toBeCloseTo(240, -1);
  });

  it('leaves the pace unknown when no stretch was long enough', () => {
    const time = clock();
    const c = new BaselineCollector({ now: time.now });
    c.startReading(500);
    readAt(c, time, 500, 200, 10);
    const b = c.finish();
    expect(b.readingWpm).toBeNull();
    expect(b.ear).toBeNull();
  });

  it('learns eye openness, gaze and blink rate from frames that face the screen', () => {
    const time = clock();
    const c = new BaselineCollector({ now: time.now });
    for (let i = 0; i < 90; i++) {
      time.advance(1_000);
      c.noteCamera(face());
      // Blinks and glances away are not what normal looks like.
      c.noteCamera(face({ ear: 0.1 }));
      c.noteCamera(face({ headPoseDeviation: 0.6, ear: 0.4, gaze: { x: 0.9, y: 0.9 } }));
    }
    c.noteCamera(face({ facePresent: false, ear: 0 }));
    const b = c.finish();
    expect(b.ear).toBeCloseTo(0.23);
    expect(b.gazeCenter).toEqual({ x: 0.46, y: 0.42 });
    // Blink rate counts only after the camera has watched for a minute.
    expect(b.blinkRate).toBe(28);
  });

  it('keeps camera parts empty with too few frames and holds odd values inside the limits', () => {
    const time = clock();
    const c = new BaselineCollector({ now: time.now });
    for (let i = 0; i < 5; i++) c.noteCamera(face());
    expect(c.finish().ear).toBeNull();

    const odd = new BaselineCollector({ now: time.now });
    for (let i = 0; i < 80; i++) {
      time.advance(1_000);
      odd.noteCamera(face({ ear: 0.6, blinkRate: 70, gaze: { x: 0.05, y: 0.95 } }));
    }
    const b = odd.finish();
    expect(b.ear).toBe(0.45);
    expect(b.blinkRate).toBe(40);
    expect(b.gazeCenter).toEqual({ x: 0.2, y: 0.8 });
  });
});

describe('storing the baseline', () => {
  const full: FocusBaseline = { version: 1, readingWpm: 150, ear: 0.24, gazeCenter: { x: 0.5, y: 0.44 }, blinkRate: 25, savedAt: 5 };

  it('round trips through browser storage and survives broken storage', () => {
    const store = memoryStore();
    writeBaseline(store, full);
    expect(readBaseline(store)).toEqual(full);
    forgetBaseline(store);
    expect(store.data.has(BASELINE_KEY)).toBe(false);

    const broken = {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('full'); },
    };
    expect(() => writeBaseline(broken, full)).not.toThrow();
    expect(readBaseline(broken)).toBeNull();
    expect(() => forgetBaseline(broken)).not.toThrow();
    expect(readBaseline(null)).toBeNull();

    store.data.set(BASELINE_KEY, '{not json');
    expect(readBaseline(store)).toBeNull();
  });

  it('refuses other versions and empty baselines, and clamps edited values', () => {
    expect(parseBaseline({ ...full, version: 2 })).toBeNull();
    expect(parseBaseline({ version: 1, readingWpm: null, ear: 'x', gazeCenter: null, blinkRate: null })).toBeNull();
    expect(parseBaseline({ version: 1, readingWpm: 5_000, ear: 0.01, gazeCenter: { x: 2, y: -1 }, blinkRate: 0 })).toEqual({
      version: 1, readingWpm: 500, ear: 0.15, gazeCenter: { x: 0.8, y: 0.2 }, blinkRate: 4, savedAt: 0,
    });
  });

  it('fills only the missing parts in a later session and says when there is more to learn', () => {
    const readingOnly: FocusBaseline = { ...full, ear: null, gazeCenter: null, blinkRate: null };
    expect(needsCalibration(null, false)).toBe(true);
    expect(needsCalibration(readingOnly, false)).toBe(false);
    expect(needsCalibration(readingOnly, true)).toBe(true);
    expect(needsCalibration(full, true)).toBe(false);
    const merged = mergeBaseline(readingOnly, { ...full, readingWpm: 300, savedAt: 9 });
    expect(merged).toEqual({ ...full, savedAt: 9 });
    expect(cameraCalibration(readingOnly)).toBeNull();
    expect(cameraCalibration(merged)).toEqual({ baselineEar: 0.24, baselineGazeCenter: { x: 0.5, y: 0.44 }, baselineBlinkRate: 25, isCalibrated: true });
  });

  it('takes the middle value', () => {
    expect(median([])).toBeNull();
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
  });
});

describe('fairness', () => {
  it('stops marking a slow, careful reader as stalled once their pace is learned', () => {
    const text = Array.from({ length: 600 }, () => 'word').join(' ');
    // 90 words a minute, two and a half minutes in.
    const progress = (90 * 2.5) / 600;
    expect(paceScore(progress, 150_000, expectedReadingMs(text))).toBeLessThan(90);
    expect(paceScore(progress, 150_000, expectedReadingMs(text, 90))).toBe(100);
  });

  it('stops marking a fast reader as skimming once their pace is learned', () => {
    const text = Array.from({ length: 600 }, () => 'word').join(' ');
    const progress = 500 / 600;
    expect(paceScore(progress, 60_000, expectedReadingMs(text))).toBeLessThan(95);
    expect(paceScore(progress, 60_000, expectedReadingMs(text, 500))).toBe(100);
  });

  it('feeds the learned pace through the focus model', () => {
    const time = clock();
    const text = Array.from({ length: 600 }, () => 'word').join(' ');
    const slow = new FocusModel({ now: time.now });
    const tuned = new FocusModel({ now: time.now });
    slow.startReading(expectedReadingMs(text));
    tuned.startReading(expectedReadingMs(text, 90));
    time.advance(150_000);
    slow.noteInput();
    tuned.noteInput();
    slow.noteScroll(0.375);
    tuned.noteScroll(0.375);
    expect(slow.read().parts.pace).toBeLessThan(90);
    expect(tuned.read().parts.pace).toBe(100);
  });

  it('scores narrow eyes and a high natural blink rate against the student, not the average', () => {
    const signals = face({ ear: 0.22, blinkRate: 30, gazeDeviation: 0 });
    const generic = computeCompositeScore(signals, null);
    const own = computeCompositeScore(signals, { baselineEar: 0.22, baselineGazeCenter: { x: 0.5, y: 0.5 }, baselineBlinkRate: 30, isCalibrated: true });
    expect(generic).toBeLessThan(85);
    expect(own).toBeGreaterThanOrEqual(95);
  });
});

describe('computeGazePosition', () => {
  it('needs iris landmarks and measures the iris height inside the eye', () => {
    expect(computeGazePosition(Array.from({ length: 468 }, () => ({ x: 0, y: 0 })))).toBeNull();
    const lm = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }));
    // Right eye corners 33 and 133, lids 159 and 145, iris 468.
    lm[33] = { x: 0.3, y: 0.5 }; lm[133] = { x: 0.4, y: 0.5 };
    lm[159] = { x: 0.35, y: 0.48 }; lm[145] = { x: 0.35, y: 0.52 };
    lm[468] = { x: 0.35, y: 0.496 };
    // Left eye corners 362 and 263, lids 386 and 374, iris 473.
    lm[362] = { x: 0.6, y: 0.5 }; lm[263] = { x: 0.7, y: 0.5 };
    lm[386] = { x: 0.65, y: 0.48 }; lm[374] = { x: 0.65, y: 0.52 };
    lm[473] = { x: 0.65, y: 0.496 };
    const gaze = computeGazePosition(lm)!;
    expect(gaze.x).toBeCloseTo(0.5, 1);
    // The iris rests above the middle of the eye, which a fixed 0.5 would read as looking away.
    expect(gaze.y).toBeCloseTo(0.4, 1);
  });
});

describe('baselineStatus', () => {
  it('says how long learning has left, then the pace it learned', () => {
    expect(baselineStatus(0, null)).toBe('Getting to know how you read. About 2 minutes to go.');
    expect(baselineStatus(0.6, null)).toBe('Getting to know how you read. Almost done.');
    expect(baselineStatus(null, 184)).toBe('Tuned to your reading pace of about 184 words a minute.');
    expect(baselineStatus(null, null)).toBeNull();
  });
});
