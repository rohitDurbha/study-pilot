import type { KeyValueStore } from '@/app/lib/document-cache';
import { focusTrend, type FocusTrend } from '@/app/lib/focus-detection/focus-model';
import type {
  EffectivenessMemory,
  LearningState,
  StateMachineConfig,
  SwitchStats,
  TransitionRecord,
} from './types';
import {
  CONTENT_TYPE_TO_STATE,
  DEFAULT_STATE_MACHINE_CONFIG,
  STATE_TO_CONTENT_TYPE,
  SWITCH_ORDER,
} from './types';

/**
 * Every focus decision on the dashboard goes through this one machine. The
 * dashboard feeds it a focus reading every few seconds and it answers with at
 * most one suggestion: a check-in when the student seems away from the screen,
 * a switch to another study tool when focus is falling or low, or a break.
 *
 * It never changes what is on screen by itself. The student follows or
 * dismisses each suggestion, and the dashboard reports what they chose and
 * which tool is open. Cooldowns keep it from nagging: one suggestion at a
 * time, a quiet spell after each, a longer one (doubling) after every
 * dismissal in a row, and at most a few in any half hour.
 *
 * It also learns which switch brings this student's focus back. Focus in the
 * 30 seconds before a switch the student made while focus was low (followed
 * or chosen themselves) is compared with the 30 seconds after it, and breaks
 * are measured the same way once the student returns. The totals are kept in
 * this browser, and the next suggestion goes to the switch that has helped
 * most, with a prior that lets untried switches be tried first.
 */

export const SWITCH_MEMORY_KEY = 'sp-focus-switches';

/** An untried switch is treated as if it had done this much good PRIOR_WEIGHT times. */
export const PRIOR_DELTA = 5;
export const PRIOR_WEIGHT = 2;
/** Older results fade once a switch has this many tries, so recent ones count more. */
export const MAX_REMEMBERED_TRIES = 20;
/** A break is offered instead of a switch only after this much study... */
export const BREAK_FROM_MEMORY_MIN_STUDY_MS = 15 * 60_000;
/** ...and only once breaks have been measured this many times. */
export const BREAK_FROM_MEMORY_MIN_TRIES = 2;
/** The window for the trend sent with a switch, long enough to tell a slide from a dip. */
export const TREND_WINDOW_MS = 3 * 60_000;
/** Points a minute that count as a clear trend over that window. */
export const TREND_PER_MINUTE = 4;
const HISTORY_MS = 5 * 60_000;

/** A switch the machine could offer, with what it has done for this student. */
export interface SwitchOption {
  type: string;
  gain: number;
  tries: number;
}

export type DecisionReason =
  | 'idle'              // No input for a long while
  | 'focus_declining'   // Prediction says focus is about to drop
  | 'focus_low'         // Focus has stayed low
  | 'focus_very_low'    // Focus has collapsed well into a study block
  | 'long_session'      // A long study block without a break
  | 'break_helped';     // Breaks have helped this student more than switches

export type FocusDecision =
  | { kind: 'check_in'; reason: 'idle' }
  | {
      kind: 'switch';
      reason: 'focus_declining' | 'focus_low';
      toState: LearningState;
      contentType: string;
      ranked: string[];
      /** Every switch, best first, for the backend to weigh against the section kind. */
      options: SwitchOption[];
      trend: FocusTrend;
      trendPerMinute: number;
      studiedMin: number;
    }
  | { kind: 'break'; reason: 'focus_very_low' | 'long_session' | 'break_helped'; studiedMin: number };

export interface FocusInput {
  score: number;
  /** The focus model reads the student as idle. */
  idle?: boolean;
  /** The predictor expects focus to fall below the low threshold soon. */
  predictedDrop?: boolean;
  /** Something else is on screen (another card), so nothing new is shown. */
  busy?: boolean;
}

export type SuggestionReply = 'accepted' | 'dismissed' | 'neutral';

interface Pending {
  decision: FocusDecision;
  at: number;
}

interface Measuring {
  fromState: LearningState;
  toState: LearningState;
  focusBefore: number;
  at: number;
}

const SWITCH_STATES = new Set<LearningState>(SWITCH_ORDER);

function cleanStats(raw: unknown): SwitchStats | null {
  if (!raw || typeof raw !== 'object') return null;
  const { tries, totalDelta } = raw as Partial<SwitchStats>;
  if (typeof tries !== 'number' || typeof totalDelta !== 'number') return null;
  if (!Number.isFinite(tries) || !Number.isFinite(totalDelta) || tries <= 0) return null;
  const t = Math.min(tries, MAX_REMEMBERED_TRIES);
  // A delta is a difference of two 0 to 100 scores.
  const d = Math.max(-100 * t, Math.min(100 * t, totalDelta * (t / tries)));
  return { tries: t, totalDelta: d };
}

/** Stored switch results, checked. Anything unreadable counts as nothing learned. */
export function parseMemory(raw: unknown): EffectivenessMemory {
  const memory: EffectivenessMemory = {};
  if (!raw || typeof raw !== 'object') return memory;
  const states = (raw as { states?: unknown }).states;
  if (!states || typeof states !== 'object') return memory;
  for (const state of [...SWITCH_ORDER, 'BREAK'] as LearningState[]) {
    const stats = cleanStats((states as Record<string, unknown>)[state]);
    if (stats) memory[state] = stats;
  }
  return memory;
}

export function readMemory(store: KeyValueStore | null): EffectivenessMemory {
  if (!store) return {};
  try {
    const raw = store.getItem(SWITCH_MEMORY_KEY);
    return raw ? parseMemory(JSON.parse(raw)) : {};
  } catch {
    return {};
  }
}

function writeMemory(store: KeyValueStore | null, memory: EffectivenessMemory): void {
  if (!store) return;
  try {
    store.setItem(SWITCH_MEMORY_KEY, JSON.stringify({ version: 1, states: memory }));
  } catch {
    // Storage full or blocked. The memory still works for this visit.
  }
}

/** The expected focus gain from a switch, pulled towards PRIOR_DELTA until it has a few tries. */
export function expectedGain(stats: SwitchStats | undefined): number {
  const tries = stats?.tries ?? 0;
  const total = stats?.totalDelta ?? 0;
  return (total + PRIOR_DELTA * PRIOR_WEIGHT) / (tries + PRIOR_WEIGHT);
}

export class AdaptiveStateMachine {
  private config: StateMachineConfig;
  private store: KeyValueStore | null;
  private memory: EffectivenessMemory;
  private history: TransitionRecord[] = [];

  private currentState: LearningState = 'READING';
  private stateEnteredAt: number;
  private studyBlockStartAt: number;
  private focusHistory: { score: number; timestamp: number }[] = [];
  private lowFocusSince: number | null = null;

  private pending: Pending | null = null;
  private acceptedAt: number | null = null;
  private suggestionTimes: number[] = [];
  private lastSuggestionAt = -Infinity;
  private dismissStreak = 0;
  private mutedUntil = -Infinity;

  private measuring: Measuring | null = null;
  private breakFocusBefore: number | null = null;
  private stateBeforeBreak: LearningState = 'READING';

  constructor(config: Partial<StateMachineConfig> = {}, store: KeyValueStore | null = null, now = Date.now()) {
    this.config = { ...DEFAULT_STATE_MACHINE_CONFIG, ...config };
    this.store = store;
    this.memory = readMemory(store);
    this.stateEnteredAt = now;
    this.studyBlockStartAt = now;
  }

  /**
   * Feed one focus reading. Returns a suggestion to show, or null. The caller
   * shows it and later reports the student's reply with respond().
   */
  update(input: FocusInput, now = Date.now()): FocusDecision | null {
    const { score } = input;
    this.focusHistory.push({ score, timestamp: now });
    this.focusHistory = this.focusHistory.filter((h) => h.timestamp > now - HISTORY_MS);
    this.suggestionTimes = this.suggestionTimes.filter((t) => t > now - 30 * 60_000);
    this.finishMeasuring(now);

    if (this.pending && now - this.pending.at > this.config.pendingExpiryMs) this.pending = null;
    if (this.currentState === 'BREAK') return null;

    if (score < this.config.lowFocusThreshold) {
      if (this.lowFocusSince === null) this.lowFocusSince = now;
    } else {
      this.lowFocusSince = null;
    }

    const decision = this.decide(input, now);
    if (!decision || input.busy || !this.canSuggest(decision, now)) return null;

    this.pending = { decision, at: now };
    this.lastSuggestionAt = now;
    this.suggestionTimes.push(now);
    this.lowFocusSince = null;
    return decision;
  }

  private decide(input: FocusInput, now: number): FocusDecision | null {
    const studiedMs = now - this.studyBlockStartAt;
    const studiedMin = Math.round(studiedMs / 60_000);

    if (input.idle) return { kind: 'check_in', reason: 'idle' };

    if (input.score < this.config.veryLowFocusThreshold && studiedMs >= this.config.veryLowMinStudyMs) {
      return { kind: 'break', reason: 'focus_very_low', studiedMin };
    }
    if (studiedMs >= this.config.breakSuggestAfterMs) {
      return { kind: 'break', reason: 'long_session', studiedMin };
    }

    const sustainedLow = this.lowFocusSince !== null && now - this.lowFocusSince >= this.config.sustainedLowDurationMs;
    const declining = !!input.predictedDrop && input.score >= this.config.lowFocusThreshold;
    if (!sustainedLow && !declining) return null;

    const ranked = this.rankSwitches();
    if (ranked.length === 0) return null;

    const breakStats = this.memory.BREAK;
    if (
      sustainedLow &&
      studiedMs >= BREAK_FROM_MEMORY_MIN_STUDY_MS &&
      (breakStats?.tries ?? 0) >= BREAK_FROM_MEMORY_MIN_TRIES &&
      expectedGain(breakStats) > expectedGain(this.memory[ranked[0]])
    ) {
      return { kind: 'break', reason: 'break_helped', studiedMin };
    }

    const { trend, perMinute } = focusTrend(this.focusHistory, now, TREND_WINDOW_MS, TREND_PER_MINUTE);
    return {
      kind: 'switch',
      reason: sustainedLow ? 'focus_low' : 'focus_declining',
      toState: ranked[0],
      contentType: STATE_TO_CONTENT_TYPE[ranked[0]],
      ranked: ranked.map((s) => STATE_TO_CONTENT_TYPE[s]),
      options: ranked.map((s) => ({
        type: STATE_TO_CONTENT_TYPE[s],
        gain: Math.round(expectedGain(this.memory[s]) * 10) / 10,
        tries: Math.round(this.memory[s]?.tries ?? 0),
      })),
      trend,
      trendPerMinute: perMinute,
      studiedMin,
    };
  }

  private canSuggest(decision: FocusDecision, now: number): boolean {
    if (this.pending) return false;
    if (now - this.lastSuggestionAt < this.config.suggestionCooldownMs) return false;
    if (now < this.mutedUntil) return false;
    if (this.suggestionTimes.length >= this.config.maxSuggestionsPerWindow) return false;
    // A check-in is about the student, not the tool, so it does not wait for the dwell time.
    if (decision.kind !== 'check_in' && now - this.stateEnteredAt < this.config.minDwellTimeMs) return false;
    return true;
  }

  /** Switches other than the open tool, best first. */
  rankSwitches(): LearningState[] {
    const start = SWITCH_ORDER.indexOf(this.currentState) + 1;
    // Untried switches tie, so they follow the usual order from the open tool onwards.
    const order = [...SWITCH_ORDER.slice(start), ...SWITCH_ORDER.slice(0, start)]
      .filter((s) => s !== this.currentState);
    return order
      .map((state, i) => ({ state, i, gain: expectedGain(this.memory[state]) }))
      .sort((a, b) => b.gain - a.gain || a.i - b.i)
      .map((c) => c.state);
  }

  /** The student answered the open suggestion. Dismissals in a row push the next one further away. */
  respond(reply: SuggestionReply, now = Date.now()): void {
    if (!this.pending) return;
    const { decision } = this.pending;
    this.pending = null;
    if (reply === 'accepted') {
      this.dismissStreak = 0;
      if (decision.kind === 'switch') this.acceptedAt = now;
    } else if (reply === 'dismissed') {
      this.dismissStreak += 1;
      const backoff = Math.min(
        this.config.maxDismissBackoffMs,
        this.config.dismissBackoffMs * 2 ** (this.dismissStreak - 1),
      );
      this.mutedUntil = now + backoff;
      // "Keep going" after a break suggestion starts a new study block, so the
      // break is not offered again a few minutes later.
      if (decision.kind === 'break') this.studyBlockStartAt = now;
    }
  }

  /** The open study tool changed, by a suggestion or by the student. */
  noteContent(contentType: string, now = Date.now()): void {
    const next = CONTENT_TYPE_TO_STATE[contentType];
    if (!next || next === 'BREAK' || next === this.currentState) return;
    const followed = this.acceptedAt !== null && now - this.acceptedAt <= this.config.acceptWindowMs;
    this.acceptedAt = null;
    const focusBefore = this.averageFocus(now, 30_000);
    // Only a switch made while focus was low says whether it brings focus back.
    if (SWITCH_STATES.has(next) && focusBefore !== null && (followed || focusBefore < this.config.lowFocusThreshold)) {
      this.measuring = { fromState: this.currentState, toState: next, focusBefore, at: now };
    } else {
      this.measuring = null;
    }
    this.currentState = next;
    this.stateEnteredAt = now;
    this.lowFocusSince = null;
  }

  startBreak(now = Date.now()): void {
    if (this.currentState === 'BREAK') return;
    this.pending = null;
    this.measuring = null;
    this.breakFocusBefore = this.averageFocus(now, 30_000);
    this.stateBeforeBreak = this.currentState;
    this.currentState = 'BREAK';
    this.stateEnteredAt = now;
  }

  /** Back from a break, taken or skipped. A new study block starts, and the break is measured. */
  endBreak(now = Date.now()): void {
    if (this.currentState !== 'BREAK') return;
    this.currentState = this.stateBeforeBreak;
    this.stateEnteredAt = now;
    this.studyBlockStartAt = now;
    this.lowFocusSince = null;
    this.focusHistory = [];
    if (this.breakFocusBefore !== null && this.breakFocusBefore < this.config.lowFocusThreshold) {
      this.measuring = { fromState: this.stateBeforeBreak, toState: 'BREAK', focusBefore: this.breakFocusBefore, at: now };
    }
    this.breakFocusBefore = null;
  }

  /** The student left the page. Focus while away says nothing about the open tool. */
  noteAwayStart(): void {
    this.measuring = null;
    this.lowFocusSince = null;
  }

  /** Back on the page. A long time away counts as a break for the study block. */
  noteAwayEnd(awayMs: number, now = Date.now()): void {
    if (awayMs >= 5 * 60_000) this.studyBlockStartAt = now;
    this.focusHistory = [];
  }

  private finishMeasuring(now: number): void {
    const m = this.measuring;
    if (!m || now - m.at < this.config.measureAfterMs) return;
    this.measuring = null;
    const after = this.focusHistory.filter((h) => h.timestamp > m.at && h.timestamp <= now);
    if (after.length < 3) return;
    const focusAfter = Math.round(after.reduce((sum, h) => sum + h.score, 0) / after.length);
    const record: TransitionRecord = {
      fromState: m.fromState,
      toState: m.toState,
      focusBefore: m.focusBefore,
      focusAfter,
      delta: focusAfter - m.focusBefore,
      timestamp: m.at,
    };
    this.history.push(record);
    const old = this.memory[m.toState] ?? { tries: 0, totalDelta: 0 };
    let tries = old.tries + 1;
    let totalDelta = old.totalDelta + record.delta;
    if (tries > MAX_REMEMBERED_TRIES) {
      totalDelta *= MAX_REMEMBERED_TRIES / tries;
      tries = MAX_REMEMBERED_TRIES;
    }
    this.memory = { ...this.memory, [m.toState]: { tries, totalDelta } };
    writeMemory(this.store, this.memory);
  }

  private averageFocus(now: number, windowMs: number): number | null {
    const recent = this.focusHistory.filter((h) => h.timestamp > now - windowMs);
    if (recent.length === 0) return null;
    return Math.round(recent.reduce((sum, h) => sum + h.score, 0) / recent.length);
  }

  getCurrentState(): LearningState {
    return this.currentState;
  }

  getCurrentContentType(): string {
    return STATE_TO_CONTENT_TYPE[this.currentState];
  }

  /** What each switch has done for this student, as stored. */
  getMemory(): EffectivenessMemory {
    return { ...this.memory };
  }

  /** The switches measured during this visit. */
  getTransitionHistory(): TransitionRecord[] {
    return [...this.history];
  }

  /** The switch that has helped this student most, once it has been measured at least twice. */
  bestKnownSwitch(): LearningState | null {
    let best: LearningState | null = null;
    let bestGain = -Infinity;
    for (const state of [...SWITCH_ORDER, 'BREAK'] as LearningState[]) {
      const stats = this.memory[state];
      if (!stats || stats.tries < 2) continue;
      const gain = stats.totalDelta / stats.tries;
      if (gain > 0 && gain > bestGain) {
        best = state;
        bestGain = gain;
      }
    }
    return best;
  }
}
