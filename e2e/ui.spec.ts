import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const harnessUrl = pathToFileURL(resolve(process.cwd(), 'e2e/harness.html')).href;
const axeTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

const viewports = [
  { name: 'desktop-1440', width: 1440, height: 900 },
  { name: 'laptop-1024', width: 1024, height: 768 },
  { name: 'tablet-768', width: 768, height: 1024 },
  { name: 'mobile-390', width: 390, height: 844 },
];

async function openApp(page: Page, viewport = viewports[0]) {
  page.on('pageerror', (error) => console.error(`PAGE ERROR: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') console.error(`CONSOLE ERROR: ${message.text()}`);
  });
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await page.goto(harnessUrl);
  await expect(page.getByRole('heading', { name: 'Transcriptor', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: '1. Source media' })).toBeVisible();
}

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(axeTags).analyze();
  const summary = results.violations.map((violation) => ({
    id: violation.id,
    impact: violation.impact,
    nodes: violation.nodes.map((node) => node.target),
  }));
  expect(summary, JSON.stringify(summary, null, 2)).toEqual([]);
}

for (const viewport of viewports) {
  test(`axe and responsive layout at ${viewport.name}`, async ({ page }) => {
    await openApp(page, viewport);
    await expectNoAxeViolations(page);

    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(
      overflow.scrollWidth,
      `horizontal overflow at ${viewport.name}: ${overflow.scrollWidth}px content in ${overflow.clientWidth}px viewport`,
    ).toBeLessThanOrEqual(overflow.clientWidth + 1);
  });
}

test('axe passes in dark theme', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await openApp(page);
  await expectNoAxeViolations(page);
});

test('keyboard focus is visible on the first tab stop', async ({ page }) => {
  await openApp(page);
  await page.keyboard.press('Tab');

  const focus = await page.evaluate(() => {
    const element = document.activeElement as HTMLElement | null;
    const style = element ? getComputedStyle(element) : null;
    return {
      id: element?.id ?? '',
      outlineStyle: style?.outlineStyle ?? '',
      outlineWidth: style?.outlineWidth ?? '',
    };
  });

  expect(focus.id).not.toBe('');
  expect(focus.outlineStyle).not.toBe('none');
  expect(focus.outlineWidth).not.toBe('0px');
});

test('language listbox supports arrows, typeahead, Enter and Escape', async ({ page }) => {
  await openApp(page);
  const trigger = page.locator('#ts-language-trigger');
  await trigger.focus();

  await page.keyboard.press('ArrowDown');
  const listbox = page.getByRole('listbox', { name: 'Language' });
  await expect(listbox).toBeVisible();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');

  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(trigger).toContainText('Spanish');

  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('f');
  await page.keyboard.press('Enter');
  await expect(trigger).toContainText('French');

  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  await expect(listbox).toBeHidden();
  await expect(trigger).toBeFocused();
});

test('model manager traps focus, passes axe and restores focus', async ({ page }) => {
  await openApp(page);
  const trigger = page.locator('#ts-model-manager-button');
  await trigger.click();

  const dialog = page.getByRole('dialog', { name: 'Model manager' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Close model manager' })).toBeFocused();
  await expectNoAxeViolations(page);

  await page.keyboard.press('Tab');
  const stillInside = await dialog.evaluate((node) => node.contains(document.activeElement));
  expect(stillInside).toBe(true);

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});

test('keyboard-only mock job starts, shows progress and cancels with Escape', async ({ page }) => {
  await openApp(page);
  await page.locator('input[type="file"]').setInputFiles({
    name: 'sample.wav',
    mimeType: 'audio/wav',
    buffer: Buffer.from([82, 73, 70, 70]),
  });
  await expect(page.getByText('sample.wav', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Transcribe' }).focus();
  await page.keyboard.press('Control+Enter');

  await expect(page.getByRole('progressbar', { name: 'Transcription progress' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Live transcript' })).toBeVisible({ timeout: 5000 });

  await page.keyboard.press('Escape');
  await expect(page.getByText('Cancelled. Temporary files were cleaned up.')).toBeVisible({
    timeout: 5000,
  });
});

test('reduced motion removes transitions', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openApp(page);

  const duration = await page
    .locator('.ts-button')
    .first()
    .evaluate((element) => getComputedStyle(element).transitionDuration);
  expect(duration).toBe('0s');
});
