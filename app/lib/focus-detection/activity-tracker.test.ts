import { afterEach, describe, expect, it, vi } from 'vitest';
import { ActivityTracker, focusWithActivity, type ActivityEnvironment } from './activity-tracker';

function setup() {
  let clock = 1_000;
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' as string });
  const win = new EventTarget();
  const env: ActivityEnvironment = { document: doc, window: win, now: () => clock };
  const tracker = new ActivityTracker(60_000, env);
  const changes: boolean[] = [];
  tracker.onAwayChange((away) => changes.push(away));
  tracker.start();
  return {
    tracker,
    changes,
    tick(ms: number) {
      clock += ms;
    },
    hide() {
      doc.visibilityState = 'hidden';
      doc.dispatchEvent(new Event('visibilitychange'));
    },
    show() {
      doc.visibilityState = 'visible';
      doc.dispatchEvent(new Event('visibilitychange'));
    },
    fire(target: 'doc' | 'win', name: string) {
      (target === 'doc' ? doc : win).dispatchEvent(new Event(name));
    },
  };
}

describe('ActivityTracker', () => {
  let stop: (() => void) | null = null;
  afterEach(() => {
    stop?.();
    stop = null;
  });

  it('starts on the page and counts a hidden tab as away until it is shown again', () => {
    const t = setup();
    stop = () => t.tracker.stop();
    expect(t.tracker.getState().isAway).toBe(false);

    t.hide();
    expect(t.tracker.getState()).toMatchObject({ isTabVisible: false, isAway: true, isProbablyOnPhone: false });
    t.show();
    expect(t.tracker.getState().isAway).toBe(false);
    expect(t.changes).toEqual([true, false]);
  });

  it('counts another app in front as away, even with the tab still visible', () => {
    const t = setup();
    stop = () => t.tracker.stop();
    t.fire('win', 'blur');
    expect(t.tracker.getState()).toMatchObject({ isTabVisible: true, isWindowFocused: false, isAway: true });

    // Moving the pointer over a window in the background is not coming back.
    t.fire('doc', 'mousemove');
    expect(t.tracker.getState().isAway).toBe(true);

    t.fire('win', 'focus');
    expect(t.tracker.getState().isAway).toBe(false);
    expect(t.changes).toEqual([true, false]);
  });

  it('reports one change when a blur and a hidden tab come together', () => {
    const t = setup();
    stop = () => t.tracker.stop();
    t.fire('win', 'blur');
    t.hide();
    t.show();
    expect(t.changes).toEqual([true, false]);
    expect(t.tracker.getState().isWindowFocused).toBe(true);
  });

  it('only flags a probable phone check while on the page', () => {
    const t = setup();
    stop = () => t.tracker.stop();
    t.tick(61_000);
    expect(t.tracker.getState().isProbablyOnPhone).toBe(true);
    t.fire('doc', 'keydown');
    expect(t.tracker.getState().isProbablyOnPhone).toBe(false);
    t.tick(61_000);
    t.fire('win', 'blur');
    expect(t.tracker.getState().isProbablyOnPhone).toBe(false);
  });

  it('stops listening when stopped', () => {
    const t = setup();
    const listener = vi.fn();
    t.tracker.on(listener);
    t.tracker.stop();
    t.hide();
    t.fire('win', 'blur');
    expect(listener).not.toHaveBeenCalled();
    expect(t.changes).toEqual([]);
  });
});

describe('focusWithActivity', () => {
  it('drops the score to 0 while away and keeps the camera score otherwise', () => {
    expect(focusWithActivity(84, { isAway: true })).toBe(0);
    expect(focusWithActivity(84, { isAway: false })).toBe(84);
    expect(focusWithActivity(84, null)).toBe(84);
  });
});
