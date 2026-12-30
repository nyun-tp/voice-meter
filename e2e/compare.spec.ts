// The ?compare trial's two maps; goes when the trial does.
import { chromium, expect, type Page } from '@playwright/test';
import { button, heartAt, test, watch, word } from './page';
import { fakeMic } from './voices';

const panel = (page: Page, name: string) => page.getByRole('region', { name: `${name} estimate`, exact: true });
const grid = (page: Page) => panel(page, 'A: grid with pitch');
const colored = (page: Page) => panel(page, 'B: map, heart colored by pitch');
const said = (page: Page) => grid(page).locator('.title p');

test('without ?compare there is one map', async ({ page }) => {
  await page.goto('./');
  await expect(panel(page, 'Fullness')).toBeVisible();
  await expect(page.getByRole('main').getByRole('heading')).toHaveText(['Fullness estimate', 'Pitch', 'Intonation']);
});

test('with ?compare two maps say the same word, and a low voice is in the masculine column', async ({ baseURL, errors }) => {
  const browser = await chromium.launch({ args: fakeMic('low') });
  try {
    const page = await browser.newPage({ baseURL });
    watch(page, errors);
    await page.goto('./?compare');
    await expect(page.getByRole('main').getByRole('heading')).toHaveText([
      'A: grid with pitch estimate',
      'B: map, heart colored by pitch estimate',
      'Pitch',
      'Intonation',
    ]);
    await expect(said(page)).toHaveText('no reading');
    await button(page, 'Start').click();
    await expect(word(page)).toHaveText('Masculine', { timeout: 5000 });
    await expect(said(page)).toHaveText(/-masc$/, { timeout: 8000 });
    await expect(grid(page)).toContainText(/Size \d+ Hz spacing, \w+ · Weight -?\d+ dB, \w+/);
    await button(page, 'Stop').click();
    await expect(colored(page).locator('.title p')).toHaveText(await said(page).innerText());
    expect((await heartAt(page, /^Grid with pitch:/)).across).toBeLessThan(0.4);
  } finally {
    await browser.close();
  }
});

test('with ?compare a replayed clip shows on both maps', async ({ page }) => {
  await page.goto('./?compare');
  await button(page, 'Start').click();
  await expect(word(page)).toHaveText('Feminine', { timeout: 5000 });
  await button(page, 'Record').click();
  await page.waitForTimeout(1600);
  await page.getByRole('button', { name: /^Finish/ }).click();
  await button(page, 'Stop').click();
  await page.getByRole('button', { name: /^Clips/ }).click();
  await button(page.getByRole('dialog'), 'Play').click();
  await expect(button(page, 'Play')).toBeVisible({ timeout: 8000 });
  await expect(said(page)).toHaveText(/-fem$/);
  await expect(colored(page).locator('.title p')).toHaveText(await said(page).innerText());
});

for (const [width, height] of [[320, 664], [1280, 800]]) {
  test(`the two maps fit across at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('./?compare');
    // The stand-in font is wider, by a pixel too many for the narrowest screen.
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const a = (await grid(page).boundingBox())!;
    const b = (await colored(page).boundingBox())!;
    if (width < 600) return expect(b.y).toBeGreaterThan(a.y + a.height);
    expect(b.y).toBe(a.y);
    expect(b.y + b.height).toBeLessThanOrEqual(height);
  });
}
