/**
 * Focus model — one score from the camera and from how the student behaves.
 *
 * The camera score only exists while the camera is on and calibrated, so the
 * model also reads what the page itself can see, and gives a useful score
 * with no camera at all.
 *
 * Parts, each 0 to 100:
 * - camera    The smoothed camera score. Missing when the camera is off or
 *             has not reported for `cameraStaleMs`. When the camera loses the
 *             student's face it counts as 0 until the face is back.
 * - activity  Time since the last key press, click, scroll or touch. Full
 *             marks for `idleGraceMs` (reading a dense paragraph takes a
 *             while), then falling to `idleFloor` at `idleLimitMs`.
 * - pace      Scrolling progress through the reading view against the
 *             expected reading time, at the student's own pace once their
 *             baseline is learned and `READING_WPM` words a minute before. Missing
 *             until `paceWarmupMs` of reading, outside the reading view, or
 *             when the text fits without scrolling. Racing far ahead of the
 *             expected pace reads as skimming, and staying near the top
 *             long after the text should be half read reads as stalled.
 * - answers   Speed and accuracy of the last `answerWindow` quiz and game
 *             answers from the last five minutes. A right answer scores 100,
 *             a wrong one 55 (still thinking it through), and an answer in
 *             under `guessMs` scores 25 because it was probably a guess.
 *
 * The score is the weighted mean of the parts that are present, with the
 * weights in `FOCUS_WEIGHTS` (camera 4, activity 2, pace 1, answers 1). With
 * every part present the camera carries half the score, and without the
 * camera activity carries half. Time on another tab or app is always 0,
 * because the camera cannot see the screen.
 *
 * Time is passed in, so recorded traces replay in tests without a browser.
 */

import { linearRegression } from './focus-predictor';

export const FOCUS_WEIGHTS = { camera: 4, activity: 2, pace: 1, answers: 1 } as const;
export const READING_WPM = 230;

export type FocusPart = keyof typeof FOCUS_WEIGHTS;

/** away: another tab or app. idle: on the page with no input for a long while, often a phone check. */
export type FocusState = 'away' | 'idle' | 'focused' | 'drifting' | 'low';

export interface FocusReadout {
  score: number;
  state: FocusState;
  parts: Partial<Record<FocusPart, number>>;
  /** Whether the camera took part in this score. */
  usesCamera: boolean;
}

export interface FocusModelOptions {
  now?: () => number;
  cameraStaleMs?: number;
  idleGraceMs?: number;
  idleLimitMs?: number;
  idleFloor?: number;
  /** No input for this long while on the page counts as idle. */
  idleStateMs?: number;
  paceWarmupMs?: number;
  guessMs?: number;
  answerWindow?: number;
}

interface Answer {
  correct: boolean;
  ms: number;
  at: number;
}

const clamp = (value: number, lo = 0, hi = 100) => Math.min(hi, Math.max(lo, value));

export function wordCount(text: string): number {
  return (text.match(/\S+/g) ?? []).length;
}

/**
 * Expected reading time for a passage, at least 20 seconds. `wpm` is the
 * student's own pace from their baseline (see focus-baseline.ts), so a slow
 * careful reader is not marked as stalled and a fast one as skimming.
 */
export function expectedReadingMs(text: string, wpm: number = READING_WPM): number {
  const pace = Number.isFinite(wpm) && wpm > 0 ? wpm : READING_WPM;
  return Math.max(20_000, Math.round((wordCount(text) / pace) * 60_000));
}

/** Score for the time since the last input. */
export function activityScore(idleMs: number, grace = 45_000, limit = 180_000, floor = 15): number {
  if (idleMs <= grace) return 100;
  if (idleMs >= limit) return floor;
  return 100 - ((idleMs - grace) / (limit - grace)) * (100 - floor);
}

/**
 * Score for reading pace. `progress` is how far down the text the student has
 * scrolled (0 to 1), `elapsedMs` the time on the text, `expectedMs` its
 * expected reading time.
 */
export function paceScore(progress: number, elapsedMs: number, expectedMs: number): number {
  const expected = Math.min(1, elapsedMs / Math.max(1, expectedMs));
  if (expected <= 0) return 100;
  const ratio = clamp(progress, 0, 1) / expected;
  if (ratio > 2) return clamp(100 - (ratio - 2) * 40, 20);
  if (ratio < 0.5) return 40 + (ratio / 0.5) * 60;
  return 100;
}

export function answerScore(answer: { correct: boolean; ms: number }, guessMs = 1_500): number {
  if (answer.ms < guessMs) return 25;
  return answer.correct ? 100 : 55;
}

export function stateFor(score: number): FocusState {
  if (score >= 60) return 'focused';
  if (score >= 35) return 'drifting';
  return 'low';
}

export class FocusModel {
  private readonly now: () => number;
  private readonly o: Required<Omit<FocusModelOptions, 'now'>>;
  private camera: { score: number; at: number } | null = null;
  private faceMissing = false;
  private away = false;
  private lastInputAt: number;
  private reading: { expectedMs: number; startedAt: number; progress: number | null } | null = null;
  private answers: Answer[] = [];

  constructor(options: FocusModelOptions = {}) {
    this.now = options.now ?? Date.now;
    this.o = {
      cameraStaleMs: options.cameraStaleMs ?? 5_000,
      idleGraceMs: options.idleGraceMs ?? 45_000,
      idleLimitMs: options.idleLimitMs ?? 180_000,
      idleFloor: options.idleFloor ?? 15,
      idleStateMs: options.idleStateMs ?? 90_000,
      paceWarmupMs: options.paceWarmupMs ?? 20_000,
      guessMs: options.guessMs ?? 1_500,
      answerWindow: options.answerWindow ?? 6,
    };
    this.lastInputAt = this.now();
  }

  /** A key press, click, scroll or touch on the page. */
  noteInput(): void {
    this.lastInputAt = this.now();
  }

  noteAway(away: boolean): void {
    if (this.away && !away) this.lastInputAt = this.now();
    this.away = away;
  }

  /** A smoothed camera score. A reading also means the face is in view. */
  noteCamera(score: number): void {
    if (!Number.isFinite(score)) return;
    this.camera = { score: clamp(score), at: this.now() };
    this.faceMissing = false;
  }

  /** The camera lost the face (true) or found it again (false). */
  noteFaceMissing(missing: boolean): void {
    this.faceMissing = missing;
  }

  /** The camera was turned off. */
  noteCameraOff(): void {
    this.camera = null;
    this.faceMissing = false;
  }

  /** The student opened a passage in the reading view. */
  startReading(expectedMs: number): void {
    this.reading = { expectedMs: Math.max(1, expectedMs), startedAt: this.now(), progress: null };
  }

  /** The student left the reading view for flashcards, a quiz, a game or a map. */
  stopReading(): void {
    this.reading = null;
  }

  /** How far down the reading view the student is, 0 to 1. Null when the text fits without scrolling. */
  noteScroll(progress: number | null): void {
    if (!this.reading) return;
    this.reading.progress = progress === null || !Number.isFinite(progress) ? null : clamp(progress, 0, 1);
  }

  noteAnswer(correct: boolean, ms: number): void {
    if (!Number.isFinite(ms) || ms < 0) return;
    this.answers.push({ correct, ms, at: this.now() });
    if (this.answers.length > this.o.answerWindow) this.answers.shift();
  }

  /** Milliseconds since the last input, or since coming back to the page. */
  get idleMs(): number {
    return this.now() - this.lastInputAt;
  }

  read(): FocusReadout {
    const now = this.now();
    if (this.away) return { score: 0, state: 'away', parts: {}, usesCamera: false };

    const parts: Partial<Record<FocusPart, number>> = {};
    if (this.faceMissing && this.camera) parts.camera = 0;
    else if (this.camera && now - this.camera.at <= this.o.cameraStaleMs) parts.camera = this.camera.score;

    const idle = now - this.lastInputAt;
    parts.activity = activityScore(idle, this.o.idleGraceMs, this.o.idleLimitMs, this.o.idleFloor);

    if (this.reading && this.reading.progress !== null) {
      const elapsed = now - this.reading.startedAt;
      if (elapsed >= this.o.paceWarmupMs) parts.pace = paceScore(this.reading.progress, elapsed, this.reading.expectedMs);
    }

    const recent = this.answers.filter((a) => now - a.at <= 5 * 60_000);
    if (recent.length) {
      parts.answers = recent.reduce((s, a) => s + answerScore(a, this.o.guessMs), 0) / recent.length;
    }

    let total = 0;
    let weight = 0;
    for (const [part, value] of Object.entries(parts) as [FocusPart, number][]) {
      total += value * FOCUS_WEIGHTS[part];
      weight += FOCUS_WEIGHTS[part];
    }
    const score = Math.round(weight ? total / weight : 0);
    for (const key of Object.keys(parts) as FocusPart[]) parts[key] = Math.round(parts[key]!);

    // Sitting still while the camera still sees a face is how a phone check
    // looks, and without a camera a long stretch with no input is the same.
    const state: FocusState = idle >= this.o.idleStateMs ? 'idle' : stateFor(score);
    return { score, state, parts, usesCamera: parts.camera !== undefined };
  }
}

export type FocusTrend = 'rising' | 'steady' | 'declining';

/**
 * The trend of the score over the last `windowMs`. The 30 second predictor
 * reacts to sudden drops; this catches a slow drift, such as losing nine
 * points a minute for two minutes, which the predictor never flags.
 * Needs at least `windowMs / 2` of history, and a fit with r squared of 0.5.
 */
export function focusTrend(
  history: { score: number; timestamp: number }[],
  now: number,
  windowMs = 90_000,
  perMinute = 9,
): { trend: FocusTrend; perMinute: number } {
  const recent = history.filter((h) => now - h.timestamp <= windowMs);
  if (recent.length < 5 || recent[recent.length - 1].timestamp - recent[0].timestamp < windowMs / 2) {
    return { trend: 'steady', perMinute: 0 };
  }
  const start = recent[0].timestamp;
  const { slope, r2 } = linearRegression(recent.map((h) => ({ x: (h.timestamp - start) / 60_000, y: h.score })));
  const rounded = Math.round(slope * 10) / 10;
  if (r2 < 0.5 || Math.abs(slope) < perMinute) return { trend: 'steady', perMinute: rounded };
  return { trend: slope < 0 ? 'declining' : 'rising', perMinute: rounded };
}
