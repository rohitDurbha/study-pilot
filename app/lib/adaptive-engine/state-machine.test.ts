import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdaptiveStateMachine } from './state-machine';

const SECOND = 1000;
const MINUTE = 60 * SECOND;

// Feeds the same focus score every two seconds, the way the dashboard does,
// and returns the transitions that happened.
function feed(machine: AdaptiveStateMachine, score: number, ms: number) {
  const events = [];
  for (let t = 0; t < ms; t += 2 * SECOND) {
    vi.advanceTimersByTime(2 * SECOND);
    const event = machine.update(score);
    if (event) events.push(event);
  }
  return events;
}

describe('AdaptiveStateMachine', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
  });
  afterEach(() => vi.useRealTimers());

  it('starts on reading', () => {
    const machine = new AdaptiveStateMachine();
    expect(machine.getCurrentState()).toBe('READING');
    expect(machine.getCurrentContentType()).toBe('text');
  });

  it('stays put while focus is good', () => {
    const machine = new AdaptiveStateMachine();
    expect(feed(machine, 80, 5 * MINUTE)).toEqual([]);
  });

  it('moves down the escalation path after focus stays low', () => {
    const machine = new AdaptiveStateMachine();
    const events = feed(machine, 30, 45 * SECOND);
    expect(events[0]).toMatchObject({ fromState: 'READING', toState: 'VISUAL', reason: 'focus_low', contentType: 'mindmap' });
  });

  it('waits out the dwell time and cooldown between automatic switches', () => {
    const machine = new AdaptiveStateMachine();
    const events = feed(machine, 30, 2 * MINUTE);
    for (let i = 1; i < events.length; i++) {
      expect(events[i].timestamp - events[i - 1].timestamp).toBeGreaterThanOrEqual(30 * SECOND);
    }
    expect(events.map((e) => e.toState).slice(0, 3)).toEqual(['VISUAL', 'RECALL', 'TESTING']);
  });

  it('suggests a break after twenty five minutes of study', () => {
    const machine = new AdaptiveStateMachine();
    const events = feed(machine, 80, 26 * MINUTE);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ toState: 'BREAK', contentType: 'break' });
  });

  it('starts a new study block when the student skips the suggested break', () => {
    const machine = new AdaptiveStateMachine();
    feed(machine, 80, 26 * MINUTE);
    machine.forceTransition('READING');

    expect(feed(machine, 80, 10 * MINUTE)).toEqual([]);
    expect(feed(machine, 80, 16 * MINUTE).map((e) => e.toState)).toEqual(['BREAK']);
  });

  it('goes back to reading and restarts the clock when a break ends', () => {
    const machine = new AdaptiveStateMachine();
    feed(machine, 80, 26 * MINUTE);
    expect(machine.endBreak().toState).toBe('READING');
    expect(feed(machine, 80, 10 * MINUTE)).toEqual([]);
  });

  it('never switches on its own during a break or recovery', () => {
    const machine = new AdaptiveStateMachine();
    machine.handleDistractionReturn();
    expect(machine.getCurrentState()).toBe('RECOVERY');
    expect(feed(machine, 5, 10 * MINUTE)).toEqual([]);
  });

  it('tells subscribers about every transition until they unsubscribe', () => {
    const machine = new AdaptiveStateMachine();
    const seen: string[] = [];
    const unsubscribe = machine.onTransition((e) => seen.push(e.toState));
    machine.forceTransition('GAME');
    unsubscribe();
    machine.forceTransition('READING');
    expect(seen).toEqual(['GAME']);
  });
});
