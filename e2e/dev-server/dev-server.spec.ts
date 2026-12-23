import { test, expect } from '@playwright/test';

/** Does `npm run dev` work in a plain browser tab, without the app? */
test('the dev server renders the sidebar with fixture data', async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(String(err)));

  await page.goto('/');

  // The fixture session's row renders under its fixture project's name.
  await expect(
    page.getByRole('list', { name: 'Active sessions' }).getByRole('listitem'),
  ).toBeVisible();

  expect(pageErrors).toEqual([]);
});

/** Each of these panels has its own `PanelErrorBoundary`: an error in one must not replace the app. */
test.describe('a panel does not take down the app', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await expect(
      page.getByRole('list', { name: 'Active sessions' }).getByRole('listitem'),
    ).toBeVisible();
  });

  // The sidebar's session list is this test's "the rest of the app is still
  // alive" probe: the one thing an app-wide boundary's fallback would replace.
  const sidebarAlive = (page: import('@playwright/test').Page) =>
    expect(page.getByRole('list', { name: 'Active sessions' }).getByRole('listitem')).toBeVisible();

  test('command palette opens without taking the sidebar with it', async ({ page }) => {
    await page.getByRole('button', { name: 'Actions' }).click();
    await page
      .getByRole('button', { name: /^Command palette/ })
      .first()
      .click();
    await expect(page.getByRole('dialog').first()).toBeVisible();
    await sidebarAlive(page);
  });

  test('"+ New…" opens without taking the sidebar with it', async ({ page }) => {
    await page.getByRole('button', { name: 'Create new session' }).click();
    await expect(page.getByRole('dialog').first()).toBeVisible();
    await sidebarAlive(page);
  });

  test('Settings opens without taking the sidebar with it', async ({ page }) => {
    await page.getByRole('button', { name: 'Settings' }).click();
    await expect(page.getByRole('dialog').first()).toBeVisible();
    await sidebarAlive(page);
  });

  test('Digest opens without taking the sidebar with it', async ({ page }) => {
    await page.getByRole('button', { name: 'Actions' }).click();
    await page
      .getByRole('button', { name: /^Digest/ })
      .first()
      .click();
    await sidebarAlive(page);
  });
});

// Reports axe findings; does not fail on them.
test('the dev server runs an axe accessibility scan', async ({ page }, testInfo) => {
  let AxeBuilder: typeof import('@axe-core/playwright').default | undefined;
  try {
    ({ default: AxeBuilder } = await import('@axe-core/playwright'));
  } catch {
    test.skip(true, '@axe-core/playwright is not installed');
    return;
  }

  await page.goto('/');
  await expect(
    page.getByRole('list', { name: 'Active sessions' }).getByRole('listitem'),
  ).toBeVisible();

  const results = await new AxeBuilder({ page }).analyze();
  await testInfo.attach('axe-results.json', {
    body: JSON.stringify(results.violations, null, 2),
    contentType: 'application/json',
  });
  // eslint-disable-next-line no-console
  console.log(`axe: ${results.violations.length} violation type(s) found (see attachment)`);
});
