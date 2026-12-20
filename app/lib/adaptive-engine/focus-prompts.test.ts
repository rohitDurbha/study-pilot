import { describe, expect, it } from 'vitest';
import { focusPrompt, replyForAction } from './focus-prompts';

describe('focusPrompt', () => {
  it('asks an idle student whether they are still there, and the break button takes a break', () => {
    const prompt = focusPrompt({ kind: 'check_in', reason: 'idle' });
    expect(prompt.message).toMatch(/Still studying/);
    expect(prompt.buttons.map((b) => b.action)).toEqual(['focus_here', 'take_break']);
  });

  it('words each break for its reason', () => {
    expect(focusPrompt({ kind: 'break', reason: 'long_session', studiedMin: 25 }).message).toMatch(/25 minutes/);
    expect(focusPrompt({ kind: 'break', reason: 'break_helped', studiedMin: 20 }).message).toMatch(/breaks have brought your focus back/i);
    expect(focusPrompt({ kind: 'break', reason: 'focus_very_low', studiedMin: 8 }).buttons[0]).toEqual({ label: 'Take a break', action: 'take_break' });
  });

  it('offers the switch the machine picked', () => {
    const prompt = focusPrompt({ kind: 'switch', reason: 'focus_low', toState: 'GAME', contentType: 'mini-game', ranked: ['mini-game'], options: [], trend: 'steady', trendPerMinute: 0, studiedMin: 3 });
    expect(prompt.buttons[0]).toEqual({ label: 'Try a game', action: 'switch_content', content_type: 'mini-game' });
  });
});

describe('replyForAction', () => {
  it('maps card clicks to replies', () => {
    expect(replyForAction('switch_content')).toBe('accepted');
    expect(replyForAction('take_break')).toBe('accepted');
    expect(replyForAction('dismiss')).toBe('dismissed');
    expect(replyForAction('focus_here')).toBe('neutral');
    expect(replyForAction('recap')).toBe('neutral');
  });
});
