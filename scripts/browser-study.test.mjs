import { describe, expect, it } from 'vitest';
import { isOurs, studyProblems, TABS } from './browser-study.mjs';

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
