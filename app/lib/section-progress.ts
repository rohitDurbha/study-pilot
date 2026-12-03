// Section progress only moves forward, in the same order the backend keeps
// in agent_engine.PROGRESS_ORDER. Opening a section reports "in_progress"
// and leaving the reading tab or clicking "Done with this section" reports
// "read", so without this a mastered section showed as read again.
export const PROGRESS_ORDER = ['not_started', 'in_progress', 'read', 'tested', 'mastered'] as const;

export type ProgressStatus = (typeof PROGRESS_ORDER)[number];

interface Progress {
  status: string;
  quiz_score?: number | null;
}

function rank(status: string): number {
  const index = PROGRESS_ORDER.indexOf(status as ProgressStatus);
  return index < 0 ? 0 : index;
}

/** The section with the higher of its status and next, and its best quiz score. */
export function advanceSection<T extends Progress>(section: T, next: ProgressStatus, quizScore?: number | null): T {
  const status = rank(next) > rank(section.status) ? next : section.status;
  const best = quizScore == null ? section.quiz_score ?? null : Math.max(section.quiz_score ?? 0, quizScore);
  if (status === section.status && best === (section.quiz_score ?? null)) return section;
  return { ...section, status, quiz_score: best };
}
