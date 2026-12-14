import { describe, expect, it } from 'vitest';
import { awayDuration, welcomeBackMessage } from './welcome-back';

describe('welcome back', () => {
  it('says how long the student was away in words', () => {
    expect(awayDuration(1)).toBe('1 second');
    expect(awayDuration(44.6)).toBe('45 seconds');
    expect(awayDuration(60)).toBe('1 minute');
    expect(awayDuration(125)).toBe('2 minutes');
    expect(awayDuration(3600 + 60)).toBe('1 hour and 1 minute');
    expect(awayDuration(7200)).toBe('2 hours');
    expect(awayDuration(Number.NaN)).toBe('0 seconds');
  });

  it('skips short trips and names the section', () => {
    expect(welcomeBackMessage(null, 'Cells')).toBeNull();
    expect(welcomeBackMessage(19.9, 'Cells')).toBeNull();
    expect(welcomeBackMessage(150, ' Cells ')).toBe(
      'Welcome back. You were away for 2 minutes, and your session on "Cells" was paused. Want a quick recap of where you were?',
    );
    expect(welcomeBackMessage(20, '')).toContain('your session was paused');
  });
});
