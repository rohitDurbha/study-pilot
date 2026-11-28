import { describe, expect, it } from 'vitest';
import { BlinkDetector, EmaSmoother, computeCompositeScore } from './signal-processor';
import { DEFAULT_FOCUS_CONFIG } from './types';

const OPEN = 0.3;
const CLOSED = 0.1;

// Feeds the detector one frame every 100 ms for `seconds`, with a short blink
// at a steady `perMinute` rate.
function study(detector: BlinkDetector, start: number, seconds: number, perMinute: number): number {
  const blinkEvery = Math.round(60_000 / perMinute);
  let t = start;
  for (; t < start + seconds * 1000; t += 100) {
    const inBlink = (t - start) % blinkEvery < 100;
    detector.update(inBlink ? CLOSED : OPEN, t);
  }
  return t;
}

describe('BlinkDetector', () => {
  it('reports the normal default until it has five seconds of frames', () => {
    const detector = new BlinkDetector();
    detector.update(OPEN, 0);
    detector.update(CLOSED, 100);
    detector.update(OPEN, 200);
    expect(detector.getBlinkRate()).toBe(15);
  });

  it('measures a steady blink rate over the first minute', () => {
    const detector = new BlinkDetector();
    study(detector, 0, 60, 15);
    expect(detector.getBlinkRate()).toBeGreaterThan(13);
    expect(detector.getBlinkRate()).toBeLessThan(17);
  });

  it('keeps measuring the last minute only, so a long session does not inflate the rate', () => {
    const detector = new BlinkDetector();
    study(detector, 0, 10 * 60, 15);
    expect(detector.getBlinkRate()).toBeGreaterThan(13);
    expect(detector.getBlinkRate()).toBeLessThan(17);
  });

  it('does not count eyes held shut as a blink', () => {
    const detector = new BlinkDetector();
    let t = 0;
    for (; t < 3000; t += 100) detector.update(OPEN, t);
    for (; t < 5000; t += 100) detector.update(CLOSED, t);
    for (; t < 10_000; t += 100) detector.update(OPEN, t);
    expect(detector.getBlinkRate()).toBe(0);
  });
});

describe('computeCompositeScore', () => {
  const focused = {
    ear: 0.3,
    gazeDeviation: 0,
    blinkRate: 17,
    facePresent: true,
    headPoseDeviation: 0,
  };

  it('scores an absent face as zero', () => {
    expect(computeCompositeScore({ ...focused, facePresent: false }, null)).toBe(0);
  });

  it('scores a centred, open-eyed, normally blinking face highly', () => {
    expect(computeCompositeScore(focused, null)).toBeGreaterThanOrEqual(90);
  });

  it('drops the score when the gaze wanders past the threshold', () => {
    const away = { ...focused, gazeDeviation: DEFAULT_FOCUS_CONFIG.gazeDeviationThreshold * 2 };
    expect(computeCompositeScore(away, null)).toBeLessThan(computeCompositeScore(focused, null));
  });

  it('stays between 0 and 100', () => {
    const odd = { ...focused, ear: 5, blinkRate: 500, gazeDeviation: -3 };
    const score = computeCompositeScore(odd, null);
    expect(score).toBeGreaterThanOrEqual(0);
    expect(score).toBeLessThanOrEqual(100);
  });
});

describe('EmaSmoother', () => {
  it('falls faster than it rises', () => {
    const down = new EmaSmoother();
    down.update(100);
    const afterDrop = down.update(0);

    const up = new EmaSmoother();
    up.update(0);
    const afterRise = up.update(100);

    expect(100 - afterDrop).toBeGreaterThan(afterRise);
  });
});
