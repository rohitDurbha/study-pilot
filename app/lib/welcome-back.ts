/**
 * The card shown when a student comes back from another tab or app. It says
 * how long they were away and offers a recap, which costs a model call and is
 * therefore only fetched when the student asks for it.
 */

/** Trips away shorter than this are not worth a card. */
export const WELCOME_BACK_MIN_SEC = 20;

export function awayDuration(seconds: number): string {
  const total = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0));
  if (total < 60) return `${total} ${total === 1 ? 'second' : 'seconds'}`;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const parts: string[] = [];
  if (hours) parts.push(`${hours} ${hours === 1 ? 'hour' : 'hours'}`);
  if (minutes) parts.push(`${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`);
  return parts.join(' and ');
}

/** The welcome back message, or null when the trip was too short to mention. */
export function welcomeBackMessage(seconds: number | null, sectionTitle: string): string | null {
  if (seconds === null || seconds < WELCOME_BACK_MIN_SEC) return null;
  const where = sectionTitle.trim() ? ` on "${sectionTitle.trim()}"` : '';
  return `Welcome back. You were away for ${awayDuration(seconds)}, and your session${where} was paused. Want a quick recap of where you were?`;
}
