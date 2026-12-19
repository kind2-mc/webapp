import { readFile } from 'node:fs/promises';

import { Page, expect, test } from '@playwright/test';

const VALID = 'node True (i: bool) returns (T: bool); let T = true; --%PROPERTY T; tel';
const FALSIFIABLE = 'node Echo (i: bool) returns (o: bool);\nlet\no = i;\n--%PROPERTY o;\ntel\n';

/** One of each kind of declaration, a falsifiable property and an unrealizable contract. */
const PROGRAM = `type Color = enum { Red, Green, Blue };
const N: int = 3;
node imported Bad(x: int) returns (y: int);
(*@contract guarantee "G1" y > x; guarantee "G2" y < x; *)
node Counter(reset: bool) returns (c: int);
let c = 0 -> if reset then 0 else pre c + 1; tel
node Top(reset: bool; color: Color; arr: int^3) returns (ok: bool);
var c: int;
let c = Counter(reset); ok = c >= 0; --%PROPERTY ok; --%PROPERTY c < 2; tel
`;

/** The lines of the editor that are on screen. */
const lines = (page: Page) => page.locator('.monaco-editor .view-lines');
/** The results: the "Properties" view. */
const tree = (page: Page) => page.locator('app-properties-panel');
const component = (page: Page, name: string) => tree(page).locator(`[id="component-${name}"]`);

async function type(page: Page, code: string): Promise<void> {
  await lines(page).click();
  await page.keyboard.insertText(code);
  await expect(lines(page)).toContainText(code.split('\n')[0].slice(0, 20));
}

/** The modifier key of the platform the editor believes it runs on. */
async function modifier(page: Page): Promise<string> {
  return (await page.evaluate(() => /Mac/.test(navigator.userAgent))) ? 'Meta' : 'Control';
}

/** Presses Check and waits for the checks to end. */
async function check(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Check', exact: true }).click();
  await expect(page.locator('.statusbar .status')).not.toHaveText(/Ready|Checking/);
}

test.beforeEach(async ({ page }) => {
  await page.goto('./');
  await expect(lines(page)).toBeVisible();
  await expect(page.locator('.statusbar .server')).toContainText('Kind 2');
});

test.describe('checking', () => {
  test('checks the program from the Check button', async ({ page }) => {
    await type(page, VALID);
    await expect(component(page, 'True')).toBeVisible();
    await check(page);
    await expect(component(page, 'True').locator('.property .detail')).toContainText('valid');
    await expect(page.locator('.statusbar .status')).toContainText('1 passed');
    await expect(page.locator('.kind-glyph-icon-passed')).not.toHaveCount(0);
  });

  test('checks a specific node from its code lens', async ({ page, isMobile }) => {
    test.skip(isMobile, 'code lenses are checked on the desktop layout');
    await type(page, PROGRAM);
    await expect(component(page, 'Top')).toBeVisible();
    const lens = page.locator('.monaco-editor .codelens-decoration a', {
      hasText: 'Check Properties',
    });
    await expect(lens).not.toHaveCount(0);
    // The last component is Top.
    await lens.last().click();
    await expect(component(page, 'Top').locator('.property')).toHaveCount(2);
    // Counter was not asked for: it stays unchecked.
    await expect(component(page, 'Counter').locator('.property')).toHaveCount(0);
    await expect(page.locator('.statusbar .status')).toContainText('1 passed · 1 failed');
  });

  test('offers each kind of component the actions of the VS Code extension', async ({ page }) => {
    await type(page, PROGRAM);
    const actions = (name: string) =>
      component(page, name)
        .locator('.row')
        .first()
        .locator('.action')
        .evaluateAll((buttons) => buttons.map((button) => (button as HTMLElement).title));
    await expect(component(page, 'Top')).toBeVisible();
    expect(await actions('Top')).toEqual([
      'Check Properties',
      'Check Minimal Cut Set',
      'Check Realizability',
      'Simulate',
      'Raw Output',
    ]);
    expect(await actions('Bad')).toEqual(['Check Realizability', 'Simulate']);
    expect(await actions('Color')).toEqual(['Check Realizability']);
    expect(await actions('N')).toEqual(['Check Properties', 'Check Realizability']);
  });

  test('shows the trace of a falsified property, from the results and from the editor', async ({
    page,
  }) => {
    await type(page, FALSIFIABLE);
    await check(page);
    await tree(page)
      .getByRole('button', { name: /^Show trace/ })
      .click();
    await expect(page.getByRole('tab', { name: 'Simulation' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page.locator('app-simulation-panel .bar.trace')).toContainText('InvProp');
    await expect(page.locator('tr[data-class="input"]')).toContainText('false');

    // The trace can be simulated again with other inputs.
    await page.getByRole('button', { name: 'Edit inputs' }).click();
    await page.getByLabel('i at step 0').check();
    await page.getByRole('button', { name: 'Simulate', exact: true }).last().click();
    await expect(page.locator('tr[data-class="output"] .value').first()).toHaveText('true');

    // The icon next to the property opens the trace too.
    await page
      .locator('app-simulation-panel')
      .getByRole('button', { name: 'Simulate', exact: true })
      .waitFor();
    await page.locator('.kind-glyph-action').first().click();
    await expect(page.locator('app-simulation-panel .bar.trace')).toContainText('InvProp');
  });

  test('checks realizability and shows why a contract is unrealizable', async ({ page }) => {
    await type(page, PROGRAM);
    await tree(page).getByRole('button', { name: 'Check Realizability: Bad' }).click();
    await expect(component(page, 'Bad').locator('.analysis-label')).toHaveText([
      'contract: conflicting set',
      'inputs',
    ]);
    await expect(component(page, 'Bad').locator('.property .name')).toHaveText(['G1', 'G2']);
    await tree(page)
      .getByRole('button', { name: /^Show trace: contract/ })
      .click();
    await expect(page.locator('app-simulation-panel .bar.trace')).toContainText('Unrealizable');
  });

  test('finds minimal cut sets (blame assignment)', async ({ page }) => {
    await type(page, PROGRAM);
    // Kind 2 finds this cut set with Z3; with cvc5, it finds none.
    await page.getByRole('tab', { name: 'Settings' }).click();
    await page.getByLabel('Main SMT solver').selectOption('Z3');
    await page.getByRole('tab', { name: 'Properties' }).click();
    await tree(page).getByRole('button', { name: 'Check Minimal Cut Set: Top' }).click();
    await expect(component(page, 'Top')).toContainText('Blame Assignment');
    await expect(component(page, 'Top').locator('.set .name').first()).toContainText(
      'MCS 1: InvProp',
    );
    // The elements of the selected cut set are marked in the editor.
    await expect(page.locator('.kind-glyph-icon-arrow')).not.toHaveCount(0);
  });

  test('finds inductive validity cores (merit assignment) when the setting is on', async ({
    page,
  }) => {
    await type(page, PROGRAM);
    await page.getByRole('tab', { name: 'Settings' }).click();
    await page.getByLabel('Inductive Validity Core (IVC) Generation').check();
    await page.getByLabel('IVC Must Set').check();
    await page.getByRole('tab', { name: 'Properties' }).click();
    await tree(page).getByRole('button', { name: 'Check Properties: Top' }).click();
    await expect(component(page, 'Top')).toContainText('Merit Assignment');
    await expect(component(page, 'Top').locator('.set .name')).toContainText(['Must Set', 'IVC 1']);
  });

  test('shows the raw results of a component', async ({ page }) => {
    await type(page, VALID);
    await tree(page).getByRole('button', { name: 'Raw Output: True' }).click();
    await expect(page.locator('app-raw-dialog dialog')).toBeVisible();
    await expect(page.locator('app-raw-dialog pre')).toContainText('"answer"');
  });

  test('turns modular analysis on from the results', async ({ page }) => {
    await type(page, PROGRAM);
    await tree(page).getByRole('button', { name: 'Modular' }).click();
    await expect(tree(page).getByRole('button', { name: 'Modular' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.getByRole('tab', { name: 'Settings' }).click();
    await expect(page.getByLabel('Modular')).toBeChecked();
  });
});

test.describe('simulation', () => {
  test('simulates a specific node, and another one from the selector', async ({ page }) => {
    await type(page, PROGRAM);
    await tree(page).getByRole('button', { name: 'Simulate: Counter' }).click();
    await expect(page.locator('app-trace-table h3').first()).toContainText('Counter');
    await page.getByLabel('reset at step 3').check();
    await page.getByRole('button', { name: 'Simulate', exact: true }).last().click();
    const c = page.locator('tr[data-class="output"]').first().locator('.value');
    await expect(c.nth(2)).toHaveText('2');
    await expect(c.nth(3)).toHaveText('0');

    await page.getByLabel('Node to simulate').selectOption('Top');
    await expect(page.locator('app-trace-table h3').first()).toContainText('Top');
  });

  test('simulates the main node from the Simulate button, with enum and array inputs', async ({
    page,
  }) => {
    await type(page, PROGRAM);
    await expect(component(page, 'Top')).toBeVisible();
    await page.getByRole('button', { name: 'Simulate' }).first().click();
    await expect(page.getByLabel('Node to simulate')).toHaveValue('Top');

    await page.getByLabel('color at step 0').selectOption('Blue');
    await page.getByLabel('arr at step 0').click();
    await page.getByLabel('Element 1').fill('42');
    await page.locator('app-array-editor').getByRole('button', { name: 'Save' }).click();
    await page.getByLabel('Number of columns').fill('3');
    await page.getByLabel('Number of columns').blur();
    await page.getByRole('button', { name: 'Simulate', exact: true }).last().click();
    await expect(page.locator('tr[data-class="local"] .value')).toHaveText(['0', '1', '2']);

    // The array keeps what was typed.
    await page.getByLabel('arr at step 0').click();
    await expect(page.getByLabel('Element 1')).toHaveValue('42');
  });

  test('refuses to simulate a node that depends on a constant without a value', async ({
    page,
  }) => {
    await type(page, 'const K: int;\nnode Add(x: int) returns (y: int);\nlet y = x + K; tel\n');
    await tree(page).getByRole('button', { name: 'Simulate: Add' }).click();
    await expect(page.locator('app-simulation-panel')).toContainText(
      'Cannot simulate nondeterministic systems (Variables: K)',
    );
    await expect(
      page.locator('app-simulation-panel').getByRole('button', { name: 'Simulate', exact: true }),
    ).toBeDisabled();
  });
});

test.describe('editor', () => {
  test('reports errors while typing', async ({ page }) => {
    await type(page, 'node X(a: int) returns (b: bool);\nlet\nb = a + 1;\ntel\n');
    await expect(page.locator('.monaco-editor .squiggly-error')).not.toHaveCount(0);
    await page.getByRole('tab', { name: 'Log' }).click();
    await expect(page.locator('app-log-panel')).toContainText('Expected type bool');
    await page.getByRole('button', { name: /Line 3/ }).click();
    await expect(page.locator('.statusbar')).toContainText('Ln 3');
  });

  test('lists the declarations of the program in the outline', async ({ page, isMobile }) => {
    test.skip(isMobile, 'needs a keyboard');
    await type(page, PROGRAM);
    await expect(component(page, 'Top')).toBeVisible();
    await lines(page).click();
    await page.keyboard.press(`${await modifier(page)}+Shift+O`);
    await expect(page.locator('.quick-input-widget .monaco-list-row')).toContainText([
      'Color',
      'N',
      'Bad',
      'Counter',
      'Top',
    ]);
  });

  test('goes to the definition of a node', async ({ page, isMobile }) => {
    test.skip(isMobile, 'needs a keyboard');
    await type(
      page,
      'node B(x: int) returns (y: int);\nlet y = x; tel\nnode A(x: int) returns (y: int);\nlet y = B(x) + 1; tel\n',
    );
    await expect(component(page, 'A')).toBeVisible();
    await page
      .locator('.monaco-editor .view-line', { hasText: 'B(x) + 1' })
      .locator('span span', { hasText: /^B$/ })
      .click();
    await expect(page.locator('.statusbar')).toContainText('Ln 4');
    await page.keyboard.press('F12');
    await expect(page.locator('.statusbar')).toContainText('Ln 1,');
  });

  test('draws the right-click menu with a background, over the results', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'needs a mouse');
    await type(page, VALID);
    const editor = await page.locator('.editor-pane').boundingBox();
    // Near the right edge, so that the menu spreads over the results panel.
    await page.mouse.click(editor!.x + editor!.width - 40, editor!.y + 40, { button: 'right' });
    // Monaco draws the menu in a shadow root, where only its theme variables reach.
    const background = await page.waitForFunction(() => {
      const menu = document
        .querySelector('.shadow-root-host')
        ?.shadowRoot?.querySelector('.monaco-menu-container > .monaco-scrollable-element');
      return menu ? getComputedStyle(menu).backgroundColor : null;
    });
    expect(await background.jsonValue()).not.toBe('rgba(0, 0, 0, 0)');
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
});

test.describe('programs', () => {
  test('opens an example from the list', async ({ page, isMobile }) => {
    if (isMobile) {
      await page.getByRole('button', { name: 'Show the examples' }).click();
    }
    await page.getByLabel('Filter examples').fill('thermo');
    await page.getByRole('button', { name: 'Thermostat', exact: true }).click();
    await expect(lines(page)).toContainText('node');
    expect(page.url()).toContain('#examples/Thermostat');
    await expect(tree(page).locator('.component')).not.toHaveCount(0);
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
    await expect(component(page, 'True')).toBeVisible();
  });

  test('shares a link that reopens the program', async ({ page, isMobile }) => {
    await type(page, VALID);
    if (isMobile) {
      await page.getByRole('button', { name: 'More actions' }).click();
      await page.getByRole('menuitem', { name: 'Copy link' }).click();
    } else {
      await page.getByRole('button', { name: 'Copy a link to this program' }).click();
    }
    await expect(page).toHaveURL(/#program\//);
    const link = page.url();

    // Someone else opens the link: no draft in their browser.
    await page.evaluate(() => localStorage.clear());
    await page.goto('about:blank');
    await page.goto(link);
    await expect(lines(page)).toContainText('node True');
  });

  test('explains that a link of the previous client no longer works', async ({ page }) => {
    await page.goto('./#temp_1b2c3d');
    await expect(page.getByText('This link is from the previous web client')).toBeVisible();
  });

  test('keeps the program across a reload', async ({ page }) => {
    await type(page, VALID);
    await page.waitForTimeout(600);
    await page.reload();
    await expect(lines(page)).toContainText('node True');
  });

  test('fits the screen', async ({ page }) => {
    await type(page, PROGRAM);
    await check(page);
    const overflows = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflows).toBe(false);
  });
});

test.describe('licenses', () => {
  test('links to the licenses of everything the app ships', async ({ page, request, isMobile }) => {
    if (isMobile) {
      await page.getByRole('button', { name: 'More actions' }).click();
      await expect(page.getByRole('menuitem', { name: 'Licenses' })).toHaveAttribute(
        'href',
        'licenses.html',
      );
    } else {
      await expect(page.getByRole('link', { name: 'Licenses' })).toHaveAttribute(
        'href',
        'licenses.html',
      );
    }

    await page.goto('licenses.html');
    await expect(page.getByRole('heading', { name: 'Licenses' })).toBeVisible();
    const hrefs = await page
      .locator('table a')
      .evaluateAll((links) => links.map((a) => (a as HTMLAnchorElement).href));
    // The licenses of the WebAssembly files, made by scripts/build-kind2-wasm.sh.
    // 3rdpartylicenses.txt is made by `npm run build`, so only a deployed copy has it.
    const local = hrefs.filter(
      (href) =>
        href.startsWith(new URL('kind2/licenses/', page.url()).href) ||
        (process.env['BASE_URL'] !== undefined && href.endsWith('/3rdpartylicenses.txt')),
    );
    expect(local.length).toBeGreaterThan(20);
    for (const href of local) {
      expect((await request.get(href)).status(), href).toBe(200);
    }
  });
});
