import { describe, expect, it } from 'vitest';
import { SessionRecorder, type SessionSummary, type SessionTransport } from './session-recorder';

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
});
