/**
 * Records a study session for the backend's session report.
 *
 * The focus engine updates the score several times a second, so the recorder
 * keeps one reading every `sampleMs` and sends them in batches with the
 * content switches made since the last batch. Time away from the screen (the
 * camera losing the student, a hidden tab, the "Still with us?" prompt) is
 * timed once even when several of those report it, and sent as a distraction.
 * Once the focus model has given a reading, time away also counts as a focus
 * of 0, one reading for every `sampleMs` away, because nothing on the page
 * can see what the student is doing on another tab or app. The focus model
 * scores from behaviour when the camera is off, so this now applies without
 * a camera too.
 *
 * The network is passed in, so the logic runs in tests without a browser.
 */

export type ContentType = 'text' | 'flipcard' | 'quiz' | 'mindmap' | 'mini-game';

export interface FocusReading {
  score: number;
  contentType: string;
  sectionId?: string;
}

export interface ContentSwitch {
  from: string;
  to: string;
  focus?: number;
}

export interface SessionSummary {
  total_duration_min: number;
  focused_time_min: number;
  focus_percentage: number;
  avg_focus_score: number;
  distraction_count: number;
  avg_distraction_sec: number;
  content_switches: number;
  content_effectiveness: Record<string, { avg_focus: number; time_pct: number }>;
}

/** What the session report draws as a focus timeline. Times are ms from the session start. */
export interface FocusTimeline {
  durationMs: number;
  points: { t: number; score: number }[];
  away: { start: number; end: number }[];
  switches: { t: number; from: string; to: string; at: number }[];
}

/** The most points a timeline keeps. Past this every other point is dropped. */
export const MAX_TIMELINE_POINTS = 480;

export interface SessionTransport {
  sendReadings(sessionId: string, events: FocusReading[], switches: ContentSwitch[], keepalive?: boolean): Promise<unknown>;
  sendDistraction(sessionId: string, durationSec: number, keepalive?: boolean): Promise<unknown>;
  end(sessionId: string, keepalive?: boolean): Promise<SessionSummary>;
}

export interface RecorderOptions {
  /** How often to keep a focus reading. */
  sampleMs?: number;
  /** Send a batch once this many readings are waiting. */
  batchSize?: number;
  /** Away stretches shorter than this are glances, not distractions. */
  minAwayMs?: number;
  /** Most zero readings one stretch away adds, so a long absence fits in a batch. */
  maxAwayReadings?: number;
  now?: () => number;
}

export class SessionRecorder {
  private sessionId: string | null = null;
  private readings: FocusReading[] = [];
  private switches: ContentSwitch[] = [];
  private contentType: string = 'text';
  private lastSampleAt: number | null = null;
  private lastScore: number | null = null;
  private lastSectionId: string | null = null;
  private awaySince: number | null = null;
  private sending: Promise<unknown> = Promise.resolve();
  private startedAt = 0;
  private timeline: FocusTimeline = { durationMs: 0, points: [], away: [], switches: [] };
  private finishedTimeline: FocusTimeline | null = null;
  private readonly sampleMs: number;
  private readonly batchSize: number;
  private readonly minAwayMs: number;
  private readonly maxAwayReadings: number;
  private readonly now: () => number;

  constructor(private transport: SessionTransport, options: RecorderOptions = {}) {
    this.sampleMs = options.sampleMs ?? 15_000;
    this.batchSize = options.batchSize ?? 4;
    this.minAwayMs = options.minAwayMs ?? 3_000;
    this.maxAwayReadings = options.maxAwayReadings ?? 40;
    this.now = options.now ?? Date.now;
  }

  get currentSession(): string | null {
    return this.sessionId;
  }

  /** Start recording a new session. Anything left from an earlier one is dropped. */
  start(sessionId: string, contentType: string = 'text'): void {
    this.sessionId = sessionId;
    this.readings = [];
    this.switches = [];
    this.contentType = contentType;
    this.lastSampleAt = null;
    this.lastScore = null;
    this.lastSectionId = null;
    this.awaySince = null;
    this.startedAt = this.now();
    this.timeline = { durationMs: 0, points: [], away: [], switches: [] };
  }

  /** The timeline of the session that last finished, for the report. */
  get lastTimeline(): FocusTimeline | null {
    return this.finishedTimeline;
  }

  private addPoint(score: number): void {
    const points = this.timeline.points;
    points.push({ t: this.now() - this.startedAt, score: Math.round(score) });
    if (points.length > MAX_TIMELINE_POINTS) this.timeline.points = points.filter((_, i) => i % 2 === 0);
  }

  /** A new focus score from the engine. Keeps one every `sampleMs`. */
  noteFocus(score: number, sectionId?: string | null): void {
    if (!this.sessionId || !Number.isFinite(score)) return;
    this.lastScore = score;
    if (sectionId) this.lastSectionId = sectionId;
    // While away the camera reports no face, which is a distraction rather
    // than a reading of how well the student focuses.
    if (this.awaySince !== null) return;
    const now = this.now();
    if (this.lastSampleAt !== null && now - this.lastSampleAt < this.sampleMs) return;
    this.lastSampleAt = now;
    this.readings.push({
      score: Math.round(Math.min(Math.max(score, 0), 100) * 10) / 10,
      contentType: this.contentType,
      ...(sectionId ? { sectionId } : {}),
    });
    this.addPoint(score);
    if (this.readings.length >= this.batchSize) void this.flush();
  }

  /** The student moved to another study mode. */
  noteContentType(contentType: string): void {
    if (!this.sessionId || contentType === this.contentType) {
      this.contentType = contentType;
      return;
    }
    const at = this.now();
    this.timeline.switches.push({ t: at - this.startedAt, from: this.contentType, to: contentType, at });
    this.switches.push({
      from: this.contentType,
      to: contentType,
      ...(this.lastScore !== null ? { focus: Math.round(this.lastScore) } : {}),
    });
    this.contentType = contentType;
  }

  /** Is a stretch away being timed? */
  get isAway(): boolean {
    return this.awaySince !== null;
  }

  awayStart(): void {
    if (!this.sessionId || this.awaySince !== null) return;
    this.awaySince = this.now();
  }

  /** The student is back. Returns the seconds away when it counted as a distraction. */
  awayEnd(keepalive = false): number | null {
    if (!this.sessionId || this.awaySince === null) return null;
    const awayMs = this.now() - this.awaySince;
    const awayStart = this.awaySince - this.startedAt;
    this.awaySince = null;
    if (awayMs < this.minAwayMs) return null;
    this.timeline.away.push({ start: awayStart, end: awayStart + awayMs });
    const seconds = Math.round(awayMs / 100) / 10;
    const sessionId = this.sessionId;
    this.queue(() => this.transport.sendDistraction(sessionId, seconds, keepalive));
    this.recordAwayAsZero(awayMs);
    return seconds;
  }

  /**
   * Time away lowers the average focus as well as counting as a distraction.
   * Skipped before any reading, where a run of zeros would be the only focus
   * data and the report would read as no focus at all.
   */
  private recordAwayAsZero(awayMs: number): void {
    if (this.lastScore === null) return;
    const count = Math.min(this.maxAwayReadings, Math.max(1, Math.round(awayMs / this.sampleMs)));
    for (let i = 0; i < count; i += 1) {
      this.readings.push({
        score: 0,
        contentType: this.contentType,
        ...(this.lastSectionId ? { sectionId: this.lastSectionId } : {}),
      });
    }
    this.lastScore = 0;
    this.lastSampleAt = this.now();
    if (this.readings.length >= this.batchSize) void this.flush();
  }

  /** Send the waiting readings and switches. */
  flush(keepalive = false): Promise<unknown> {
    if (!this.sessionId || (this.readings.length === 0 && this.switches.length === 0)) return this.sending;
    const sessionId = this.sessionId;
    const events = this.readings;
    const switches = this.switches;
    this.readings = [];
    this.switches = [];
    return this.queue(() => this.transport.sendReadings(sessionId, events, switches, keepalive));
  }

  /**
   * End the session. Counts a stretch away that is still open, sends what is
   * waiting, then asks the backend for the report. Returns null when there is
   * no session or the backend could not end it.
   */
  async finish(keepalive = false): Promise<SessionSummary | null> {
    const sessionId = this.sessionId;
    if (!sessionId) return null;
    this.awayEnd(keepalive);
    void this.flush(keepalive);
    this.finishedTimeline = { ...this.timeline, durationMs: this.now() - this.startedAt };
    this.sessionId = null;
    await this.sending;
    try {
      return await this.transport.end(sessionId, keepalive);
    } catch (err) {
      console.error('Failed to end the study session:', err);
      return null;
    }
  }

  /** Requests go one after another, so the end never overtakes the last readings. */
  private queue(send: () => Promise<unknown>): Promise<unknown> {
    this.sending = this.sending.then(send).catch((err) => {
      console.error('Failed to record the study session:', err);
    });
    return this.sending;
  }
}
