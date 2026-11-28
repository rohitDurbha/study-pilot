import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { predictFocus } from './focus-predictor';

const NOW = 1_000_000;

// One sample every second over the last `seconds`, scored by `scoreAt(secondsAgo)`.
function history(seconds: number, scoreAt: (secondsAgo: number) => number) {
  const points = [];
  for (let ago = seconds - 1; ago >= 0; ago--) {
    points.push({ score: scoreAt(ago), timestamp: NOW - ago * 1000 });
  }
  return points;
}

describe('predictFocus', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it('makes no prediction from fewer than five samples', () => {
    const result = predictFocus(history(3, () => 70));
    expect(result).toMatchObject({ currentScore: 70, predictedScore: 70, confidence: 0, willDropBelow: null });
  });

  it('sees flat focus as flat', () => {
    const result = predictFocus(history(20, () => 70));
    expect(result.slope).toBe(0);
    expect(result.predictedScore).toBe(70);
    expect(result.isDecliningSteadily).toBe(false);
    expect(result.willDropBelow).toBeNull();
  });

  it('projects a steady decline forward by the prediction window', () => {
    // Falls one point a second and reads 60 now.
    const result = predictFocus(history(20, (ago) => 60 + ago));
    expect(result.slope).toBe(-1);
    expect(result.predictedScore).toBe(30);
    expect(result.isDecliningSteadily).toBe(true);
  });

  it('counts the seconds left from now until focus crosses the threshold', () => {
    // At 60 and falling one point a second, it reaches 35 in 25 seconds.
    const result = predictFocus(history(20, (ago) => 60 + ago), 30, 35);
    expect(result.willDropBelow).toBe(25);
  });

  it('ignores samples older than thirty seconds', () => {
    const old = history(60, (ago) => (ago >= 30 ? 0 : 80));
    expect(predictFocus(old).slope).toBe(0);
  });
});
