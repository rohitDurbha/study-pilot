/**
 * Calls the student back when they leave the study tab during a session.
 *
 * After `firstDelayMs` on another tab or app, one system notification names the
 * material and says the session is paused. One gentle second reminder follows
 * `secondDelayMs` later, and nothing after that. Nothing is sent during a
 * break, without a running session, or when reminders are off. When the
 * browser cannot show notifications, or the student refused them, the tab
 * title flashes and the favicon gets a badge instead.
 *
 * Timers, notifications and the tab are passed in, so the logic runs in tests
 * without a browser.
 */

import type { KeyValueStore } from './document-cache';

export type ReminderPermission = 'granted' | 'denied' | 'default' | 'unsupported';

export interface ReminderMessage {
  title: string;
  body: string;
  /** Lets a second reminder replace the first in the notification centre. */
  tag: string;
}

export interface ReminderEnvironment {
  setTimer(run: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  permission(): ReminderPermission;
  /** Show a system notification. Clicking it should bring the study tab forward. */
  notify(message: ReminderMessage): void;
  /** Flash the tab title and badge the favicon until `stopAttention` is called. */
  startAttention(message: ReminderMessage): void;
  stopAttention(): void;
}

export interface ReminderOptions {
  firstDelayMs?: number;
  secondDelayMs?: number;
}

export const REMINDER_PREF_KEY = 'sp-focus-reminders';
export type ReminderPref = 'on' | 'off';

/** The saved choice, or null when the student has not been asked yet. */
export function readReminderPref(store: KeyValueStore | null): ReminderPref | null {
  if (!store) return null;
  try {
    const value = store.getItem(REMINDER_PREF_KEY);
    return value === 'on' || value === 'off' ? value : null;
  } catch {
    return null;
  }
}

export function writeReminderPref(store: KeyValueStore | null, pref: ReminderPref): void {
  if (!store) return;
  try {
    store.setItem(REMINDER_PREF_KEY, pref);
  } catch {
    /* Storage can be full or blocked, and the choice still holds for this visit. */
  }
}

/** Ask in the page only when the browser can still show the system prompt. */
export function shouldOfferReminders(pref: ReminderPref | null, permission: ReminderPermission): boolean {
  return pref === null && permission === 'default';
}

export function reminderMessage(material: string, second: boolean): ReminderMessage {
  const name = material.trim() || 'your material';
  return second
    ? {
        title: `${name} is still waiting`,
        body: 'Your study session is paused. Come back whenever you are ready and pick up where you left off.',
        tag: 'studypilot-away',
      }
    : {
        title: `Your session on ${name} is paused`,
        body: 'You switched away from StudyPilot. Click here to get back to your study session.',
        tag: 'studypilot-away',
      };
}

export class FocusReminders {
  private enabled = true;
  private onBreak = false;
  private material: string | null = null;
  private away = false;
  private timer: unknown = null;
  private attention = false;
  private readonly firstDelayMs: number;
  private readonly secondDelayMs: number;

  constructor(private env: ReminderEnvironment, options: ReminderOptions = {}) {
    this.firstDelayMs = options.firstDelayMs ?? 20_000;
    this.secondDelayMs = options.secondDelayMs ?? 120_000;
  }

  /** A session runs on this material, or none does (null). */
  setSession(material: string | null): void {
    this.material = material;
    if (!material) this.cancel();
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) this.cancel();
  }

  setBreak(onBreak: boolean): void {
    this.onBreak = onBreak;
    if (onBreak) this.cancel();
  }

  /** The student left for another tab or app, or came back. */
  setAway(away: boolean): void {
    if (away === this.away) return;
    this.away = away;
    if (!away) {
      this.cancel();
      return;
    }
    if (this.eligible()) this.timer = this.env.setTimer(() => this.remind(false), this.firstDelayMs);
  }

  private eligible(): boolean {
    return this.enabled && !this.onBreak && this.material !== null && this.away;
  }

  private remind(second: boolean): void {
    this.timer = null;
    if (!this.eligible()) return;
    const message = reminderMessage(this.material!, second);
    if (this.env.permission() === 'granted') {
      try {
        this.env.notify(message);
      } catch {
        this.startAttention(message);
      }
    } else {
      this.startAttention(message);
    }
    if (!second) this.timer = this.env.setTimer(() => this.remind(true), this.secondDelayMs);
  }

  private startAttention(message: ReminderMessage): void {
    this.attention = true;
    this.env.startAttention(message);
  }

  private cancel(): void {
    if (this.timer !== null) {
      this.env.clearTimer(this.timer);
      this.timer = null;
    }
    if (this.attention) {
      this.attention = false;
      this.env.stopAttention();
    }
  }
}
