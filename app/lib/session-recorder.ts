/**
 * Records a study session for the backend's session report.
 *
 * The focus engine updates the score several times a second, so the recorder
 * keeps one reading every `sampleMs` and sends them in batches with the
 * content switches made since the last batch. Time away from the screen (the
 * camera losing the student, a hidden tab, the "Still with us?" prompt) is
 * timed once even when several of those report it, and sent as a distraction.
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
  now?: () => number;
}

export class SessionRecorder {
  private sessionId: string | null = null;
  private readings: FocusReading[] = [];
  private switches: ContentSwitch[] = [];
  private contentType: string = 'text';
  private lastSampleAt: number | null = null;
  private lastScore: number | null = null;
  private awaySince: number | null = null;
  private sending: Promise<unknown> = Promise.resolve();
  private readonly sampleMs: number;
  private readonly batchSize: number;
  private readonly minAwayMs: number;
  private readonly now: () => number;

  constructor(private transport: SessionTransport, options: RecorderOptions = {}) {
    this.sampleMs = options.sampleMs ?? 15_000;
    this.batchSize = options.batchSize ?? 4;
    this.minAwayMs = options.minAwayMs ?? 3_000;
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
    this.awaySince = null;
  }

  /** A new focus score from the engine. Keeps one every `sampleMs`. */
  noteFocus(score: number, sectionId?: string | null): void {
    if (!this.sessionId || !Number.isFinite(score)) return;
    this.lastScore = score;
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
    if (this.readings.length >= this.batchSize) void this.flush();
  }

  /** The student moved to another study mode. */
  noteContentType(contentType: string): void {
    if (!this.sessionId || contentType === this.contentType) {
      this.contentType = contentType;
      return;
    }
    this.switches.push({
      from: this.contentType,
      to: contentType,
      ...(this.lastScore !== null ? { focus: Math.round(this.lastScore) } : {}),
    });
    this.contentType = contentType;
  }

  awayStart(): void {
    if (!this.sessionId || this.awaySince !== null) return;
    this.awaySince = this.now();
  }

  /** The student is back. Returns the seconds away when it counted as a distraction. */
  awayEnd(keepalive = false): number | null {
    if (!this.sessionId || this.awaySince === null) return null;
    const awayMs = this.now() - this.awaySince;
    this.awaySince = null;
    if (awayMs < this.minAwayMs) return null;
    const seconds = Math.round(awayMs / 100) / 10;
    const sessionId = this.sessionId;
    this.queue(() => this.transport.sendDistraction(sessionId, seconds, keepalive));
    return seconds;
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
