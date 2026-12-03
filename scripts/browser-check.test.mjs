import { describe, expect, it } from 'vitest';
import { isIgnoredConsole, problemsFrom } from './browser-check.mjs';

const site = 'https://study-pilot.vercel.app';
const healthy = {
  site,
  finalUrl: `${site}/dashboard`,
  pageErrors: [],
  responses: [
    { url: `${site}/dashboard`, status: 200 },
    { url: `${site}/backend/api/documents`, status: 200 },
    { url: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm/x.js', status: 200 },
  ],
  failedRequests: [],
  sawDashboard: true,
  documentsStatus: 200,
  dialogOpened: true,
};

describe('problemsFrom', () => {
  it('passes a dashboard that rendered, listed documents and opened the dialog', () => {
    expect(problemsFrom(healthy)).toEqual([]);
  });

  it('reports a page that threw, a failing API call and a missing redirect', () => {
    const problems = problemsFrom({
      ...healthy,
      finalUrl: `${site}/`,
      pageErrors: ["Cannot read properties of undefined (reading 'map')"],
      responses: [{ url: `${site}/backend/api/documents`, status: 500 }],
      documentsStatus: 500,
    });
    expect(problems).toContain(`the home page did not send the visitor to /dashboard, it stayed on ${site}/`);
    expect(problems).toContain("uncaught error on the page: Cannot read properties of undefined (reading 'map')");
    expect(problems).toContain(`${site}/backend/api/documents answered 500`);
    expect(problems).toContain("the dashboard's GET /backend/api/documents answered 500");
  });

  it('ignores other hosts but not a backend on another origin', () => {
    const problems = problemsFrom({
      ...healthy,
      responses: [{ url: 'https://cdn.example.com/a.js', status: 404 }],
      failedRequests: [
        { url: 'https://fonts.example.com/x.woff2', error: 'net::ERR_FAILED' },
        { url: 'http://localhost:5099/backend/api/documents', error: 'net::ERR_CONNECTION_REFUSED' },
      ],
    });
    expect(problems).toEqual(['http://localhost:5099/backend/api/documents failed: net::ERR_CONNECTION_REFUSED']);
  });

  it('reports a dashboard that never rendered or a dialog that never opened', () => {
    const problems = problemsFrom({ ...healthy, sawDashboard: false, documentsStatus: null, dialogOpened: false });
    expect(problems).toEqual([
      'the dashboard never showed its sidebar and upload button',
      "the dashboard's GET /backend/api/documents answered nothing",
      'clicking the upload button did not open the upload dialog',
    ]);
  });
});

describe('isIgnoredConsole', () => {
  it('ignores the camera errors a headless browser always has', () => {
    expect(isIgnoredConsole('Failed to start camera: Event')).toBe(true);
    expect(isIgnoredConsole('MediaPipe GPU delegate unavailable, using the CPU')).toBe(true);
    expect(isIgnoredConsole('TypeError: x is not a function')).toBe(false);
  });
});
