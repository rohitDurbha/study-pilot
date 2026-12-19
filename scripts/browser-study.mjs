// Walks a student's path through the dashboard in headless Chromium: upload a
// note through the upload dialog, check its key ideas, table, diagram and
// chart (and that a diagram Mermaid refuses shows as text), have a selected
// passage explained, open a concept's section, open every study tab, move to the next
// section, ask the assistant a question, then upload a second note and read
// it, and end the study session and check its report. It then leaves for
// another tab and checks that the focus score drops to 0, that one reminder
// is sent after 20 seconds, that a refused permission flashes the tab title
// and badges the favicon instead, and that a recap is offered on return. Last it uploads a programming note and a recipe, and
// checks the kind tag, code on a flashcard and the ordering game. It fails on uncaught page errors, on any 4xx or 5xx from the backend and
// on a tab that never draws its content. The HTTP study check in
// backend/live_check.py calls the same routes but cannot see what the
// dashboard sends, and the first walk found that a second upload failed and
// that progress went to the previously open document.
//
// CI runs it against a local copy whose backend talks to
// backend/fake_model_server.py, so it spends no Groq or Gemini quota.
//
// When LOSE_DATA_COMMAND is set, the walk runs it to empty the backend's
// database, the way a new serverless instance starts empty, then reloads and
// expects the dashboard to restore both notes from the copy it keeps in the
// browser.
//
//   SITE_URL=http://localhost:3000 BACKEND_URL=http://127.0.0.1:5005 node scripts/browser-study.mjs
//
// Playwright is not a project dependency. CI installs it for this step with
// `npm install --no-save playwright@1.63.0`.

import { execSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Headless Chromium has no camera, and the fonts and MediaPipe files come from
// CDNs the runner may not reach. None of that is the study path.
const IGNORED_CONSOLE = [/camera/i, /getUserMedia/i, /MediaPipe/i, /NotFoundError/i, /Requested device not found/i];

// Each tab and what it shows once its content is drawn.
export const TABS = [
  { name: 'Flashcards', shows: { text: /Card 1 of/ } },
  { name: 'Quiz', shows: { text: /Question 1 of/ } },
  { name: 'Mind Map', shows: { selector: '.react-flow__node' } },
  { name: 'Game', shows: { role: 'button', label: 'Submit' } },
];

export const NOTE = `# Photosynthesis

Plants capture light with chlorophyll. The light reactions make ATP and NADPH,
and the Calvin cycle uses them to fix carbon dioxide into sugar. One glucose
costs 18 ATP and 12 NADPH.
`;

/** The recipe's steps in order, as backend/fake_model_server.py answers them. */
const RECIPE_STEPS = ['Mix the dough', 'Let it rise', 'Shape the loaf', 'Bake it'];

/** True when a request went to the site or its backend rather than a CDN. */
export function isOurs(url, site, backend) {
  return url.startsWith(site) || (backend && url.startsWith(backend)) || url.includes('/backend/');
}

/** Problems worth failing on, from what the walk saw. */
export function studyProblems({ site, backend, pageErrors, responses, failedRequests, steps }) {
  const problems = [];
  for (const { name, ok, detail } of steps) {
    if (!ok) problems.push(`${name} did not work${detail ? `: ${detail}` : ''}`);
  }
  for (const message of pageErrors) problems.push(`uncaught error on the page: ${message}`);
  for (const { method, url, status } of responses) {
    if (status >= 400 && isOurs(url, site, backend)) problems.push(`${method} ${url} answered ${status}`);
  }
  for (const { url, error } of failedRequests) {
    if (isOurs(url, site, backend)) problems.push(`${url} failed: ${error}`);
  }
  return problems;
}

/** True when the session report's text counts this many mode switches. */
export function reportShowsSwitches(text, count) {
  const match = /(\d+) mode switch(?:es)?/.exec(text);
  return Boolean(match) && Number(match[1]) === count;
}

export function isIgnoredConsole(text) {
  return IGNORED_CONSOLE.some((pattern) => pattern.test(text));
}

/**
 * Runs in the page before any of its scripts. Headless Chromium has no
 * notification centre and never hides its only tab, so the walk replaces the
 * Notification API with one that records what it is asked to show, and lets
 * the walk hide and show the tab.
 */
export function installReminderStub() {
  const state = { hidden: false, permission: 'default', shown: [] };
  window.__walk = state;
  class WalkNotification {
    static get permission() {
      return state.permission;
    }
    static async requestPermission() {
      if (state.permission === 'default') state.permission = 'granted';
      return state.permission;
    }
    constructor(title, options = {}) {
      state.shown.push({ title, body: options.body || '', tag: options.tag || '' });
    }
    close() {}
  }
  window.Notification = WalkNotification;
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (state.hidden ? 'hidden' : 'visible') });
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => state.hidden });
}

async function setTabHidden(page, hidden) {
  await page.evaluate((value) => {
    window.__walk.hidden = value;
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
}

function shownLocator(page, shows) {
  if (shows.selector) return page.locator(shows.selector).first();
  if (shows.role) return page.getByRole(shows.role, { name: shows.label, exact: true });
  return page.getByText(shows.text).first();
}

async function main() {
  const site = (process.env.SITE_URL || process.argv[2] || '').trim().replace(/\/+$/, '');
  const backend = (process.env.BACKEND_URL || '').trim().replace(/\/+$/, '');
  if (!site) {
    console.log('Set SITE_URL to the site to walk.');
    return 2;
  }
  const folder = mkdtempSync(join(tmpdir(), 'study-walk-'));
  const notes = [
    ['photosynthesis.md', NOTE],
    ['photosynthesis-again.md', NOTE],
    ['loops.md', '# Loops\n\nA Python for loop repeats its body.\n'],
    ['bread.md', '# Bread\n\nA recipe. Mix the dough, let it rise, shape the loaf and bake it.\n'],
  ].map(([name, text]) => {
    const path = join(folder, name);
    writeFileSync(path, text);
    return path;
  });

  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  await page.addInitScript(installReminderStub);
  const pageErrors = [];
  const responses = [];
  const failedRequests = [];
  const steps = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !isIgnoredConsole(msg.text())) console.log(`console error: ${msg.text().slice(0, 300)}`);
  });
  page.on('response', (res) => responses.push({ method: res.request().method(), url: res.url(), status: res.status() }));
  page.on('requestfailed', (req) => {
    const error = req.failure()?.errorText ?? 'failed';
    if (error !== 'net::ERR_ABORTED') failedRequests.push({ url: req.url(), error });
  });

  async function step(name, run) {
    try {
      await run();
      steps.push({ name, ok: true });
      console.log(`ok   ${name}`);
    } catch (err) {
      const detail = err.message.split('\n')[0];
      steps.push({ name, ok: false, detail });
      console.log(`FAIL ${name}: ${detail}`);
    }
  }

  async function upload(path) {
    const reply = page.waitForResponse((res) => res.url().endsWith('/upload') && res.request().method() === 'POST', { timeout: 180000 });
    await page.getByRole('button', { name: /Add material/ }).click();
    await page.locator('input[type=file]').setInputFiles(path);
    const res = await reply;
    if (res.status() !== 200) throw new Error(`POST /upload answered ${res.status()}`);
    const body = await res.json();
    await page.getByRole('button', { name: 'Done with this section' }).waitFor({ timeout: 30000 });
    return body.data.sections;
  }

  try {
    await page.goto(`${site}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 90000 });
    await page.getByRole('button', { name: /Add material/ }).waitFor({ timeout: 90000 });

    let sections = [];
    await step('uploading a note', async () => {
      sections = await upload(notes[0]);
    });
    await step('key ideas, a table and a diagram in the reading view', async () => {
      await page.getByRole('region', { name: 'Key ideas' }).getByText('Light energy is stored').waitFor({ timeout: 10000 });
      await page.locator('article .prose table td', { hasText: 'ATP and NADPH' }).waitFor({ timeout: 10000 });
      const svg = page.locator('figure[data-visual=diagram] svg');
      await svg.waitFor({ timeout: 60000 });
      if (!(await svg.textContent()).includes('Light (sun)')) throw new Error('the diagram lost its labels');
    });
    await step('the diagram is drawn again in the dark theme', async () => {
      const fill = () => page.locator('figure[data-visual=diagram] svg .node rect').first().evaluate((el) => getComputedStyle(el).fill);
      const light = await fill();
      await page.evaluate(() => document.documentElement.classList.add('dark'));
      await page.waitForTimeout(1500);
      const dark = await fill();
      await page.screenshot({ path: 'browser-study-dark.png' });
      await page.evaluate(() => document.documentElement.classList.remove('dark'));
      if (light === dark) throw new Error(`the boxes stayed ${light}`);
    });
    await step('explaining a selected passage with a diagram', async () => {
      await page.locator('article .prose p').first().evaluate((p) => window.getSelection().selectAllChildren(p));
      const asked = page.waitForResponse((res) => res.url().includes('/api/agent/chat'), { timeout: 60000 });
      const toolbar = page.getByRole('toolbar', { name: 'Explain this passage' });
      await toolbar.waitFor({ timeout: 10000 });
      const [bar, passage] = [await toolbar.boundingBox(), await page.locator('article .prose p').first().boundingBox()];
      const gap = Math.max(passage.y - (bar.y + bar.height), bar.y - (passage.y + passage.height));
      if (gap < 0 || gap > 40) throw new Error(`the buttons are ${gap}px from the passage`);
      await toolbar.getByRole('button', { name: 'Diagram' }).click({ timeout: 10000 });
      const res = await asked;
      if (res.status() !== 200) throw new Error(`POST /api/agent/chat answered ${res.status()}`);
      const { message } = res.request().postDataJSON();
      if (!message.includes('Chlorophyll absorbs light')) throw new Error(`the passage was not sent: ${message}`);
      const chat = page.getByRole('region', { name: 'Study Assistant' });
      await chat.locator('svg[id^=sp-diagram]').waitFor({ timeout: 30000 });
      await chat.getByRole('button', { name: 'Minimise assistant' }).click();
      await chat.waitFor({ state: 'detached', timeout: 10000 });
    });
    for (const tab of TABS) {
      await step(`the ${tab.name} tab`, async () => {
        await page.getByRole('button', { name: tab.name, exact: true }).click();
        await shownLocator(page, tab.shows).waitFor({ timeout: 120000 });
      });
    }
    if (sections.length > 1) {
      await step('opening the second section', async () => {
        await page.getByRole('button', { name: 'Reading', exact: true }).click();
        await page.getByRole('button', { name: new RegExp(sections[1].title) }).first().click();
        await page.getByRole('heading', { name: sections[1].title }).first().waitFor({ timeout: 15000 });
      });
    }
    await step('a concept opens its section, which draws a chart and puts a broken diagram in words', async () => {
      const concepts = page.getByRole('region', { name: 'Concepts' });
      await concepts.getByRole('button', { name: 'Light reactions' }).click();
      await page.getByRole('heading', { name: 'Light reactions', level: 1 }).waitFor({ timeout: 15000 });
      await concepts.getByRole('button', { name: 'Calvin cycle' }).click();
      await page.getByRole('heading', { name: 'Calvin cycle', level: 1 }).waitFor({ timeout: 15000 });
      await concepts.getByRole('region', { name: 'About Calvin cycle' }).getByRole('button', { name: 'Light reactions', exact: true }).waitFor({ timeout: 5000 });
      const chart = page.locator('figure[data-visual=chart]');
      await chart.locator('.recharts-bar-rectangle').nth(1).waitFor({ timeout: 30000 });
      await chart.locator('.recharts-xAxis').getByText('NADPH', { exact: true }).waitFor({ timeout: 5000 });
      const broken = page.locator('figure[data-visual=diagram]');
      await broken.getByText('Carbon dioxide goes round the cycle').waitFor({ timeout: 30000 });
      await page.locator('figure[data-visual=diagram] .sp-shimmer').waitFor({ state: 'detached', timeout: 30000 });
      if (await broken.locator('svg').count()) throw new Error('the broken diagram was drawn');
      await page.waitForTimeout(600); // the reading view fades in
      await page.screenshot({ path: 'browser-study-visuals.png' });
    });
    await step('asking the assistant', async () => {
      await page.getByRole('button', { name: /Study Assistant/ }).first().click();
      const box = page.getByPlaceholder(/Search/);
      await box.fill('What does the Calvin cycle use?');
      const reply = page.waitForResponse((res) => res.url().includes('/api/agent/chat'), { timeout: 120000 });
      await box.press('Enter');
      const res = await reply;
      if (res.status() !== 200) throw new Error(`POST /api/agent/chat answered ${res.status()}`);
      await page.getByRole('button', { name: 'Quiz me' }).waitFor({ timeout: 15000 });
    });
    await step('uploading a second note', async () => {
      await page.keyboard.press('Escape');
      await upload(notes[1]);
    });
    await step('reloading keeps the documents', async () => {
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.getByRole('button', { name: 'Done with this section' }).waitFor({ timeout: 60000 });
    });
    await step('ending the session shows its report', async () => {
      // The reload started a fresh session on the reading view, so one switch
      // to the flashcards is the only one the report should count.
      await page.getByRole('button', { name: 'Flashcards', exact: true }).click();
      await shownLocator(page, TABS[0].shows).waitFor({ timeout: 120000 });
      const ended = page.waitForResponse((res) => /\/api\/sessions\/[^/]+\/end$/.test(res.url()), { timeout: 30000 });
      await page.getByRole('button', { name: 'End session' }).first().click();
      const res = await ended;
      if (res.status() !== 200) throw new Error(`ending the session answered ${res.status()}`);
      const report = page.getByRole('dialog', { name: 'Session report' });
      await report.waitFor({ timeout: 15000 });
      const text = await report.innerText();
      if (!reportShowsSwitches(text, 1)) throw new Error(`the report does not show one mode switch: ${text.replace(/\s+/g, ' ').slice(0, 300)}`);
      const started = page.waitForResponse((r) => r.url().endsWith('/api/sessions') && r.request().method() === 'POST', { timeout: 30000 });
      await report.getByRole('button', { name: 'Keep studying' }).click();
      if ((await started).status() !== 200) throw new Error('no fresh session started after the report');
    });
    await step('without a camera the focus panel still shows a score', async () => {
      // Headless Chromium has no camera, so this score comes only from how
      // the walk reads, scrolls and answers.
      const panel = page.getByRole('region', { name: 'Focus', exact: true });
      await panel.getByText(/judged from how you read and answer/).waitFor({ timeout: 10000 });
      const score = (await panel.locator('span.text-3xl').innerText()).trim();
      if (!/^\d+$/.test(score) || Number(score) < 35) throw new Error(`the focus panel shows "${score}" without a camera`);
    });
    await step('the focus panel learns how this student reads', async () => {
      // Nothing is saved yet in this fresh browser, so the open session starts
      // the two minute baseline.
      const panel = page.getByRole('region', { name: 'Focus', exact: true });
      await panel.getByText(/Getting to know how you read/).waitFor({ timeout: 10000 });
    });
    await step('leaving the tab drops focus to 0 and sends one reminder', async () => {
      // The page offers reminders once a session starts, and turning them on
      // asks the (stubbed) browser, which grants them.
      await page.getByRole('button', { name: 'Turn on reminders' }).click({ timeout: 15000 });
      await setTabHidden(page, true);
      await page.getByText('Away on another tab or app').first().waitFor({ timeout: 5000 });
      await page.waitForTimeout(21000);
      const shown = await page.evaluate(() => window.__walk.shown);
      if (shown.length !== 1 || !/paused/.test(shown[0].title) || !shown[0].title.includes('photosynthesis')) {
        throw new Error(`expected one reminder naming the material, saw ${JSON.stringify(shown)}`);
      }
    });
    await step('coming back offers a recap', async () => {
      await setTabHidden(page, false);
      await page.getByText(/You were away for/).first().waitFor({ timeout: 5000 });
      const recap = page.waitForResponse((res) => res.url().endsWith('/api/agent/recap'), { timeout: 60000 });
      await page.getByRole('button', { name: 'Recap please' }).click();
      const res = await recap;
      if (res.status() !== 200) throw new Error(`POST /api/agent/recap answered ${res.status()}`);
      const { recap: text } = await res.json();
      await page.getByRole('status').filter({ hasText: text.trim().slice(0, 40) }).first().waitFor({ timeout: 10000 });
      const shown = await page.evaluate(() => window.__walk.shown.length);
      if (shown !== 1) throw new Error(`${shown} reminders were sent, expected 1`);
    });
    await step('a refused permission flashes the title and badges the icon instead', async () => {
      await page.evaluate(() => { window.__walk.permission = 'denied'; });
      await setTabHidden(page, true);
      await page.waitForTimeout(21000);
      const badged = await page.evaluate(() => ({
        badge: Boolean(document.querySelector('link[data-reminder-badge]')),
        shown: window.__walk.shown.length,
      }));
      await page.waitForFunction(() => document.title.startsWith('(1) '), null, { timeout: 3000 });
      if (!badged.badge || badged.shown !== 1) throw new Error(`badge ${badged.badge}, notifications ${badged.shown}`);
      await setTabHidden(page, false);
      const cleared = await page.evaluate(() => ({
        badge: Boolean(document.querySelector('link[data-reminder-badge]')),
        title: document.title,
      }));
      if (cleared.badge || cleared.title.startsWith('(1) ')) throw new Error(`the tab still calls for attention: ${JSON.stringify(cleared)}`);
      await page.getByRole('button', { name: "I'm good" }).first().click();
    });
    const loseData = (process.env.LOSE_DATA_COMMAND || '').trim();
    if (loseData) {
      await step('a backend that lost its data gets both notes back', async () => {
        // Leave the page first, which ends the open session, the way a closed
        // tab and a fresh serverless instance would meet.
        const ended = page.waitForResponse((res) => /\/api\/sessions\/[^/]+\/end$/.test(res.url()), { timeout: 10000 }).catch(() => null);
        await page.goto('about:blank');
        await ended;
        execSync(loseData, { stdio: 'inherit' });
        const restores = [];
        const seen = (res) => {
          if (/\/api\/documents\/[^/]+\/restore$/.test(res.url())) restores.push(res);
        };
        page.on('response', seen);
        const listed = page.waitForResponse(
          (res) => res.url().endsWith('/api/documents') && res.request().method() === 'GET' && restores.length > 0,
          // Each restore indexes the note for RAG, which loads the embedding
          // model on a cold backend, so allow as long as an upload.
          { timeout: 180000 },
        );
        await page.goto(`${site}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 90000 });
        const documents = (await (await listed).json()).documents || [];
        await page.getByRole('button', { name: 'Done with this section' }).waitFor({ timeout: 60000 });
        page.off('response', seen);
        const replies = await Promise.all(restores.map(async (res) => [res.status(), (await res.json()).restored]));
        if (replies.length !== 2 || replies.some(([status, restored]) => status !== 200 || restored !== true)) {
          throw new Error(`expected two restores, saw ${JSON.stringify(replies)}`);
        }
        const names = documents.map((d) => d.filename);
        if (names.join(',') !== 'photosynthesis-again.md,photosynthesis.md') {
          throw new Error(`the backend lists ${JSON.stringify(names)} after the restore`);
        }
      });
    }
    // Last, because the step above expects exactly two notes.
    await step('a programming note is tagged and its cards show code for the chosen reader', async () => {
      await page.getByLabel('Write for').selectOption('high_school');
      await upload(notes[2]);
      await page.getByRole('button', { name: /Loops in Python.*Programming/ }).waitFor({ timeout: 10000 });
      const asked = page.waitForRequest((req) => req.url().endsWith('/generate-flashcards'), { timeout: 30000 });
      await page.getByRole('button', { name: 'Flashcards', exact: true }).click();
      const { audience } = (await asked).postDataJSON();
      if (audience !== 'high_school') throw new Error(`the flashcards were asked for with audience ${audience}`);
      const code = page.locator('code', { hasText: 'for i in range(3):' }).first();
      await code.waitFor({ timeout: 30000 });
      if (!(await code.innerText()).includes('\n')) throw new Error('the code lost its line breaks');
    });
    await step('the steps of a recipe can be put back in order', async () => {
      await upload(notes[3]);
      await page.getByRole('button', { name: 'Game', exact: true }).click();
      await page.getByText('Put the steps in order.').waitFor({ timeout: 30000 });
      const chips = await page.locator('button[aria-pressed][draggable]').allInnerTexts();
      if (chips.join() === RECIPE_STEPS.join()) throw new Error('the steps are already in order');
      for (const [i, name] of RECIPE_STEPS.entries()) {
        await page.getByRole('button', { name, exact: true }).click();
        await page.getByText(`Step ${i + 1}`, { exact: true }).click();
      }
      await page.getByRole('button', { name: 'Submit', exact: true }).click();
      await page.getByText(/You matched\s+4\s+of 4/).waitFor({ timeout: 10000 });
    });
    await step('a saved baseline sets the reading pace and can be relearned', async () => {
      await page.evaluate(() => localStorage.setItem('sp-focus-baseline', JSON.stringify({
        version: 1, readingWpm: 150, ear: null, gazeCenter: null, blinkRate: null, savedAt: Date.now(),
      })));
      await page.reload();
      const panel = page.getByRole('region', { name: 'Focus', exact: true });
      await panel.getByText('Tuned to your reading pace of about 150 words a minute.').waitFor({ timeout: 30000 });
      await panel.getByRole('button', { name: 'Relearn' }).click();
      await panel.getByText(/Getting to know how you read/).waitFor({ timeout: 10000 });
      const left = await page.evaluate(() => localStorage.getItem('sp-focus-baseline'));
      if (left) throw new Error(`Relearn left the baseline saved: ${left}`);
    });
  } catch (err) {
    steps.push({ name: 'loading the dashboard', ok: false, detail: err.message.split('\n')[0] });
  }
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'browser-study.png' }).catch(() => {});
  await browser.close();

  const problems = studyProblems({ site, backend, pageErrors, responses, failedRequests, steps });
  if (problems.length) {
    console.log('Browser study walk failed:\n  ' + problems.join('\n  '));
    return 1;
  }
  console.log(`Browser study walk passed for ${site}.`);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().then((code) => process.exit(code), (err) => { console.error(err); process.exit(1); });
}
