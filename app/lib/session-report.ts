import type { FocusTimeline, SessionSummary } from './session-recorder';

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

/** A switch the focus machine measured: focus in the 30 seconds before and after. */
export interface MeasuredSwitch {
  toContentType: string;
  delta: number;
  /** When the switch happened, in ms since the epoch. */
  timestamp: number;
}

export interface TimelineMarker {
  x: number;
  y: number;
  label: string;
  /** True when focus rose by HELPED_DELTA or more, false when it did not, null when not measured. */
  helped: boolean | null;
  detail: string;
}

export interface TimelineView {
  width: number;
  height: number;
  /** SVG path of the focus line, broken where the student was away. */
  path: string;
  away: { x: number; width: number; label: string }[];
  markers: TimelineMarker[];
  endLabel: string;
  summary: string;
}

export const TIMELINE_WIDTH = 320;
export const TIMELINE_HEIGHT = 96;
/** Points of focus gained in the 30 seconds after a switch that count as bringing focus back. */
export const HELPED_DELTA = 10;
const PAD = 6;

function clockLabel(ms: number): string {
  const sec = Math.max(0, Math.round(ms / 1000));
  return sec < 120 ? `${sec} s` : `${Math.round(sec / 60)} min`;
}

/**
 * The focus timeline for the session report: the score over the session, the
 * time away shaded, and every switch marked with whether it brought focus
 * back. Null when there are too few readings to draw a line.
 */
export function describeTimeline(
  timeline: FocusTimeline | null | undefined,
  measured: MeasuredSwitch[] = [],
): TimelineView | null {
  if (!timeline || timeline.points.length < 2) return null;
  const duration = Math.max(timeline.durationMs, timeline.points[timeline.points.length - 1].t, 1);
  const w = TIMELINE_WIDTH;
  const h = TIMELINE_HEIGHT;
  const x = (t: number) => Math.round((PAD + (Math.min(Math.max(t, 0), duration) / duration) * (w - 2 * PAD)) * 10) / 10;
  const y = (score: number) => Math.round((PAD + (1 - Math.min(Math.max(score, 0), 100) / 100) * (h - 2 * PAD)) * 10) / 10;

  const awayBetween = (a: number, b: number) => timeline.away.some((s) => s.start < b && s.end > a);
  let path = '';
  timeline.points.forEach((p, i) => {
    const prev = timeline.points[i - 1];
    const move = !prev || awayBetween(prev.t, p.t);
    path += `${move ? 'M' : 'L'}${x(p.t)} ${y(p.score)} `;
  });

  const away = timeline.away.map((s) => ({
    x: x(s.start),
    width: Math.max(1.5, x(s.end) - x(s.start)),
    label: `Away for ${clockLabel(s.end - s.start)} at ${clockLabel(s.start)}`,
  }));

  const scoreAt = (t: number) => {
    let best = timeline.points[0];
    for (const p of timeline.points) if (Math.abs(p.t - t) < Math.abs(best.t - t)) best = p;
    return best.score;
  };

  const used = new Set<number>();
  const markers = timeline.switches.map((sw) => {
    const idx = measured.findIndex((m, i) => !used.has(i) && m.toContentType === sw.to && Math.abs(m.timestamp - sw.at) <= 2000);
    if (idx >= 0) used.add(idx);
    const m = idx >= 0 ? measured[idx] : null;
    const label = MODE_LABELS[sw.to] ?? sw.to;
    const helped = m ? m.delta >= HELPED_DELTA : null;
    const detail = m
      ? `${label} at ${clockLabel(sw.t)}, focus ${m.delta >= 0 ? 'up' : 'down'} ${Math.abs(Math.round(m.delta))} in the next 30 seconds`
      : `${label} at ${clockLabel(sw.t)}`;
    return { x: x(sw.t), y: y(scoreAt(sw.t)), label, helped, detail };
  });

  const helpedBy = new Map<string, number>();
  for (const mk of markers) if (mk.helped) helpedBy.set(mk.label, (helpedBy.get(mk.label) ?? 0) + 1);
  const best = [...helpedBy.entries()].sort((a, b) => b[1] - a[1])[0];
  let summary: string;
  if (best) {
    summary = `${best[0]} brought your focus back ${best[1] === 1 ? 'once' : `${best[1]} times`}.`;
  } else if (markers.some((mk) => mk.helped === false)) {
    summary = 'No switch lifted your focus much this time, so a short break may help more next time.';
  } else if (markers.length > 0) {
    summary = 'Switches made while you were focused are shown but not scored.';
  } else {
    summary = timeline.away.length > 0 ? 'Shaded stretches are time away from the page.' : 'You stayed with one study mode the whole time.';
  }

  return { width: w, height: h, path: path.trim(), away, markers, endLabel: clockLabel(duration), summary };
}
