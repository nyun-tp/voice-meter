// The temporary ?size trial: see src/trial/sizeNet.ts.
import { existsSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import { button, meter, test, word } from './page';

const WEIGHTS = '**/trial/resonance-p1-a.bin';
const panel = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const ink = (page: Page, name: string) =>
  panel(page, name).locator('canvas').evaluate((c) => (c as HTMLCanvasElement).toDataURL());

async function start(page: Page): Promise<void> {
  await page.goto('./?size');
  await button(page, 'Start').click();
  await expect(word(page)).toHaveText('Feminine', { timeout: 5000 });
}

test('?size shows both readings of size, moving, beside the meter', async ({ page }) => {
  const real = 'public/trial/resonance-p1-a.bin';
  test.skip(!existsSync(real), `needs the network's weights at ${real}`);
  await start(page);
  await expect(page.getByRole('group', { name: 'View' })).toHaveCount(0);
  await expect(page.getByRole('main').getByRole('heading')).toHaveText(['Size now', 'New size (trial)']);
  for (const name of ['Size now', 'New size (trial)']) {
    await expect(panel(page, name)).toContainText(/\d+ of 100/, { timeout: 8000 });
    const before = await ink(page, name);
    await expect.poll(() => ink(page, name)).not.toBe(before);
    await expect(panel(page, name)).not.toContainText('Hz');
  }
  await expect(page.getByRole('main')).toContainText('0 is small, 100 is large.');
  await expect(meter(page)).toBeVisible();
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
