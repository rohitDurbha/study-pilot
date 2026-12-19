'use client';

import { motion } from 'framer-motion';
import type { FocusSignals } from '@/app/lib/focus-detection';
import type { FocusReadout } from '@/app/lib/focus-detection/focus-model';
import { focusStatus } from '@/app/lib/focus-detection/focus-status';
import { baselineStatus } from '@/app/lib/focus-detection/focus-baseline';
import { softSpring } from '../motion';

interface FocusDisplayProps {
  focusScore: number;
  isCameraActive: boolean;
  isCalibrated: boolean;
  signals: FocusSignals | null;
  isAway?: boolean;
  /** The combined score. Without it the score shows only once the camera is calibrated. */
  readout?: FocusReadout | null;
  /** Baseline learning: progress 0 to 1 while learning (null otherwise) and the learned reading pace. */
  calibration?: { progress: number | null; readingWpm: number | null };
  onRelearn?: () => void;
}

function tone(level: number) {
  if (level < 30) return { color: 'var(--coral)', label: 'Time for a short break' };
  if (level < 70) return { color: 'var(--sun)', label: 'Drifting a little' };
  if (level < 90) return { color: 'var(--mint)', label: 'Locked in' };
  return { color: 'var(--mint)', label: 'Deep focus' };
}

const R = 52;
const C = 2 * Math.PI * R;

export default function FocusDisplay({ focusScore: score, isCameraActive, isCalibrated, signals, isAway = false, readout = null, calibration, onRelearn }: FocusDisplayProps) {
  const baselineLine = calibration ? baselineStatus(calibration.progress, calibration.readingWpm) : null;
  // Time on another tab or app counts as 0, with or without the camera.
  const focusScore = isAway ? 0 : score;
  const live = !!readout || (isCameraActive && isCalibrated) || isAway;
  const { color, label } = tone(focusScore);
  const status = focusStatus({ isAway, isCameraActive, isCalibrated, readout, label });

  return (
    <section className="rounded-[1.5rem] border border-line bg-surface p-5" aria-label="Focus">
      <h3 className="text-base text-ink">Focus</h3>
      <div className="mt-3 flex items-center gap-5">
        <div className="relative h-32 w-32 flex-shrink-0">
          <svg viewBox="0 0 128 128" className="h-full w-full -rotate-90" aria-hidden="true">
            <circle cx="64" cy="64" r={R} fill="none" stroke="var(--raised)" strokeWidth="12" />
            <motion.circle
              cx="64"
              cy="64"
              r={R}
              fill="none"
              strokeWidth="12"
              strokeLinecap="round"
              strokeDasharray={C}
              initial={false}
              animate={{ strokeDashoffset: C * (1 - (live ? focusScore : 0) / 100), stroke: live ? color : 'var(--line)' }}
              transition={softSpring}
            />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <span className="text-3xl text-ink">{live ? focusScore : '--'}</span>
            <span className="text-xs text-ink-faint">out of 100</span>
          </div>
        </div>
        <p className="text-ink-soft">{status}</p>
      </div>

      {baselineLine && (
        <div className="mt-3 flex items-center justify-between gap-3 rounded-xl bg-raised px-3 py-2 text-xs text-ink-soft" data-testid="focus-baseline">
          <span>{baselineLine}</span>
          {calibration?.progress === null && onRelearn && (
            <button type="button" onClick={onRelearn} className="flex-shrink-0 rounded-full border border-line px-2.5 py-1 text-ink hover:bg-surface">
              Relearn
            </button>
          )}
        </div>
      )}

      {signals && live && !isAway && (
        <dl className="mt-4 grid grid-cols-2 gap-2 text-xs">
          {[
            ['Eyes open', signals.facePresent ? `${(signals.ear * 100).toFixed(0)}` : '--'],
            ['Looking at screen', signals.facePresent ? `${((1 - signals.gazeDeviation) * 100).toFixed(0)}%` : '--'],
            ['Blinks', signals.facePresent ? `${signals.blinkRate.toFixed(0)} a minute` : '--'],
            ['Head steady', signals.facePresent ? `${((1 - signals.headPoseDeviation) * 100).toFixed(0)}%` : '--'],
          ].map(([k, v]) => (
            <div key={k} className="rounded-xl bg-raised px-3 py-2">
              <dt className="text-ink-faint">{k}</dt>
              <dd className="text-ink">{v}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
