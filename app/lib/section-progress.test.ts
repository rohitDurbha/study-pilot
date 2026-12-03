import { describe, expect, it } from 'vitest';
import { advanceSection } from './section-progress';

const section = (status: string, quiz_score: number | null = null) => ({
  id: 's1', title: 'One', order: 0, status, quiz_score,
});

describe('advanceSection', () => {
  it('moves a section forward through reading, read, tested and mastered', () => {
    expect(advanceSection(section('not_started'), 'in_progress').status).toBe('in_progress');
    expect(advanceSection(section('in_progress'), 'read').status).toBe('read');
    expect(advanceSection(section('read'), 'tested', 0.5)).toMatchObject({ status: 'tested', quiz_score: 0.5 });
    expect(advanceSection(section('tested', 0.5), 'mastered', 0.9)).toMatchObject({ status: 'mastered', quiz_score: 0.9 });
  });

  it('never moves a quizzed section back to read or reading', () => {
    expect(advanceSection(section('mastered', 0.9), 'read').status).toBe('mastered');
    expect(advanceSection(section('tested', 0.6), 'in_progress').status).toBe('tested');
  });

  it('keeps the best quiz result when a retake goes worse', () => {
    expect(advanceSection(section('mastered', 0.9), 'tested', 0.4)).toMatchObject({ status: 'mastered', quiz_score: 0.9 });
  });

  it('returns the same object when nothing changes so React can skip a render', () => {
    const done = section('mastered', 0.9);
    expect(advanceSection(done, 'read')).toBe(done);
  });
});
