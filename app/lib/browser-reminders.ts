/**
 * The browser side of focus reminders: system notifications, a flashing tab
 * title and a badge on the favicon. Every browser API is checked first, since
 * some browsers (iPhone Safari outside the home screen, embedded views) have no
 * Notification at all and Chrome on Android only shows them from a service worker.
 */

import type { ReminderEnvironment, ReminderMessage, ReminderPermission } from './focus-reminders';

const BADGE_ICON = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">'
  + '<rect width="32" height="32" rx="10" fill="#5b6cf0"/>'
  + '<path d="M8 21 C 12 21, 13 11, 17 11 S 22 17, 25 11" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/>'
  + '<circle cx="25" cy="8" r="7" fill="#f2706a" stroke="#fff" stroke-width="2"/>'
  + '</svg>',
);

export function notificationPermission(): ReminderPermission {
  try {
    if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
    return window.Notification.permission as ReminderPermission;
  } catch {
    return 'unsupported';
  }
}

/** Ask the browser for permission. Resolves to the answer, never throws. */
export async function requestNotificationPermission(): Promise<ReminderPermission> {
  if (notificationPermission() === 'unsupported') return 'unsupported';
  try {
    return (await window.Notification.requestPermission()) as ReminderPermission;
  } catch {
    return notificationPermission();
  }
}

export function browserReminderEnvironment(): ReminderEnvironment {
  let flashTimer: ReturnType<typeof setInterval> | null = null;
  let savedTitle: string | null = null;
  let badge: HTMLLinkElement | null = null;

  const stopAttention = () => {
    if (flashTimer) clearInterval(flashTimer);
    flashTimer = null;
    if (savedTitle !== null) document.title = savedTitle;
    savedTitle = null;
    badge?.remove();
    badge = null;
  };

  return {
    setTimer: (run, ms) => setTimeout(run, ms),
    clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    permission: notificationPermission,
    notify(message: ReminderMessage) {
      const notification = new window.Notification(message.title, {
        body: message.body,
        tag: message.tag,
        icon: '/favicon.ico',
      });
      notification.onclick = () => {
        window.focus();
        notification.close();
      };
    },
    startAttention(message: ReminderMessage) {
      stopAttention();
      savedTitle = document.title;
      const original = savedTitle;
      let on = false;
      flashTimer = setInterval(() => {
        on = !on;
        document.title = on ? `(1) ${message.title}` : original;
      }, 1000);
      badge = document.createElement('link');
      badge.rel = 'icon';
      badge.type = 'image/svg+xml';
      badge.href = BADGE_ICON;
      badge.dataset.reminderBadge = 'true';
      // The last icon link wins, so the badge shows until it is removed.
      document.head.appendChild(badge);
    },
    stopAttention,
  };
}
