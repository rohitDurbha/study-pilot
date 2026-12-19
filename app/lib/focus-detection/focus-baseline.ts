/**
 * Focus baseline — what is normal for this student.
 *
 * People blink, hold their eyes and read at very different rates, so fixed
 * numbers (17 blinks a minute, 230 words a minute) mark some students down
 * for how they are rather than for losing focus. During the first two minutes
 * of on-page study time, the collector learns:
 *
 * - readingWpm   Words a minute through the reading view, from how far the
 *                student scrolled and how long it took. A stretch counts when
 *                it ran at least `minStretchMs` and covered at least
 *                `minStretchProgress` of a section, and the median of the
 *                stretches is kept. Time on another tab ends a stretch.
 * - ear          Median eye openness while the eyes are open and the head
 *                faces the screen (camera only).
 * - gazeCenter   Median iris position for the same frames (camera only).
 * - blinkRate    Median blink rate once the camera has watched for a minute
 *                (camera only).
 *
 * The baseline is kept in this browser with every storage access guarded. A
 * part that could not be measured stays null, and the collector runs again in
 * a later session to fill it, keeping the parts already learned. Every value
 * is held inside `BASELINE_LIMITS`, so one odd session cannot push the score
 * far from the defaults.
 *
 * Time is passed in, so traces replay in tests without a browser.
 */

import type { KeyValueStore } from '@/app/lib/document-cache';
import type { CalibrationData, FocusSignals } from './types';

export const BASELINE_KEY = 'sp-focus-baseline';
/** On-page study time the collector watches before it saves a baseline. */
export const CALIBRATION_MS = 120_000;

export const BASELINE_LIMITS = {
  readingWpm: [100, 500],
  ear: [0.15, 0.45],
  gaze: [0.2, 0.8],
  blinkRate: [4, 40],
} as const;

export interface FocusBaseline {
  version: 1;
  readingWpm: number | null;
  ear: number | null;
  gazeCenter: { x: number; y: number } | null;
  blinkRate: number | null;
  savedAt: number;
}

export interface BaselineOptions {
  now?: () => number;
  calibrationMs?: number;
  minStretchMs?: number;
  minStretchProgress?: number;
  /** Camera samples needed before eye and gaze parts are kept. */
  minCameraSamples?: number;
  /** Camera time needed before the blink rate is trusted. */
  blinkWarmupMs?: number;
}

const clampTo = (value: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, value));

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** A stored baseline, checked and held inside the limits. Null when missing or unreadable. */
export function parseBaseline(raw: unknown): FocusBaseline | null {
  if (!raw || typeof raw !== 'object') return null;
  const b = raw as Record<string, unknown>;
  if (b.version !== 1) return null;
  const gaze = b.gazeCenter as Record<string, unknown> | null | undefined;
  const baseline: FocusBaseline = {
    version: 1,
    readingWpm: finite(b.readingWpm) ? Math.round(clampTo(b.readingWpm, BASELINE_LIMITS.readingWpm)) : null,
    ear: finite(b.ear) ? clampTo(b.ear, BASELINE_LIMITS.ear) : null,
    gazeCenter:
      gaze && finite(gaze.x) && finite(gaze.y)
        ? { x: clampTo(gaze.x, BASELINE_LIMITS.gaze), y: clampTo(gaze.y, BASELINE_LIMITS.gaze) }
        : null,
    blinkRate: finite(b.blinkRate) ? clampTo(b.blinkRate, BASELINE_LIMITS.blinkRate) : null,
    savedAt: finite(b.savedAt) ? b.savedAt : 0,
  };
  return hasAnyPart(baseline) ? baseline : null;
}

export function hasAnyPart(b: FocusBaseline): boolean {
  return b.readingWpm !== null || b.ear !== null || b.gazeCenter !== null || b.blinkRate !== null;
}

export function hasCameraParts(b: FocusBaseline | null): boolean {
  return !!b && b.ear !== null && b.gazeCenter !== null;
}

/** Whether there is still something to learn: the reading pace, or the camera parts while the camera is on. */
export function needsCalibration(b: FocusBaseline | null, cameraOn: boolean): boolean {
  if (!b || b.readingWpm === null) return true;
  return cameraOn && (!hasCameraParts(b) || b.blinkRate === null);
}

/** The old baseline with its missing parts filled from the new one. Parts already learned stay. */
export function mergeBaseline(old: FocusBaseline | null, fresh: FocusBaseline): FocusBaseline {
  if (!old) return fresh;
  return {
    version: 1,
    readingWpm: old.readingWpm ?? fresh.readingWpm,
    ear: old.ear ?? fresh.ear,
    gazeCenter: old.gazeCenter ?? fresh.gazeCenter,
    blinkRate: old.blinkRate ?? fresh.blinkRate,
    savedAt: fresh.savedAt,
  };
}

/** The camera parts in the shape the focus engine uses, or null until they are learned. */
export function cameraCalibration(b: FocusBaseline | null): CalibrationData | null {
  if (!b || !hasCameraParts(b)) return null;
  return {
    baselineEar: b.ear!,
    baselineGazeCenter: b.gazeCenter!,
    baselineBlinkRate: b.blinkRate ?? 17,
    isCalibrated: true,
  };
}

export function readBaseline(store: KeyValueStore | null): FocusBaseline | null {
  if (!store) return null;
  try {
    const raw = store.getItem(BASELINE_KEY);
    return raw ? parseBaseline(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function writeBaseline(store: KeyValueStore | null, baseline: FocusBaseline): void {
  if (!store) return;
  try {
    store.setItem(BASELINE_KEY, JSON.stringify(baseline));
  } catch {
    // Full or blocked storage: the baseline is simply learned again next time.
  }
}

export function forgetBaseline(store: (KeyValueStore & { removeItem?(key: string): void }) | null): void {
  if (!store) return;
  try {
    if (store.removeItem) store.removeItem(BASELINE_KEY);
    else store.setItem(BASELINE_KEY, '');
  } catch {
    // Nothing to do; a broken store has nothing saved either.
  }
}

interface Stretch {
  words: number;
  startedAt: number;
  startProgress: number;
  progress: number;
  /** When the progress last moved forward, so idle time after the last scroll does not count. */
  movedAt: number;
}

/** Collects a baseline over the first `calibrationMs` of on-page study time. */
export class BaselineCollector {
  private readonly now: () => number;
  private readonly o: Required<Omit<BaselineOptions, 'now'>>;
  private activeMs = 0;
  private lastTick: number | null = null;
  private away = false;
  private stretch: Stretch | null = null;
  private paces: number[] = [];
  private ears: number[] = [];
  private gazeX: number[] = [];
  private gazeY: number[] = [];
  private blinks: number[] = [];
  private cameraSince: number | null = null;
  private done = false;

  constructor(options: BaselineOptions = {}) {
    this.now = options.now ?? Date.now;
    this.o = {
      calibrationMs: options.calibrationMs ?? CALIBRATION_MS,
      minStretchMs: options.minStretchMs ?? 30_000,
      minStretchProgress: options.minStretchProgress ?? 0.15,
      minCameraSamples: options.minCameraSamples ?? 20,
      blinkWarmupMs: options.blinkWarmupMs ?? 60_000,
    };
  }

  get finished(): boolean {
    return this.done;
  }

  /** Share of the calibration time watched so far, 0 to 1. */
  get progress(): number {
    return Math.min(1, this.activeMs / this.o.calibrationMs);
  }

  /**
   * Count on-page time since the last tick. Call it often (every few seconds)
   * while a session is open. A gap longer than 15 seconds counts as 15, so a
   * sleeping laptop does not finish the calibration on its own. Returns true
   * once the calibration time is reached.
   */
  tick(): boolean {
    const now = this.now();
    if (this.lastTick !== null && !this.away && !this.done) {
      this.activeMs += Math.min(15_000, Math.max(0, now - this.lastTick));
    }
    this.lastTick = now;
    return !this.done && this.activeMs >= this.o.calibrationMs;
  }

  /** The tab was hidden or the window lost focus (true), or the student came back (false). */
  noteAway(away: boolean): void {
    if (away === this.away) return;
    this.tick();
    this.away = away;
    if (away) {
      this.closeStretch();
    } else if (this.stretch) {
      // Reading picks up from where the student left it.
      const now = this.now();
      this.stretch = { ...this.stretch, startedAt: now, startProgress: this.stretch.progress, movedAt: now };
    }
  }

  /** The reading view opened a passage with this many words. */
  startReading(words: number): void {
    this.closeStretch();
    if (!(words > 0)) return;
    const now = this.now();
    this.stretch = { words, startedAt: now, startProgress: 0, progress: 0, movedAt: now };
  }

  /** How far down the passage the student is, 0 to 1. Null when the text fits without scrolling. */
  noteScroll(progress: number | null): void {
    if (!this.stretch) return;
    if (progress === null || !Number.isFinite(progress)) {
      // Nothing to measure in a passage that never scrolls.
      this.stretch = null;
      return;
    }
    const p = Math.min(1, Math.max(0, progress));
    if (p > this.stretch.progress) {
      this.stretch.progress = p;
      this.stretch.movedAt = this.now();
    }
  }

  stopReading(): void {
    this.closeStretch();
  }

  /** One frame of camera signals with the face in view. */
  noteCamera(signals: FocusSignals): void {
    const gaze = signals.gaze;
    if (this.done || this.away || !signals.facePresent) return;
    const now = this.now();
    if (this.cameraSince === null) this.cameraSince = now;
    // Only frames that look at the screen with open eyes say what normal looks like.
    if (signals.headPoseDeviation < 0.25 && signals.ear >= 0.19) {
      this.ears.push(signals.ear);
      if (gaze && Number.isFinite(gaze.x) && Number.isFinite(gaze.y)) {
        this.gazeX.push(gaze.x);
        this.gazeY.push(gaze.y);
      }
    }
    if (now - this.cameraSince >= this.o.blinkWarmupMs && Number.isFinite(signals.blinkRate)) {
      this.blinks.push(signals.blinkRate);
    }
  }

  /** The camera was turned off. Its samples so far are kept. */
  noteCameraOff(): void {
    this.cameraSince = null;
  }

  /** Stop collecting and return what was learned. */
  finish(): FocusBaseline {
    this.closeStretch();
    this.done = true;
    const enoughCamera = this.ears.length >= this.o.minCameraSamples;
    const enoughGaze = this.gazeX.length >= this.o.minCameraSamples;
    const wpm = median(this.paces);
    const ear = enoughCamera ? median(this.ears) : null;
    const blink = median(this.blinks);
    return {
      version: 1,
      readingWpm: wpm === null ? null : Math.round(clampTo(wpm, BASELINE_LIMITS.readingWpm)),
      ear: ear === null ? null : clampTo(ear, BASELINE_LIMITS.ear),
      gazeCenter: enoughGaze
        ? { x: clampTo(median(this.gazeX)!, BASELINE_LIMITS.gaze), y: clampTo(median(this.gazeY)!, BASELINE_LIMITS.gaze) }
        : null,
      blinkRate: blink === null ? null : clampTo(blink, BASELINE_LIMITS.blinkRate),
      savedAt: this.now(),
    };
  }

  private closeStretch(): void {
    const s = this.stretch;
    this.stretch = null;
    if (!s || this.done) return;
    const covered = s.progress - s.startProgress;
    const ms = s.movedAt - s.startedAt;
    if (ms < this.o.minStretchMs || covered < this.o.minStretchProgress) return;
    const wpm = (s.words * covered) / (ms / 60_000);
    // Far outside normal reading is skimming or a stuck scroll, not a pace.
    if (wpm < 60 || wpm > 900) return;
    this.paces.push(wpm);
  }
}

/**
 * One line for the focus panel about the baseline. Null when there is
 * nothing to say (no session yet and nothing learned).
 */
export function baselineStatus(progress: number | null, readingWpm: number | null): string | null {
  if (progress !== null) {
    const left = Math.max(0, Math.ceil(((1 - progress) * CALIBRATION_MS) / 60_000));
    return left > 1
      ? `Getting to know how you read. About ${left} minutes to go.`
      : 'Getting to know how you read. Almost done.';
  }
  if (readingWpm !== null) return `Tuned to your reading pace of about ${readingWpm} words a minute.`;
  return null;
}
