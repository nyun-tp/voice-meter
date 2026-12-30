// The temporary ?size trial: see src/trial/sizeNet.ts.
import { existsSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import { button, meter, test, word } from './page';

const WEIGHTS = '**/trial/resonance-p1-a.bin';
const REAL = 'public/trial/resonance-p1-a.bin';
const panel = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const ink = (page: Page, name: string) =>
  panel(page, name).locator('canvas').evaluate((c) => (c as HTMLCanvasElement).toDataURL());

async function start(page: Page): Promise<void> {
  await page.goto('./?size');
  await button(page, 'Start').click();
  await expect(word(page)).toHaveText('Feminine', { timeout: 5000 });
}

test('?size shows both readings of size, moving, beside the meter', async ({ page }) => {
  test.skip(!existsSync(REAL), `needs the network's weights at ${REAL}`);
  await start(page);
  await expect(page.getByRole('group', { name: 'View' })).toHaveCount(0);
  await expect(page.getByRole('main').getByRole('heading')).toHaveText(['Size now', 'New size (trial)']);
  for (const name of ['Size now', 'New size (trial)']) {
    await expect(panel(page, name)).toContainText(/\d+ of 100/, { timeout: 8000 });
    const before = await ink(page, name);
    await expect.poll(() => ink(page, name)).not.toBe(before);
    await expect(panel(page, name)).not.toContainText('Hz');
  }
  await expect(page.getByRole('main')).toContainText('The right chart is scaled to you');
  await expect(meter(page)).toBeVisible();
});

const HINT = 'Talk in your normal voice for a few seconds';

test('the new panel asks for your normal voice, then draws, and again on request', async ({ page }) => {
  test.skip(!existsSync(REAL), `needs the network's weights at ${REAL}`);
  const own = panel(page, 'New size (trial)');
  const again = button(own, 'Set normal again');
  await page.goto('./?size');
  await expect(own).toContainText(HINT);
  await expect(again).toBeDisabled();
  await button(page, 'Start').click();
  await expect(own.locator('canvas')).toHaveCount(0);
  await expect(own).toContainText(/(your normal|than your normal), \d+ of 100/, { timeout: 8000 });
  await expect(own.locator('canvas')).toBeVisible();
  await expect(own).not.toContainText(HINT);
  await again.focus();
  await page.keyboard.press('Enter');
  await expect(own).toContainText(HINT);
  await expect(own).toContainText('no reading');
  await expect(own).toContainText(/\d+ of 100/, { timeout: 8000 });
  await button(page, 'Stop').click();
  await expect(again).toBeDisabled();
});

test('the new panel fits at 320 wide', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await start(page);
  const own = panel(page, 'New size (trial)');
  const check = async (): Promise<number> => {
    const card = (await own.boundingBox())!;
    const box = (await button(own, 'Set normal again').boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(card.x);
    expect(box.x + box.width).toBeLessThanOrEqual(card.x + card.width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    expect(await own.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    return card.height;
  };
  const learning = await check();
  if (!existsSync(REAL)) return;
  await expect(own).toContainText(/\d+ of 100/, { timeout: 8000 });
  expect(await check()).toBe(learning); // nothing moves when the chart arrives
});

test('without the model file the new panel says so and the rest works', async ({ page }) => {
  await page.context().route(WEIGHTS, (route) => route.fulfill({ status: 404, body: '' }));
  await start(page);
  await expect(panel(page, 'New size (trial)')).toContainText("The trial's model file is missing");
  await expect(panel(page, 'Size now')).toContainText(/\d+ of 100/);
  await button(page, 'Record').click();
  await page.waitForTimeout(1500);
  await button(page, 'Stop').click();
  await button(page, 'Clips (1)').click();
  await button(page, 'Play').click();
  await expect(panel(page, 'New size (trial)')).toContainText('Live only');
});

test('without ?size nothing of the trial is fetched', async ({ page }) => {
  const asked: string[] = [];
  page.context().on('request', (request) => asked.push(request.url()));
  await page.goto('./');
  await button(page, 'Start').click();
  await expect(word(page)).toHaveText('Feminine', { timeout: 5000 });
  await page.waitForTimeout(500);
  const trial = () => asked.filter((url) => /trial|sizeWorker|\.bin/i.test(url));
  expect(trial()).toEqual([]);
  // The listener does see a worker's fetch: with ?size there is one.
  await start(page);
  await expect.poll(() => trial().some((url) => url.endsWith('.bin'))).toBe(true);
});
