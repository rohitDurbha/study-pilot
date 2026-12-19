'use client';

import React, { useRef, useEffect } from 'react';
import FocusDisplay from './focus-display';
import FocusChart from './focus-chart';
import { useFocusDetection } from '@/app/lib/focus-detection';
import type { CalibrationData, FocusEvent, FocusScore, FocusSignals } from '@/app/lib/focus-detection';
import type { FocusReadout } from '@/app/lib/focus-detection/focus-model';
import { Camera, CameraOff } from 'lucide-react';

export interface StudioPanelProps {
  onFocusUpdate?: (focusScore: number, signals: FocusSignals) => void;
  /** The camera parts of the student's baseline, used in place of the five second calibration. */
  savedCalibration?: CalibrationData | null;
  /** Baseline learning: progress 0 to 1 while learning (null otherwise) and the learned reading pace. */
  calibration?: { progress: number | null; readingWpm: number | null };
  /** Forget the baseline and learn it again. */
  onRelearn?: () => void;
  /** The camera was turned on or off. */
  onCameraChange?: (active: boolean) => void;
  /** The combined score from the focus model, with or without the camera. */
  readout?: FocusReadout | null;
  onAbsenceStart?: () => void;
  onAbsenceEnd?: (duration: number) => void;
  isContentLoaded?: boolean;
  currentSummaryText?: string;
  /** The student is on another tab or app, so focus shows as 0. */
  isAway?: boolean;
}

export default function StudioPanel({
  onFocusUpdate,
  onCameraChange,
  readout = null,
  savedCalibration = null,
  calibration,
  onRelearn,
  onAbsenceStart,
  onAbsenceEnd,
  isAway = false,
}: StudioPanelProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const hasAutoStarted = useRef(false);

  const handleFocusEvent = React.useCallback(
    (event: FocusEvent) => {
      switch (event.type) {
        case 'focus_update': {
          const score = event.data as FocusScore;
          onFocusUpdate?.(score.smoothed, score.signals);
          break;
        }
        case 'absence_start':
          onAbsenceStart?.();
          break;
        case 'absence_end': {
          const data = event.data as { duration: number };
          onAbsenceEnd?.(data.duration);
          break;
        }
      }
    },
    [onFocusUpdate, onAbsenceStart, onAbsenceEnd]
  );

  const {
    focusScore,
    isCalibrating,
    isCalibrated,
    isCameraActive,
    signals,
    startCamera,
    stopCamera,
    startCalibration,
    applyCalibration,
    focusHistory,
  } = useFocusDetection({}, handleFocusEvent);

  // A baseline from earlier minutes or visits replaces the quick calibration,
  // so the camera starts tracking straight away and against this student.
  useEffect(() => {
    if (savedCalibration) applyCalibration(savedCalibration);
  }, [savedCalibration, applyCalibration]);

  useEffect(() => {
    onCameraChange?.(isCameraActive);
  }, [isCameraActive, onCameraChange]);

  // Auto-start camera after panel mounts
  useEffect(() => {
    if (hasAutoStarted.current || isCameraActive) return;

    const timer = setTimeout(async () => {
      if (hasAutoStarted.current || !videoRef.current) return;
      hasAutoStarted.current = true;
      try {
        await startCamera(videoRef.current);
        setTimeout(() => startCalibration(), 800);
      } catch (err) {
        console.error('Auto-start camera failed:', err);
        hasAutoStarted.current = false;
      }
    }, 600);

    return () => clearTimeout(timer);
  }, [isCameraActive, startCamera, startCalibration]);

  const handleToggleCamera = async () => {
    if (isCameraActive) {
      stopCamera();
    } else if (videoRef.current) {
      await startCamera(videoRef.current);
    }
  };

  return (
    <div className="h-full w-full overflow-y-auto bg-paper">
      <div className="space-y-4 p-4 pt-14">
        <section className="overflow-hidden rounded-[1.5rem] border border-line bg-surface" aria-label="Camera">
          <div className="relative aspect-video bg-night">
            <video
              ref={videoRef}
              autoPlay
              muted
              playsInline
              className={`studio-video h-full w-full -scale-x-100 object-cover ${!isCameraActive ? 'hidden' : ''}`}
            />

            {isCameraActive && isCalibrating && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-night/60 text-white">
                <span className="mb-3 h-10 w-10 animate-spin rounded-full border-[3px] border-white border-t-transparent" />
                <p className="text-sm">Look at the screen as you normally would</p>
              </div>
            )}

            {!isCameraActive && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-white">
                <CameraOff className="h-8 w-8 opacity-70" />
                <p className="text-sm opacity-80">Camera is off</p>
              </div>
            )}

            {isCameraActive && (
              <span
                className={`absolute left-3 top-3 flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs ${
                  isCalibrated ? 'bg-mint text-on-sky' : 'bg-sun text-ink'
                }`}
              >
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" />
                {isCalibrated ? 'Tracking' : 'Calibrating'}
              </span>
            )}

            <button
              onClick={handleToggleCamera}
              aria-label={isCameraActive ? 'Turn camera off' : 'Turn camera on'}
              className="absolute bottom-3 right-3 flex h-9 w-9 items-center justify-center rounded-full bg-white/15 text-white backdrop-blur transition-colors hover:bg-white/25"
            >
              {isCameraActive ? <CameraOff size={16} /> : <Camera size={16} />}
            </button>
          </div>
          <p className="px-4 py-3 text-xs text-ink-soft">The camera only runs in your browser. No video leaves this device.</p>
        </section>

        <FocusDisplay
          focusScore={readout?.score ?? focusScore}
          readout={readout}
          isCameraActive={isCameraActive}
          isCalibrated={isCalibrated}
          signals={signals}
          isAway={isAway}
          calibration={calibration}
          onRelearn={onRelearn}
        />
        <FocusChart focusHistory={focusHistory} />
      </div>
    </div>
  );
}
