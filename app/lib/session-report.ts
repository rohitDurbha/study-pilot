import type { SessionSummary } from './session-recorder';

export const MODE_LABELS: Record<string, string> = {
  text: 'Reading',
  flipcard: 'Flashcards',
  quiz: 'Quiz',
  mindmap: 'Mind Map',
  'mini-game': 'Game',
};

export interface ReportView {
  duration: string;
  focusedShare: string;
  distractions: string;
  switches: string;
  /** Study modes with their average focus, best first. Empty without camera readings. */
  modes: { label: string; focus: number }[];
  insight: string;
}

function minutes(value: number): string {
  if (!Number.isFinite(value) || value < 1) return 'Under a minute';
  const whole = Math.round(value);
  return `${whole} ${whole === 1 ? 'minute' : 'minutes'}`;
}

function count(value: number, one: string, many: string): string {
  const n = Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
  return `${n} ${n === 1 ? one : many}`;
}

/** Turn the backend's session report into the words the report card shows. */
export function describeReport(report: SessionSummary): ReportView {
  const modes = Object.entries(report.content_effectiveness || {})
    .map(([type, data]) => ({ label: MODE_LABELS[type] ?? type, focus: Math.round(data.avg_focus) }))
    .sort((a, b) => b.focus - a.focus);

  let insight: string;
  if (modes.length > 1) {
    insight = `Your focus was highest with ${modes[0].label} (${modes[0].focus} on average). Try starting there next time.`;
  } else if (modes.length === 1) {
    insight = `You stayed with ${modes[0].label} this time. Mixing in another mode shows which one keeps you sharpest.`;
  } else {
    insight = 'Turn on the camera in the focus panel to see which study mode keeps you most focused.';
  }

  return {
    duration: minutes(report.total_duration_min),
    focusedShare: `${Math.round(report.focus_percentage || 0)}%`,
    distractions: count(report.distraction_count, 'time away', 'times away'),
    switches: count(report.content_switches, 'mode switch', 'mode switches'),
    modes,
    insight,
  };
}
