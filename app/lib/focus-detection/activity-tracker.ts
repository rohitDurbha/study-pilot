/**
 * Activity Tracker — detects time on another tab or app, and inactivity.
 *
 * Complements the camera-based focus detection:
 * - Tab hidden (document.visibilityState) or the window losing focus means the
 *   student is on another tab or app. The camera cannot tell what is on the
 *   screen, so that time counts as lost focus.
 * - No scroll/click/key for 60+ seconds while on the page = probably on phone
 *
 * The document and window are passed in, so the logic runs in tests without a
 * browser.
 */

export interface ActivityState {
  isTabVisible: boolean;
  isWindowFocused: boolean;
  /** On another tab or app: the tab is hidden or the window lost focus. */
  isAway: boolean;
  lastInteractionAt: number;
  inactiveDurationMs: number;
  isProbablyOnPhone: boolean; // No interaction for 60s+ while on the page
}

type ActivityCallback = (state: ActivityState) => void;
type AwayCallback = (away: boolean, state: ActivityState) => void;

export interface ActivityEnvironment {
  document: EventTarget & { visibilityState: DocumentVisibilityState | string };
  window: EventTarget;
  now?: () => number;
}

const INTERACTIONS = ['scroll', 'click', 'keydown', 'mousemove', 'touchstart'] as const;

/** The score to show and record. Time on another tab or app counts as 0. */
export function focusWithActivity(cameraScore: number, state: Pick<ActivityState, 'isAway'> | null | undefined): number {
  return state?.isAway ? 0 : cameraScore;
}

export class ActivityTracker {
  private lastInteractionAt: number;
  private isTabVisible = true;
  // Start as focused and only change on blur and focus events. Headless
  // browsers and some embeds report hasFocus() as false for a page that is in
  // front, which would mark every visit as away.
  private isWindowFocused = true;
  private wasAway = false;
  private listeners: ActivityCallback[] = [];
  private awayListeners: AwayCallback[] = [];
  private checkInterval: ReturnType<typeof setInterval> | null = null;
  private readonly env: ActivityEnvironment | null;
  private readonly now: () => number;
  private boundHandlers: {
    visibility: () => void;
    blur: () => void;
    focus: () => void;
    interaction: () => void;
  };

  constructor(private inactivityThresholdMs: number = 60_000, env?: ActivityEnvironment) {
    this.env = env ?? null;
    this.now = env?.now ?? Date.now;
    this.lastInteractionAt = this.now();
    this.boundHandlers = {
      visibility: this.handleVisibilityChange.bind(this),
      blur: () => this.setWindowFocused(false),
      focus: () => this.setWindowFocused(true),
      interaction: this.handleInteraction.bind(this),
    };
  }

  private targets(): { doc: ActivityEnvironment['document']; win: EventTarget } {
    if (this.env) return { doc: this.env.document, win: this.env.window };
    return { doc: document, win: window };
  }

  start(): void {
    const { doc, win } = this.targets();
    this.isTabVisible = doc.visibilityState !== 'hidden';
    this.wasAway = this.computeAway();
    doc.addEventListener('visibilitychange', this.boundHandlers.visibility);
    win.addEventListener('blur', this.boundHandlers.blur);
    win.addEventListener('focus', this.boundHandlers.focus);
    for (const name of INTERACTIONS) {
      doc.addEventListener(name, this.boundHandlers.interaction, { passive: true });
    }

    // Check inactivity every 5 seconds
    this.checkInterval = setInterval(() => this.emit(), 5000);
  }

  stop(): void {
    const { doc, win } = this.targets();
    doc.removeEventListener('visibilitychange', this.boundHandlers.visibility);
    win.removeEventListener('blur', this.boundHandlers.blur);
    win.removeEventListener('focus', this.boundHandlers.focus);
    for (const name of INTERACTIONS) {
      doc.removeEventListener(name, this.boundHandlers.interaction);
    }

    if (this.checkInterval) {
      clearInterval(this.checkInterval);
      this.checkInterval = null;
    }
  }

  private handleVisibilityChange(): void {
    this.isTabVisible = this.targets().doc.visibilityState !== 'hidden';
    // A tab that becomes visible again is in front, even when the window's
    // focus event comes later or not at all.
    if (this.isTabVisible) this.isWindowFocused = true;
    this.emit();
  }

  private setWindowFocused(focused: boolean): void {
    this.isWindowFocused = focused;
    if (focused) this.lastInteractionAt = this.now();
    this.emit();
  }

  private handleInteraction(): void {
    // Pointer moves and wheel scrolls also reach a window in the background,
    // so only the focus event brings the student back.
    this.lastInteractionAt = this.now();
  }

  private computeAway(): boolean {
    return !this.isTabVisible || !this.isWindowFocused;
  }

  private emit(): void {
    const state = this.getState();
    if (state.isAway !== this.wasAway) {
      this.wasAway = state.isAway;
      this.awayListeners.forEach((l) => l(state.isAway, state));
    }
    this.listeners.forEach((l) => l(state));
  }

  on(callback: ActivityCallback): () => void {
    this.listeners.push(callback);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== callback);
    };
  }

  /** Called once when the student leaves for another tab or app, and once when they come back. */
  onAwayChange(callback: AwayCallback): () => void {
    this.awayListeners.push(callback);
    return () => {
      this.awayListeners = this.awayListeners.filter((l) => l !== callback);
    };
  }

  getState(): ActivityState {
    const inactiveDuration = this.now() - this.lastInteractionAt;
    const isAway = this.computeAway();
    return {
      isTabVisible: this.isTabVisible,
      isWindowFocused: this.isWindowFocused,
      isAway,
      lastInteractionAt: this.lastInteractionAt,
      inactiveDurationMs: inactiveDuration,
      isProbablyOnPhone: !isAway && inactiveDuration > this.inactivityThresholdMs,
    };
  }
}
