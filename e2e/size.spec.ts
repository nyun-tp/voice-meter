// The temporary ?size trial: see src/trial/sizeNet.ts.
import { existsSync, readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import { button, meter, test, word } from './page';
import { PRESS_DEBOUNCE_MS } from '../src/config';

const WEIGHTS = '**/trial/resonance-p1-a.bin';
const REAL = 'public/trial/resonance-p1-a.bin';
const SENTENCES: string[] = JSON.parse(readFileSync('src/sentences.json', 'utf8'));
/** The five sentences of block `b`, of the 144. */
const five = (b: number) => SENTENCES.slice(5 * b, 5 * b + 5);
const LONGEST = Array.from({ length: 144 }, (_, b) => b).reduce((a, b) => (five(b).join('').length > five(a).join('').length ? b : a));
const NAME = 'Dark to bright';
const panel = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const ink = (page: Page, name: string) =>
  panel(page, name).locator('canvas').evaluate((c) => (c as HTMLCanvasElement).toDataURL());

async function start(page: Page): Promise<void> {
  await page.goto('./?size');
  await button(page, 'Start').click();
  await expect(word(page)).toHaveText('Feminine', { timeout: 5000 });
}

test('?size shows one panel, dark to bright, moving, beside the meter', async ({ page }) => {
  test.skip(!existsSync(REAL), `needs the network's weights at ${REAL}`);
  await start(page);
  await expect(page.getByRole('group', { name: 'View' })).toHaveCount(0);
  await expect(page.getByRole('main').getByRole('heading')).toHaveText([NAME]);
  const own = panel(page, NAME);
  await expect(own).toContainText(/(your normal|brighter than your normal|darker than your normal), \d+ of 100/, {
    timeout: 15_000,
  });
  await expect(own.getByRole('img')).toHaveAccessibleName(/^Dark to bright chart: .*your normal, \d+ of 100$/);
  const before = await ink(page, NAME);
  await expect.poll(() => ink(page, NAME)).not.toBe(before);
  await expect(own).not.toContainText('Hz');
  await expect(page.getByRole('main')).toContainText(
    'The middle is your normal voice. Say the same sentences each time: other words, or a held vowel, can move the line on their own.',
  );
  await expect(meter(page)).toBeVisible();
});

const SAY = 'Say these in your normal voice to better calibrate dark and bright';
const COMPARE = 'Now say the same five darker or brighter:';
const HINT = "The chart appears once it has heard enough. If it hasn't by the end, start again from 1.";

/** What the panel asks for, and whether it is still waiting to learn. */
async function asks(page: Page, block: number, lead = SAY): Promise<void> {
  const own = panel(page, NAME);
  await expect(own.locator('.lead p:not(.off)')).toHaveText(lead);
  await expect(own.locator('ol li')).toHaveText(five(block));
  await expect(own.getByText(HINT)).toBeVisible({ visible: lead === SAY });
}

/** Makes the page's next random pick be block `b`; call before loading, or again on the page. */
const pickAt = (b: number) => `Math.random = () => ${(b + 0.5) / 144}`;

test('five sentences stay through learning and comparing, and new ones come at a Stop or when asked', async ({ page }) => {
  test.skip(!existsSync(REAL), `needs the network's weights at ${REAL}`);
  const own = panel(page, NAME);
  const again = button(own, 'Set normal again');
  const press = async (name: 'Start' | 'Stop') => {
    await page.waitForTimeout(PRESS_DEBOUNCE_MS + 50); // or it counts as part of the press before
    await button(page, name).click();
  };
  const learned = () => expect(own).toContainText(/(your normal|than your normal), \d+ of 100/, { timeout: 15_000 });
  await page.addInitScript(pickAt(0));
  await page.goto('./?size');
  await asks(page, 0);
  await expect(again).toBeDisabled();
  await page.evaluate(pickAt(1));
  await press('Start');
  await expect(word(page)).toHaveText('Feminine', { timeout: 5000 });
  await asks(page, 0);
  await expect(own.locator('canvas')).toHaveCount(0);
  await learned();
  await expect(own.locator('canvas')).toBeVisible();
  await asks(page, 0, COMPARE);
  await again.focus();
  await page.keyboard.press('Enter');
  await asks(page, 1);
  await learned();
  await asks(page, 1, COMPARE);
  await page.evaluate(pickAt(2));
  await press('Stop');
  await expect(again).toBeDisabled();
  await asks(page, 2); // ready for the next Start, beside the last chart
  await expect(own.locator('canvas')).toBeVisible();
  await page.evaluate(pickAt(3));
  await press('Start');
  await expect(button(page, 'Stop')).toBeVisible();
  await asks(page, 2);
  await press('Stop'); // before anything was learned
  await asks(page, 3);
});

for (const [width, height] of [[320, 568], [1280, 800]]) {
test(`the one panel fits and takes the full width at ${width} wide`, async ({ page }) => {
  await page.setViewportSize({ width, height });
  await page.addInitScript(pickAt(LONGEST));
  await start(page);
  const own = panel(page, NAME);
  /** The card takes the full width and nothing scrolls sideways; on a desktop window nothing needs a scroll. */
  const fits = async () => {
    const card = (await own.boundingBox())!;
    expect(card.width).toBeGreaterThanOrEqual((await page.getByRole('main').boundingBox())!.width - 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    expect(await own.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    if (width === 1280) {
      expect(await page.getByRole('main').evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
    }
    return card;
  };
  if (!existsSync(REAL)) {
    // No sentences, chart or button without the model: only the panel itself is left to fit.
    await expect(own).toContainText("The trial's model file is missing");
    await fits();
    return;
  }
  await asks(page, LONGEST);
  await expect(own.locator('.lead em:visible')).toHaveText('normal');
  const size = await own.locator('ol li').first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(size).toBeGreaterThanOrEqual(15);
  // The sentences come before the chart.
  const list = (await own.locator('.say').boundingBox())!;
  expect(list.y + list.height).toBeLessThanOrEqual((await own.locator('.plot').boundingBox())!.y);
  const check = async (): Promise<number> => {
    const card = await fits();
    const box = (await button(own, 'Set normal again').boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(card.x);
    expect(box.x + box.width).toBeLessThanOrEqual(card.x + card.width);
    return card.height;
  };
  const learning = await check();
  const words = await own.locator('.say').boundingBox();
  const under = await button(own, 'Set normal again').boundingBox();
  await expect(own).toContainText(/\d+ of 100/, { timeout: 15_000 });
  expect(await check()).toBe(learning); // nothing moves when the chart arrives
  expect(await own.locator('.say').boundingBox()).toEqual(words);
  expect(await button(own, 'Set normal again').boundingBox()).toEqual(under);
  expect((await own.locator('canvas').boundingBox())!.height).toBeGreaterThanOrEqual(140);
});
}

test('without the model file the new panel says so and the rest works', async ({ page }) => {
  await page.context().route(WEIGHTS, (route) => route.fulfill({ status: 404, body: '' }));
  await start(page);
  await expect(panel(page, NAME)).toContainText("The trial's model file is missing");
  await expect(panel(page, NAME).locator('ol')).toHaveCount(0);
  await expect(page.getByRole('main').getByRole('heading')).toHaveText([NAME]);
  await button(page, 'Record').click();
  await page.waitForTimeout(1500);
  await button(page, 'Stop').click();
  await button(page, 'Clips (1)').click();
  await button(page, 'Play').click();
  await expect(panel(page, NAME)).toContainText('Live only');
  await expect(panel(page, NAME).locator('ol')).toHaveCount(0);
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
