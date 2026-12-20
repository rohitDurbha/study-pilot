import { describe, expect, it } from 'vitest';
import { MAX_TIMELINE_POINTS, SessionRecorder, type SessionSummary, type SessionTransport } from './session-recorder';

const SUMMARY: SessionSummary = {
  total_duration_min: 1,
  focused_time_min: 1,
  focus_percentage: 100,
  avg_focus_score: 70,
  distraction_count: 0,
  avg_distraction_sec: 0,
  content_switches: 0,
  content_effectiveness: {},
};

function setup(options: { failReadings?: boolean; failEnd?: boolean } = {}) {
  const calls: { kind: string; sessionId: string; payload?: unknown; keepalive?: boolean }[] = [];
  let clock = 0;
  const transport: SessionTransport = {
    async sendReadings(sessionId, events, switches, keepalive) {
      calls.push({ kind: 'readings', sessionId, payload: { events, switches }, keepalive });
      if (options.failReadings) throw new Error('offline');
    },
    async sendDistraction(sessionId, durationSec, keepalive) {
      calls.push({ kind: 'distraction', sessionId, payload: durationSec, keepalive });
    },
    async end(sessionId, keepalive) {
      calls.push({ kind: 'end', sessionId, keepalive });
      if (options.failEnd) throw new Error('gone');
      return SUMMARY;
    },
  };
  const recorder = new SessionRecorder(transport, { sampleMs: 15_000, batchSize: 3, minAwayMs: 3_000, now: () => clock });
  return {
    recorder,
    calls,
    tick(ms: number) {
      clock += ms;
    },
  };
}

describe('SessionRecorder', () => {
  it('keeps one reading every 15 seconds and sends them in batches', async () => {
    const { recorder, calls, tick } = setup();
    recorder.start('s1');
    recorder.noteFocus(80, 'sec-1');
    tick(5_000);
    recorder.noteFocus(10, 'sec-1');
    tick(10_000);
    recorder.noteFocus(64.44, 'sec-1');
    tick(15_000);
    recorder.noteFocus(130);
    await recorder.flush();

    expect(calls).toEqual([{
      kind: 'readings',
      sessionId: 's1',
      keepalive: false,
      payload: {
        events: [
          { score: 80, contentType: 'text', sectionId: 'sec-1' },
          { score: 64.4, contentType: 'text', sectionId: 'sec-1' },
          { score: 100, contentType: 'text' },
        ],
        switches: [],
      },
    }]);
  });

  it('records content switches with the focus at the time and tags later readings', async () => {
    const { recorder, calls } = setup();
    recorder.start('s1');
    recorder.noteFocus(72);
    recorder.noteContentType('quiz');
    recorder.noteContentType('quiz');
    recorder.noteContentType('flipcard');
    await recorder.flush();

    expect(calls[0].payload).toEqual({
      events: [{ score: 72, contentType: 'text' }],
      switches: [{ from: 'text', to: 'quiz', focus: 72 }, { from: 'quiz', to: 'flipcard', focus: 72 }],
    });
  });

  it('times a stretch away once, however many signals report it', async () => {
    const { recorder, calls, tick } = setup();
    recorder.start('s1');
    recorder.awayStart();
    tick(4_000);
    recorder.awayStart();
    tick(8_000);
    expect(recorder.awayEnd()).toBe(12);
    expect(recorder.awayEnd()).toBeNull();
    await recorder.flush();

    expect(calls).toEqual([{ kind: 'distraction', sessionId: 's1', payload: 12, keepalive: false }]);
  });

  it('ignores glances away and readings taken while away', async () => {
    const { recorder, calls, tick } = setup();
    recorder.start('s1');
    recorder.awayStart();
    recorder.noteFocus(0);
    tick(2_000);
    expect(recorder.awayEnd()).toBeNull();
    await recorder.flush();

    expect(calls).toEqual([]);
  });

  it('ends a session after sending what is waiting, including time still away', async () => {
    const { recorder, calls, tick } = setup();
    recorder.start('s1');
    recorder.noteFocus(90);
    recorder.awayStart();
    tick(5_000);

    expect(await recorder.finish()).toEqual(SUMMARY);
    expect(calls.map((c) => c.kind)).toEqual(['distraction', 'readings', 'end']);
    expect(recorder.currentSession).toBeNull();
    expect(await recorder.finish()).toBeNull();
  });

  it('counts time away as a focus of 0 once the camera has given a reading', async () => {
    const { recorder, calls, tick } = setup();
    recorder.start('s1');
    recorder.noteFocus(90, 'sec-2');
    recorder.noteContentType('quiz');
    recorder.awayStart();
    // Camera scores while away are not readings of how well the student focuses.
    tick(10_000);
    recorder.noteFocus(88, 'sec-2');
    tick(35_000);
    expect(recorder.isAway).toBe(true);
    expect(recorder.awayEnd()).toBe(45);
    expect(recorder.isAway).toBe(false);
    await recorder.flush();

    const readings = calls.filter((c) => c.kind === 'readings');
    const events = readings.flatMap((c) => (c.payload as { events: unknown[] }).events);
    expect(events).toEqual([
      { score: 90, contentType: 'text', sectionId: 'sec-2' },
      { score: 0, contentType: 'quiz', sectionId: 'sec-2' },
      { score: 0, contentType: 'quiz', sectionId: 'sec-2' },
      { score: 0, contentType: 'quiz', sectionId: 'sec-2' },
    ]);
    expect(calls[0]).toMatchObject({ kind: 'distraction', payload: 45 });

    // The next camera reading waits a full sample after coming back.
    tick(5_000);
    recorder.noteFocus(70, 'sec-2');
    await recorder.flush();
    expect(calls.filter((c) => c.kind === 'readings')).toHaveLength(readings.length);
  });

  it('caps the zero readings for a long absence and adds none without a camera', async () => {
    const withCamera = setup();
    withCamera.recorder.start('s1');
    withCamera.recorder.noteFocus(60);
    withCamera.recorder.awayStart();
    withCamera.tick(3 * 60 * 60 * 1000);
    withCamera.recorder.awayEnd();
    await withCamera.recorder.flush();
    const events = withCamera.calls
      .filter((c) => c.kind === 'readings')
      .flatMap((c) => (c.payload as { events: { score: number }[] }).events);
    expect(events.filter((e) => e.score === 0)).toHaveLength(40);

    const noCamera = setup();
    noCamera.recorder.start('s2');
    noCamera.recorder.awayStart();
    noCamera.tick(60_000);
    expect(noCamera.recorder.awayEnd()).toBe(60);
    await noCamera.recorder.flush();
    expect(noCamera.calls.map((c) => c.kind)).toEqual(['distraction']);
  });

  it('passes keepalive through when the page is closing', async () => {
    const { recorder, calls } = setup();
    recorder.start('s1');
    recorder.noteFocus(50);
    await recorder.finish(true);

    expect(calls.map((c) => c.keepalive)).toEqual([true, true]);
  });

  it('still ends the session when sending readings fails, and reports a failed end as null', async () => {
    const failing = setup({ failReadings: true });
    failing.recorder.start('s1');
    failing.recorder.noteFocus(50);
    expect(await failing.recorder.finish()).toEqual(SUMMARY);

    const gone = setup({ failEnd: true });
    gone.recorder.start('s2');
    expect(await gone.recorder.finish()).toBeNull();
  });

  it('starts clean for a new session and records nothing without one', async () => {
    const { recorder, calls } = setup();
    recorder.noteFocus(80);
    recorder.noteContentType('quiz');
    recorder.awayStart();
    await recorder.flush();
    expect(calls).toEqual([]);

    recorder.start('s1', 'quiz');
    recorder.noteFocus(80);
    recorder.start('s2', 'mindmap');
    recorder.noteFocus(40);
    await recorder.flush();
    expect(calls).toEqual([{
      kind: 'readings',
      sessionId: 's2',
      keepalive: false,
      payload: { events: [{ score: 40, contentType: 'mindmap' }], switches: [] },
    }]);
  });

  it('keeps a timeline of focus, time away and switches for the report', async () => {
    const { recorder, tick } = setup();
    tick(1_000_000);
    recorder.start('s1');
    recorder.noteFocus(70);
    tick(15_000);
    recorder.noteFocus(40);
    tick(5_000);
    recorder.awayStart();
    tick(60_000);
    recorder.awayEnd();
    tick(1_000);
    recorder.awayStart();
    tick(1_000); // a glance, not drawn
    recorder.awayEnd();
    recorder.noteContentType('flipcard');
    tick(15_000);
    recorder.noteFocus(80);
    expect(recorder.lastTimeline).toBeNull();
    await recorder.finish();

    const timeline = recorder.lastTimeline!;
    expect(timeline.durationMs).toBe(97_000);
    expect(timeline.away).toEqual([{ start: 20_000, end: 80_000 }]);
    expect(timeline.switches).toEqual([{ t: 82_000, from: 'text', to: 'flipcard', at: 1_082_000 }]);
    // Readings taken, not the zeros counted for time away.
    expect(timeline.points).toEqual([{ t: 0, score: 70 }, { t: 15_000, score: 40 }, { t: 97_000, score: 80 }]);
  });

  it('thins a long timeline instead of growing without end', () => {
    const { recorder, tick } = setup();
    recorder.start('s1');
    for (let i = 0; i < MAX_TIMELINE_POINTS * 3; i++) {
      recorder.noteFocus(50);
      tick(15_000);
    }
    void recorder.finish();
    expect(recorder.lastTimeline!.points.length).toBeLessThanOrEqual(MAX_TIMELINE_POINTS);
  });
});
