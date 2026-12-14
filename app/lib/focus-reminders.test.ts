import { describe, expect, it } from 'vitest';
import {
  FocusReminders,
  readReminderPref,
  reminderMessage,
  shouldOfferReminders,
  writeReminderPref,
  REMINDER_PREF_KEY,
  type ReminderEnvironment,
  type ReminderPermission,
} from './focus-reminders';

function setup(permission: ReminderPermission = 'granted', failNotify = false) {
  let clock = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; run: () => void }>();
  const log: string[] = [];
  const env: ReminderEnvironment = {
    setTimer(run, ms) {
      const id = nextId++;
      timers.set(id, { at: clock + ms, run });
      return id;
    },
    clearTimer(handle) {
      timers.delete(handle as number);
    },
    permission: () => permission,
    notify(message) {
      if (failNotify) throw new Error('blocked');
      log.push(`notify:${message.title}`);
    },
    startAttention(message) {
      log.push(`attention:${message.title}`);
    },
    stopAttention() {
      log.push('stop-attention');
    },
  };
  const reminders = new FocusReminders(env);
  return {
    reminders,
    log,
    advance(ms: number) {
      const end = clock + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        clock = due[1].at;
        due[1].run();
      }
      clock = end;
    },
    pending: () => timers.size,
  };
}

describe('FocusReminders', () => {
  it('sends one notification after 20 seconds away, one more two minutes later and nothing after', () => {
    const t = setup();
    t.reminders.setSession('Cell biology.pdf');
    t.reminders.setAway(true);
    t.advance(19_999);
    expect(t.log).toEqual([]);
    t.advance(1);
    expect(t.log).toEqual(['notify:Your session on Cell biology.pdf is paused']);
    t.advance(119_999);
    expect(t.log).toHaveLength(1);
    t.advance(1);
    expect(t.log[1]).toBe('notify:Cell biology.pdf is still waiting');
    t.advance(60 * 60 * 1000);
    expect(t.log).toHaveLength(2);
    expect(t.pending()).toBe(0);
  });

  it('sends nothing when the student is back in time, and starts over on the next trip away', () => {
    const t = setup();
    t.reminders.setSession('Notes');
    t.reminders.setAway(true);
    t.advance(15_000);
    t.reminders.setAway(false);
    t.advance(60_000);
    expect(t.log).toEqual([]);
    t.reminders.setAway(true);
    t.advance(20_000);
    expect(t.log).toEqual(['notify:Your session on Notes is paused']);
  });

  it('stays quiet during a break, without a session and with reminders off', () => {
    const onBreak = setup();
    onBreak.reminders.setSession('Notes');
    onBreak.reminders.setBreak(true);
    onBreak.reminders.setAway(true);
    onBreak.advance(200_000);
    expect(onBreak.log).toEqual([]);

    const noSession = setup();
    noSession.reminders.setAway(true);
    noSession.advance(200_000);
    expect(noSession.log).toEqual([]);

    const off = setup();
    off.reminders.setSession('Notes');
    off.reminders.setEnabled(false);
    off.reminders.setAway(true);
    off.advance(200_000);
    expect(off.log).toEqual([]);
  });

  it('cancels a waiting reminder when the session ends, a break starts or reminders are turned off', () => {
    for (const stop of [
      (r: FocusReminders) => r.setSession(null),
      (r: FocusReminders) => r.setBreak(true),
      (r: FocusReminders) => r.setEnabled(false),
    ]) {
      const t = setup();
      t.reminders.setSession('Notes');
      t.reminders.setAway(true);
      t.advance(20_000);
      stop(t.reminders);
      t.advance(200_000);
      expect(t.log).toEqual(['notify:Your session on Notes is paused']);
      expect(t.pending()).toBe(0);
    }
  });

  it('flashes the tab when notifications are refused, unsupported or fail, and stops on return', () => {
    for (const [permission, fail] of [['denied', false], ['unsupported', false], ['default', false], ['granted', true]] as const) {
      const t = setup(permission, fail);
      t.reminders.setSession('Notes');
      t.reminders.setAway(true);
      t.advance(20_000);
      expect(t.log).toEqual(['attention:Your session on Notes is paused']);
      t.reminders.setAway(false);
      expect(t.log).toEqual(['attention:Your session on Notes is paused', 'stop-attention']);
    }
  });
});

describe('reminder messages and preferences', () => {
  it('names the material and falls back to a generic name', () => {
    expect(reminderMessage('  ', false).title).toBe('Your session on your material is paused');
    expect(reminderMessage('Algebra', true).body).toContain('paused');
    expect(reminderMessage('Algebra', false).tag).toBe(reminderMessage('Algebra', true).tag);
  });

  it('keeps the choice in storage and survives storage that throws', () => {
    const data = new Map<string, string>();
    const store = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
    expect(readReminderPref(store)).toBeNull();
    writeReminderPref(store, 'off');
    expect(readReminderPref(store)).toBe('off');
    data.set(REMINDER_PREF_KEY, 'maybe');
    expect(readReminderPref(store)).toBeNull();

    const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('full'); } };
    expect(readReminderPref(broken)).toBeNull();
    expect(() => writeReminderPref(broken, 'on')).not.toThrow();
    expect(readReminderPref(null)).toBeNull();
  });

  it('offers reminders only before the student has chosen and while the browser can still ask', () => {
    expect(shouldOfferReminders(null, 'default')).toBe(true);
    expect(shouldOfferReminders('off', 'default')).toBe(false);
    expect(shouldOfferReminders(null, 'granted')).toBe(false);
    expect(shouldOfferReminders(null, 'denied')).toBe(false);
    expect(shouldOfferReminders(null, 'unsupported')).toBe(false);
  });
});
