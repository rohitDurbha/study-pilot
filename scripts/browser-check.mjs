// Loads the live site in headless Chromium the way a visitor would and fails
// when the dashboard does not render, a script on the page throws, or a
// request to the site or its backend fails. The plain page check in
// backend/live_check.py only sees the HTML shell, because the dashboard is
// rendered in the browser. Nothing here uploads a file or calls a model, so
// it spends none of the Groq or Gemini free tier quota.
//
//   SITE_URL=https://study-pilot-kohl.vercel.app node scripts/browser-check.mjs
//
// Playwright is not a project dependency. The workflows install it for this
// step with `npm install --no-save playwright@1.63.0`.

// Headless Chromium has no camera, so the focus tracker always logs these.
const IGNORED_CONSOLE = [/camera/i, /getUserMedia/i, /MediaPipe/i, /NotFoundError/i, /Requested device not found/i];

/** Problems worth failing on, from what the page did while it loaded. */
export function problemsFrom({ site, finalUrl, pageErrors, responses, failedRequests, sawDashboard, documentsStatus, dialogOpened }) {
  const problems = [];
  const ours = (url) => url.startsWith(site) || url.includes('/backend/');
  if (!finalUrl.includes('/dashboard')) problems.push(`the home page did not send the visitor to /dashboard, it stayed on ${finalUrl}`);
  if (!sawDashboard) problems.push('the dashboard never showed its sidebar and upload button');
  if (documentsStatus !== 200) problems.push(`the dashboard's GET /backend/api/documents answered ${documentsStatus ?? 'nothing'}`);
  if (!dialogOpened) problems.push('clicking the upload button did not open the upload dialog');
  for (const message of pageErrors) problems.push(`uncaught error on the page: ${message}`);
  for (const { url, status } of responses) {
    if (status >= 400 && ours(url)) problems.push(`${url} answered ${status}`);
  }
  for (const { url, error } of failedRequests) {
    if (ours(url)) problems.push(`${url} failed: ${error}`);
  }
  return problems;
}

export function isIgnoredConsole(text) {
  return IGNORED_CONSOLE.some((pattern) => pattern.test(text));
}

async function main() {
  const site = (process.env.SITE_URL || process.argv[2] || '').trim().replace(/\/+$/, '');
  if (!site) {
    console.log('Set SITE_URL to the site to check.');
    return 2;
  }
  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const pageErrors = [];
  const responses = [];
  const failedRequests = [];
  let documentsStatus = null;
  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !isIgnoredConsole(msg.text())) console.log(`console error: ${msg.text().slice(0, 300)}`);
  });
  page.on('response', (res) => {
    responses.push({ url: res.url(), status: res.status() });
    if (res.url().includes('/backend/api/documents') && res.request().method() === 'GET') documentsStatus = res.status();
  });
  page.on('requestfailed', (req) => {
    const error = req.failure()?.errorText ?? 'failed';
    // Navigating away aborts requests that were still loading, which is not a fault.
    if (error !== 'net::ERR_ABORTED') failedRequests.push({ url: req.url(), error });
  });

  let sawDashboard = false;
  let dialogOpened = false;
  try {
    await page.goto(`${site}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForURL(/\/dashboard/, { timeout: 30000 }).catch(() => {});
    // A cold function can take a while to answer the document list.
    await page.waitForResponse((res) => res.url().includes('/backend/api/documents'), { timeout: 90000 }).catch(() => {});
    const addSource = page.getByRole('button', { name: /Add material/ });
    await addSource.waitFor({ timeout: 30000 });
    sawDashboard = await page.getByText('StudyPilot', { exact: true }).first().isVisible();
    await addSource.click();
    dialogOpened = await page
      .getByText('Add study material')
      .waitFor({ timeout: 10000 })
      .then(() => true, () => false);
  } catch (err) {
    console.log(`The page did not finish loading: ${err.message.split('\n')[0]}`);
  }
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'browser-check.png' }).catch(() => {});
  const finalUrl = page.url();
  await browser.close();

  const problems = problemsFrom({ site, finalUrl, pageErrors, responses, failedRequests, sawDashboard, documentsStatus, dialogOpened });
  if (problems.length) {
    console.log('Browser check failed:\n  ' + problems.join('\n  '));
    return 1;
  }
  console.log(`Browser check passed for ${site}. The dashboard rendered, listed documents and opened the upload dialog.`);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().then((code) => process.exit(code), (err) => { console.error(err); process.exit(1); });
}
