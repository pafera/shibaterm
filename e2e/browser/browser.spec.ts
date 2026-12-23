import { test, expect, type Page } from '@playwright/test';

/**
 * The built front end in a Chromium tab against the real binary: real WebSocket,
 * fixture database. It does not cover the native window, which is WebKit.
 */
const PAGE_URL = process.env.E2E_GUI_PAGE_URL;

async function gotoApp(page: Page): Promise<void> {
  if (!PAGE_URL) {
    throw new Error(
      'E2E_GUI_PAGE_URL is not set: run via e2e/browser/run.sh, which boots the binary and exports it',
    );
  }
  await page.goto(PAGE_URL);
}

/**
 * Failure-only diagnostic for a missing sidebar: first-paint text, page
 * errors and console lines, dumped to the test output (not an assertion)
 * so a red run names the break instead of just timing out. Poll-free.
 */
async function dumpFirstPaint(page: Page, pageErrors: string[], consoleLines: string[]): Promise<void> {
  try {
    const text = await page.evaluate(
      () => document.body?.innerText?.slice(0, 2000) ?? '(no body)',
    );
    // eslint-disable-next-line no-console
    console.log(
      `[e2e] first paint text:\n${text}\n[e2e] pageerrors: ${JSON.stringify(pageErrors)}\n[e2e] console: ${JSON.stringify(consoleLines.slice(0, 30))}`,
    );
  } catch (err) {
    // eslint-disable-next-line no-console
    console.log(`[e2e] diagnostic evaluate failed: ${String(err)}`);
  }
}

/**
 * "The sidebar is alive" probe: the fixture project's row. It renders only after
 * the real `list_projects` call returns. The session itself is no probe: start-up
 * ends every session that a previous run left active.
 */
const sidebarAlive = (page: Page) =>
  expect(
    page.getByRole('list', { name: 'Projects' }).getByRole('listitem').first(),
  ).toBeVisible({ timeout: 10_000 });

const recentEntry = (page: Page) =>
  page.getByRole('button', { name: /oracleproj/ }).first();

test('the app renders the sidebar with seeded data over the real WS server', async ({
  page,
}) => {
  const pageErrors: string[] = [];
  const consoleLines: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(String(err)));
  page.on('console', (msg) => consoleLines.push(`${msg.type()}: ${msg.text()}`));

  await gotoApp(page);

  // The seeded fixture's project renders in the sidebar, served by the
  // real binary (no devMocks fixture), and its recent-project entry
  // renders in the welcome region.
  try {
    await sidebarAlive(page);
    await expect(recentEntry(page)).toBeVisible();
  } catch (err) {
    await dumpFirstPaint(page, pageErrors, consoleLines);
    throw err;
  }

  // Nothing thrown on the way up — an uncaught token/WS/shim crash here is
  // the exact failure this harness exists to catch.
  expect(pageErrors).toEqual([]);
});

/**
 * The four panels the audit's dev-harness run found replacing the *entire*
 * app (every terminal, via the single app-wide boundary) on a render error:
 * command palette, "+ New…", Settings, and Digest. Each opens inside its
 * own `PanelErrorBoundary`; if that regresses on the real server, this is
 * what goes red first.
 */
test.describe('the four panels that used to take down the whole app', () => {
  test.beforeEach(async ({ page }) => {
    await gotoApp(page);
    await sidebarAlive(page);
  });

  test('command palette opens without taking the sidebar with it', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));
    await page.getByRole('button', { name: 'Actions' }).click();
    await page
      .getByRole('button', { name: /^Command palette/ })
      .first()
      .click();
    await expect(page.getByRole('dialog').first()).toBeVisible();
    await sidebarAlive(page);
    expect(pageErrors).toEqual([]);
  });

  test('"+ New…" opens without taking the sidebar with it', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));
    await page.getByRole('button', { name: 'Create new session' }).click();
    await expect(page.getByRole('dialog').first()).toBeVisible();
    await sidebarAlive(page);
    expect(pageErrors).toEqual([]);
  });

  test('Settings opens without taking the sidebar with it', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));
    await page.getByRole('button', { name: 'Settings' }).click();
    await expect(page.getByRole('dialog').first()).toBeVisible();
    await sidebarAlive(page);
    expect(pageErrors).toEqual([]);
  });

  test('Digest opens without taking the sidebar with it', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));
    await page.getByRole('button', { name: 'Actions' }).click();
    await page
      .getByRole('button', { name: /^Digest/ })
      .first()
      .click();
    await expect(page.getByRole('dialog').first()).toBeVisible();
    await sidebarAlive(page);
    expect(pageErrors).toEqual([]);
  });
});

// Reports axe findings; does not fail on them.
test('the app runs an axe accessibility scan', async ({ page }, testInfo) => {
  let AxeBuilder: typeof import('@axe-core/playwright').default | undefined;
  try {
    ({ default: AxeBuilder } = await import('@axe-core/playwright'));
  } catch {
    test.skip(true, '@axe-core/playwright is not installed');
    return;
  }

  await gotoApp(page);
  await sidebarAlive(page);

  const results = await new AxeBuilder({ page }).analyze();
  await testInfo.attach('axe-results.json', {
    body: JSON.stringify(results.violations, null, 2),
    contentType: 'application/json',
  });
  // eslint-disable-next-line no-console
  console.log(`axe: ${results.violations.length} violation type(s) found (see attachment)`);
});
