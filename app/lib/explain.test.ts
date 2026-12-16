import { describe, expect, it } from 'vitest';
import { CHAT_MESSAGE_MAX_CHARS } from './constants';
import { EXPLAIN_MODES, MAX_PASSAGE_CHARS, explainMessage, toPassage } from './explain';

describe('explain this', () => {
  it('ignores a stray click and tidies the selected text', () => {
    expect(toPassage('  \n ')).toBeNull();
    expect(toPassage('ab')).toBeNull();
    expect(toPassage(' The  light reactions \n\n  make ATP. ')).toBe('The light reactions\nmake ATP.');
  });

  it('cuts a long selection at a word', () => {
    const passage = toPassage('energy '.repeat(400))!;
    expect(passage.length).toBeLessThanOrEqual(MAX_PASSAGE_CHARS + 3);
    expect(passage.endsWith('energy...')).toBe(true);
  });

  it('keeps every message inside the chat cap with the passage whole', () => {
    const passage = toPassage('x'.repeat(5000))!;
    for (const { id } of EXPLAIN_MODES) {
      const message = explainMessage(id, passage);
      expect(message.length).toBeLessThan(CHAT_MESSAGE_MAX_CHARS);
      expect(message.endsWith(`${passage}"`)).toBe(true);
    }
  });
});
