import { describe, expect, it } from 'vitest';
import { isOurs, reportShowsSwitches, studyProblems, TABS } from './browser-study.mjs';

const site = 'http://localhost:3000';
const backend = 'http://127.0.0.1:5005';
const clean = { site, backend, pageErrors: [], responses: [], failedRequests: [], steps: [{ name: 'uploading a note', ok: true }] };

describe('isOurs', () => {
  it('counts the site, a separate backend and a /backend/ path as ours', () => {
    expect(isOurs(`${site}/dashboard`, site, backend)).toBe(true);
    expect(isOurs(`${backend}/upload`, site, backend)).toBe(true);
    expect(isOurs('https://study-pilot.vercel.app/backend/upload', 'https://other.app', '')).toBe(true);
    expect(isOurs('https://fonts.googleapis.com/css', site, backend)).toBe(false);
  });
});

describe('studyProblems', () => {
  it('passes a clean walk', () => {
    expect(studyProblems(clean)).toEqual([]);
  });

  it('reports a failed step with its reason', () => {
    const steps = [{ name: 'uploading a second note', ok: false, detail: 'POST /upload answered 500' }];
    expect(studyProblems({ ...clean, steps })).toEqual(['uploading a second note did not work: POST /upload answered 500']);
  });

  it('reports progress sent to the wrong document, which answers 404', () => {
    const url = `${backend}/api/sections/doc-old/doc-new-section-1/progress`;
    const problems = studyProblems({ ...clean, responses: [{ method: 'POST', url, status: 404 }] });
    expect(problems).toEqual([`POST ${url} answered 404`]);
  });

  it('ignores errors from other hosts and reports page errors', () => {
    const problems = studyProblems({
      ...clean,
      pageErrors: ['x is undefined'],
      responses: [{ method: 'GET', url: 'https://cdn.jsdelivr.net/a.js', status: 404 }],
      failedRequests: [{ url: 'https://fonts.gstatic.com/f.woff2', error: 'net::ERR_TUNNEL_CONNECTION_FAILED' }],
    });
    expect(problems).toEqual(['uncaught error on the page: x is undefined']);
  });
});

describe('TABS', () => {
  it('covers every study format the dashboard offers', () => {
    expect(TABS.map((t) => t.name)).toEqual(['Flashcards', 'Quiz', 'Mind Map', 'Game']);
  });
});

describe('reportShowsSwitches', () => {
  it('reads the switch count from the session report', () => {
    expect(reportShowsSwitches('Studied\nUnder a minute\n1 mode switch\nStudy modes tried', 1)).toBe(true);
    expect(reportShowsSwitches('3 mode switches', 3)).toBe(true);
    expect(reportShowsSwitches('0 mode switches', 1)).toBe(false);
    expect(reportShowsSwitches('Session report', 1)).toBe(false);
  });
});

describe('installReminderStub', () => {
  it('records notifications, grants a first request and lets the walk hide the tab', async () => {
    const { installReminderStub } = await import('./browser-study.mjs');
    const doc = {};
    const win = {};
    const saved = { window: globalThis.window, document: globalThis.document };
    globalThis.window = win;
    globalThis.document = doc;
    try {
      installReminderStub();
      expect(win.Notification.permission).toBe('default');
      expect(await win.Notification.requestPermission()).toBe('granted');
      new win.Notification('Paused', { body: 'Come back', tag: 't' });
      expect(win.__walk.shown).toEqual([{ title: 'Paused', body: 'Come back', tag: 't' }]);
      expect(doc.visibilityState).toBe('visible');
      win.__walk.hidden = true;
      expect(doc.visibilityState).toBe('hidden');
      expect(doc.hidden).toBe(true);
      win.__walk.permission = 'denied';
      expect(await win.Notification.requestPermission()).toBe('denied');
    } finally {
      globalThis.window = saved.window;
      globalThis.document = saved.document;
    }
  });
});
