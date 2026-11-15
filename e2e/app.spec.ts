import { readFile } from 'node:fs/promises';

import { Page, expect, test } from '@playwright/test';

const VALID = 'node True (i: bool) returns (T: bool); let T = true; --%PROPERTY T; tel';
const FALSIFIABLE = 'node Echo (i: bool) returns (o: bool); let o = i; --%PROPERTY o; tel';

/** The lines of the editor that are on screen. */
const lines = (page: Page) => page.locator('.monaco-editor .view-lines');

async function type(page: Page, code: string): Promise<void> {
  await lines(page).click();
  await page.keyboard.insertText(code);
  await expect(lines(page)).toContainText(code.slice(0, 20));
}

async function check(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Check', exact: true }).click();
  await expect(page.locator('.statusbar')).toContainText(/Checked in|Kind 2 reported/);
}

test.beforeEach(async ({ page }) => {
  await page.goto('./');
  await expect(lines(page)).toBeVisible();
});

test('checks a valid property', async ({ page }) => {
  await type(page, VALID);
  await check(page);
  await expect(page.locator('.property-details')).toContainText('valid');
  await expect(page.locator('.statusbar')).toContainText('1 passed');
  await expect(page.locator('.kind-glyph-passed')).toHaveCount(1);
  // The address points to the job on the server.
  expect(page.url()).toMatch(/#temp_/);
});

test('shows the counterexample of a falsified property', async ({ page }) => {
  await type(page, FALSIFIABLE);
  await check(page);
  await expect(page.locator('.property-details')).toContainText('falsifiable');

  await page.getByRole('button', { name: 'Counterexample' }).click();
  await expect(page.getByRole('tab', { name: 'Simulation' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.locator('tr[data-kind="input"]')).toContainText('false');

  // The counterexample can be replayed with other inputs.
  await page.getByRole('button', { name: 'Edit inputs' }).click();
  await page.getByLabel('i at step 0').check();
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(page.locator('tr[data-kind="output"] .value').first()).toHaveText('true');
});

test('opens the counterexample from the icon next to the property', async ({ page }) => {
  await type(page, FALSIFIABLE);
  await check(page);
  await page.locator('.kind-glyph-failed').click();
  await expect(page.getByRole('tab', { name: 'Simulation' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.locator('app-simulation-panel')).toContainText('Counterexample');
});

test('highlights Lustre with the grammar of the VS Code extension', async ({ page }) => {
  await type(page, VALID);
  const color = (text: string) =>
    lines(page)
      .locator('span span', { hasText: new RegExp(`^${text}$`) })
      .first()
      .evaluate((span) => getComputedStyle(span).color);
  // Colors of VS Code's "Light+" theme.
  await expect.poll(() => color('node')).toBe('rgb(0, 0, 255)');
  await expect.poll(() => color('bool')).toBe('rgb(38, 127, 153)');
  await expect.poll(() => color('True')).toBe('rgb(121, 94, 38)');
});

test('reports a syntax error where it is', async ({ page }) => {
  await type(page, 'node X(a: int) returns (b: int); let b = ; tel');
  await check(page);
  await expect(page.getByRole('tab', { name: 'Log' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('app-log-panel')).toContainText('Syntax Error');
  await expect(page.locator('.kind-glyph-error')).toHaveCount(1);
  await expect(page.locator('.statusbar')).toContainText('1 error');
});

test('simulates an example that has a contract', async ({ page }) => {
  await page.goto('./#examples/StopwatchSpec');
  await expect(lines(page)).toContainText('stopwatch');

  await page.getByRole('button', { name: 'Simulate' }).first().click();
  await page.getByLabel('toggle at step 0').check();
  await page.getByRole('button', { name: 'Run', exact: true }).click();

  // The watch is started at step 0: it counts 1, 2, 3, ...
  const count = page.locator('tr[data-kind="output"]').first().locator('.value');
  await expect(count.nth(0)).toHaveText('1');
  await expect(count.nth(2)).toHaveText('3');
});

test('opens an example from the list', async ({ page, isMobile }) => {
  if (isMobile) {
    await page.getByRole('button', { name: 'Show the examples' }).click();
  }
  await page.getByLabel('Filter examples').fill('thermo');
  await page.getByRole('button', { name: 'Thermostat', exact: true }).click();
  await expect(lines(page)).toContainText('node');
  expect(page.url()).toContain('#examples/Thermostat');
  if (isMobile) {
    // The drawer gets out of the way.
    await expect(page.getByRole('button', { name: 'Show the examples' })).toBeVisible();
  }
});

test('downloads the program', async ({ page, isMobile }) => {
  await type(page, VALID);
  const download = page.waitForEvent('download');
  if (isMobile) {
    await page.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: 'Download' }).click();
  } else {
    await page.getByRole('button', { name: 'Download the program' }).click();
  }
  const file = await download;
  expect(file.suggestedFilename()).toBe('untitled.lus');
  expect(await readFile(await file.path(), 'utf8')).toBe(VALID);
});

test('opens a Lustre file', async ({ page }) => {
  await page.locator('input[type="file"]').setInputFiles({
    name: 'mine.lus',
    mimeType: 'text/plain',
    buffer: Buffer.from(VALID),
  });
  await expect(lines(page)).toContainText('node True');
});

test('shares a link that reopens the program', async ({ page, isMobile }) => {
  await type(page, VALID);
  if (isMobile) {
    await page.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: 'Copy link' }).click();
  } else {
    await page.getByRole('button', { name: 'Copy a link to this program' }).click();
  }
  await expect(page).toHaveURL(/#temp_/);
  const link = page.url();

  // Someone else opens the link: no draft in their browser.
  await page.evaluate(() => localStorage.clear());
  await page.goto('about:blank');
  await page.goto(link);
  await expect(lines(page)).toContainText('node True');
});

test('keeps the program across a reload', async ({ page }) => {
  await type(page, VALID);
  await page.waitForTimeout(600);
  await page.reload();
  await expect(lines(page)).toContainText('node True');
});

test('fits the screen', async ({ page }) => {
  await type(page, FALSIFIABLE);
  await check(page);
  const overflows = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(overflows).toBe(false);
});
