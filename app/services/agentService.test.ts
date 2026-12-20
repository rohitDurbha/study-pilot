import { describe, expect, it } from 'vitest';
import { focusDropBody } from './agentService';

describe('focusDropBody', () => {
  it('sends what the focus machine knows under the names the backend reads', () => {
    expect(focusDropBody('doc', 'doc-section-1', 'text', {
      options: [{ type: 'quiz', gain: 7.5, tries: 2 }],
      sectionKind: 'math',
      trend: 'declining',
      trendPerMinute: -6.2,
      studyMin: 18,
    })).toEqual({
      document_id: 'doc',
      section_id: 'doc-section-1',
      content_type: 'text',
      options: [{ type: 'quiz', gain: 7.5, tries: 2 }],
      section_kind: 'math',
      trend: 'declining',
      trend_per_min: -6.2,
      study_min: 18,
    });
  });
});
