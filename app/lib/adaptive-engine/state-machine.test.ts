import { describe, expect, it } from 'vitest';
import {
  AdaptiveStateMachine,
  BREAK_FROM_MEMORY_MIN_STUDY_MS,
  SWITCH_MEMORY_KEY,
  expectedGain,
  parseMemory,
  readMemory,
  type FocusDecision,
  type FocusInput,
} from './state-machine';
import type { KeyValueStore } from '@/app/lib/document-cache';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const STEP = 5 * SECOND; // the dashboard reads the focus model every 5 seconds

function memoryStore(initial: Record<string, string> = {}): KeyValueStore & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (key) => (key in data ? data[key] : null),
    setItem: (key, value) => { data[key] = value; },
  };
}

// A clock the tests move by hand, so nothing depends on timers.
class Harness {
  now = 0;
  machine: AdaptiveStateMachine;
  constructor(store: KeyValueStore | null = null, config = {}) {
    this.machine = new AdaptiveStateMachine(config, store, this.now);
  }

  /** Feeds a reading every 5 seconds for `ms` and returns every suggestion with its time. */
  feed(input: FocusInput | ((t: number) => FocusInput), ms: number) {
    const out: (FocusDecision & { at: number })[] = [];
    for (let t = 0; t < ms; t += STEP) {
      this.now += STEP;
      const reading = typeof input === 'function' ? input(t) : input;
      const decision = this.machine.update(reading, this.now);
      if (decision) out.push({ ...decision, at: this.now });
    }
    return out;
  }

  /** Feeds readings until the first suggestion, or null after `maxMs`. */
  untilSuggestion(input: FocusInput, maxMs: number) {
    for (let t = 0; t < maxMs; t += STEP) {
      this.now += STEP;
      const decision = this.machine.update(input, this.now);
      if (decision) return { ...decision, at: this.now };
    }
    return null;
  }

  respond(reply: 'accepted' | 'dismissed' | 'neutral') {
    this.machine.respond(reply, this.now);
  }

  open(contentType: string) {
    this.machine.noteContent(contentType, this.now);
  }
}

/** Low focus until a switch is followed, then the focus that switch brings. */
function trySwitch(h: Harness, focusAfter: number) {
  const decision = h.untilSuggestion({ score: 20 }, 2 * MINUTE);
  if (!decision || decision.kind !== 'switch') throw new Error('no switch was suggested');
  h.respond('accepted');
  h.open(decision.contentType);
  h.feed({ score: focusAfter }, 40 * SECOND);
  return decision.contentType;
}

describe('AdaptiveStateMachine', () => {
  it('starts on reading and stays quiet while focus is good', () => {
    const h = new Harness();
    expect(h.machine.getCurrentContentType()).toBe('text');
    expect(h.feed({ score: 80 }, 20 * MINUTE)).toEqual([]);
  });

  it('suggests a switch after focus stays low, but not before the dwell time', () => {
    const h = new Harness();
    const [first] = h.feed({ score: 20 }, MINUTE);
    expect(first).toMatchObject({ kind: 'switch', reason: 'focus_low', contentType: 'mindmap' });
    expect(first.at).toBeGreaterThanOrEqual(30 * SECOND);
    if (first.kind === 'switch') expect(first.ranked).toEqual(['mindmap', 'flipcard', 'quiz', 'mini-game']);
  });

  it('acts on a predicted drop before focus is actually low', () => {
    const h = new Harness();
    h.feed({ score: 70 }, MINUTE);
    const [decision] = h.feed({ score: 50, predictedDrop: true }, 10 * SECOND);
    expect(decision).toMatchObject({ kind: 'switch', reason: 'focus_declining' });
  });

  it('checks in on an idle student without waiting for the dwell time', () => {
    const h = new Harness();
    const [decision] = h.feed({ score: 40, idle: true }, 10 * SECOND);
    expect(decision).toEqual({ kind: 'check_in', reason: 'idle', at: 5 * SECOND });
  });

  it('shows one suggestion at a time and stays quiet while another card is up', () => {
    const h = new Harness();
    expect(h.feed({ score: 20, busy: true }, 2 * MINUTE)).toEqual([]);
    const shown = h.feed({ score: 20 }, 2 * MINUTE);
    expect(shown).toHaveLength(1); // unanswered, so nothing more until it expires
  });

  it('waits out the cooldown between suggestions the student answered', () => {
    const h = new Harness();
    const times: number[] = [];
    for (let i = 0; i < 3; i++) {
      const d = h.untilSuggestion({ score: 20 }, 3 * MINUTE);
      if (!d) break;
      times.push(d.at);
      h.respond('neutral');
    }
    for (let i = 1; i < times.length; i++) expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(90 * SECOND);
  });

  it('backs off further after every dismissal in a row', () => {
    const h = new Harness();
    const times: number[] = [];
    for (let i = 0; i < 4; i++) {
      const d = h.untilSuggestion({ score: 20 }, 20 * MINUTE);
      if (!d) break;
      expect(d.kind).toBe('switch');
      times.push(d.at);
      h.respond('dismissed');
    }
    expect(times).toHaveLength(4);
    const gaps = times.slice(1).map((t, i) => t - times[i]);
    expect(gaps[0]).toBeGreaterThanOrEqual(2 * MINUTE);
    expect(gaps[1]).toBeGreaterThanOrEqual(4 * MINUTE);
    expect(gaps[2]).toBeGreaterThanOrEqual(8 * MINUTE);
  });

  it('never makes more than four suggestions in half an hour', () => {
    const h = new Harness(null, { breakSuggestAfterMs: Infinity });
    let count = 0;
    for (let t = 0; t < 30 * MINUTE; t += STEP) {
      h.now += STEP;
      if (h.machine.update({ score: 20 }, h.now)) {
        count++;
        h.machine.respond('accepted', h.now);
      }
    }
    expect(count).toBe(4);
  });

  it('suggests a break after twenty five minutes of study, and keep going starts a new block', () => {
    const h = new Harness();
    const breaks = h.feed({ score: 80 }, 26 * MINUTE);
    expect(breaks).toHaveLength(1);
    expect(breaks[0]).toMatchObject({ kind: 'break', reason: 'long_session', studiedMin: 25 });
    h.respond('dismissed');
    expect(h.feed({ score: 80 }, 20 * MINUTE)).toEqual([]);
  });

  it('suggests a break rather than a switch when focus collapses well into a block', () => {
    const h = new Harness();
    h.feed({ score: 80 }, 6 * MINUTE);
    const [decision] = h.feed({ score: 5 }, MINUTE);
    expect(decision).toMatchObject({ kind: 'break', reason: 'focus_very_low' });
  });

  it('says nothing during a break and restarts the study clock when it ends', () => {
    const h = new Harness();
    h.feed({ score: 80 }, 20 * MINUTE);
    h.machine.startBreak(h.now);
    expect(h.feed({ score: 0 }, 10 * MINUTE)).toEqual([]);
    h.machine.endBreak(h.now);
    expect(h.machine.getCurrentState()).toBe('READING');
    expect(h.feed({ score: 80 }, 20 * MINUTE)).toEqual([]);
  });

  it('learns which switch brings this student back and suggests it first', () => {
    const store = memoryStore();
    const h = new Harness(store);
    // Mind maps do nothing for this student, flashcards help a lot.
    expect(trySwitch(h, 20)).toBe('mindmap');
    expect(trySwitch(h, 85)).toBe('flipcard');
    h.open('text');
    h.feed({ score: 80 }, MINUTE);

    const memory = h.machine.getMemory();
    expect(memory.VISUAL).toEqual({ tries: 1, totalDelta: 0 });
    expect(memory.RECALL?.tries).toBe(1);
    expect(memory.RECALL!.totalDelta).toBeGreaterThan(50);

    const [next] = h.feed({ score: 20 }, 2 * MINUTE);
    expect(next).toMatchObject({ kind: 'switch', contentType: 'flipcard' });
    if (next.kind === 'switch') expect(next.ranked.indexOf('mindmap')).toBeGreaterThan(next.ranked.indexOf('quiz'));

    // The next visit starts from what was learned.
    expect(JSON.parse(store.data[SWITCH_MEMORY_KEY]).states.RECALL.tries).toBe(1);
    const again = new AdaptiveStateMachine({}, store, 0);
    expect(again.rankSwitches()[0]).toBe('RECALL');
  });

  it('learns from a switch the student chose while focus was low, but not from one made while focused', () => {
    const h = new Harness();
    h.feed({ score: 80 }, MINUTE);
    h.open('quiz');
    h.feed({ score: 80 }, MINUTE);
    expect(h.machine.getMemory()).toEqual({});

    h.feed({ score: 25, busy: true }, 40 * SECOND);
    h.open('mini-game');
    h.feed({ score: 70 }, 40 * SECOND);
    expect(h.machine.getMemory().GAME).toEqual({ tries: 1, totalDelta: 45 });
    expect(h.machine.getTransitionHistory()[0]).toMatchObject({ fromState: 'TESTING', toState: 'GAME', focusBefore: 25, focusAfter: 70 });
  });

  it('drops a measurement when the student leaves the page', () => {
    const h = new Harness();
    h.feed({ score: 25, busy: true }, 40 * SECOND);
    h.open('flipcard');
    h.machine.noteAwayStart();
    h.machine.noteAwayEnd(20 * SECOND, h.now);
    h.feed({ score: 70 }, 40 * SECOND);
    expect(h.machine.getMemory()).toEqual({});
  });

  it('offers a break when breaks have helped this student more than any switch', () => {
    const h = new Harness();
    for (let i = 0; i < 2; i++) {
      h.feed({ score: 20, busy: true }, 40 * SECOND);
      h.machine.startBreak(h.now);
      h.now += 5 * MINUTE;
      h.machine.endBreak(h.now);
      h.feed({ score: 90 }, 40 * SECOND);
    }
    expect(h.machine.getMemory().BREAK?.tries).toBe(2);
    expect(h.machine.bestKnownSwitch()).toBe('BREAK');

    h.feed({ score: 80 }, BREAK_FROM_MEMORY_MIN_STUDY_MS);
    const [decision] = h.feed({ score: 20 }, MINUTE);
    expect(decision).toMatchObject({ kind: 'break', reason: 'break_helped' });
  });

  it('treats a missing, broken or out of range memory as nothing learned', () => {
    expect(readMemory(null)).toEqual({});
    expect(readMemory(memoryStore({ [SWITCH_MEMORY_KEY]: '{not json' }))).toEqual({});
    const throwing: KeyValueStore = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
    expect(readMemory(throwing)).toEqual({});
    expect(() => new AdaptiveStateMachine({}, throwing).update({ score: 50 })).not.toThrow();

    const parsed = parseMemory({ states: { RECALL: { tries: 40, totalDelta: 400 }, GAME: { tries: -1, totalDelta: 3 }, BOGUS: { tries: 1, totalDelta: 1 }, VISUAL: { tries: 1, totalDelta: 9e9 } } });
    expect(parsed).toEqual({ RECALL: { tries: 20, totalDelta: 200 }, VISUAL: { tries: 1, totalDelta: 100 } });
  });

  it('sends the learned gain of every switch, the trend and the study time with a switch', () => {
    const h = new Harness();
    trySwitch(h, 85); // mind maps help this student
    h.open('text');
    h.feed({ score: 80 }, 3 * MINUTE);
    // A slow slide of about 15 points a minute over three minutes.
    let d: FocusDecision | null = null;
    for (let t = 0; t < 4 * MINUTE && !d; t += STEP) {
      h.now += STEP;
      d = h.machine.update({ score: Math.max(0, 80 - (t / MINUTE) * 15) }, h.now);
    }
    expect(d).toMatchObject({ kind: 'switch', trend: 'declining', contentType: 'mindmap' });
    if (d?.kind !== 'switch') return;
    expect(d.trendPerMinute).toBeLessThan(-10);
    expect(d.studiedMin).toBeGreaterThanOrEqual(5);
    expect(d.options[0]).toEqual({ type: 'mindmap', gain: expect.any(Number), tries: 1 });
    expect(d.options[0].gain).toBeGreaterThan(5);
    expect(d.options.map((o) => o.type)).toEqual(d.ranked);
    expect(d.options.slice(1).every((o) => o.gain === 5 && o.tries === 0)).toBe(true);
  });

  it('reads a short dip as a steady trend', () => {
    const h = new Harness();
    h.feed({ score: 75 }, 3 * MINUTE);
    const d = h.untilSuggestion({ score: 20 }, MINUTE);
    expect(d).toMatchObject({ kind: 'switch', reason: 'focus_low' });
    if (d?.kind === 'switch') expect(d.trend).not.toBe('declining');
  });

  it('pulls a switch with few tries towards the prior', () => {
    expect(expectedGain(undefined)).toBe(5);
    expect(expectedGain({ tries: 1, totalDelta: -10 })).toBe(0);
    expect(expectedGain({ tries: 10, totalDelta: 200 })).toBeCloseTo(17.5);
  });
});
