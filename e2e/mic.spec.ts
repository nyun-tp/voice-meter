import { existsSync } from 'node:fs';
import { chromium, expect, type Page } from '@playwright/test';
import { button, evenSaved, listen, meter, PHONE, read, test, watch, word } from './page';
import { fakeMic } from './voices';

const line = (page: Page) => meter(page).getByRole('slider', { name: 'Mic level threshold' });
const automatic = (page: Page) => meter(page).getByRole('checkbox', { name: 'Automatic' });
const pitch = (page: Page) => page.getByRole('region', { name: 'Pitch', exact: true });
const HINT = 'Sound quieter than the line is ignored.';
const UNHEARD = 'Nothing is louder than the line. Lower it to be heard.';
const REAL = 'public/trial/resonance-p1-a.bin';

/** Drags the thumb to `share` of the way along the slider. */
async function drag(page: Page, share: number): Promise<void> {
  const box = (await line(page).boundingBox())!;
  const value = Number(await line(page).inputValue());
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + 12 + ((value + 80) / 80) * (box.width - 24), y);
  await page.mouse.down();
  await page.mouse.move(box.x + share * box.width, y, { steps: 5 });
  await page.mouse.up();
}

/** How far the level bar's fill reaches, in canvas pixels. */
const reach = (page: Page) =>
  meter(page)
    .getByRole('img', { name: 'Mic level' })
    .evaluate((c: HTMLCanvasElement) => {
      const { data } = c.getContext('2d')!.getImageData(0, c.height >> 1, c.width, 1);
      let last = 0;
      // The fill's two colors: under the line and over it.
      for (let i = 0; i < data.length; i += 4) {
        const is = (r: number, g: number, b: number) => Math.abs(data[i] - r) + Math.abs(data[i + 1] - g) + Math.abs(data[i + 2] - b) < 12;
        if (is(0xd8, 0xcc, 0xe0) || is(0xf3, 0xa7, 0xf6)) last = i / 4;
      }
      return last;
    });

test('the mic level shows only while listening, on Automatic', async ({ page }) => {
  await page.goto('./');
  await expect(line(page)).toHaveCount(0);
  await expect(meter(page).getByText(HINT)).toBeHidden();
  const height = (await meter(page).boundingBox())!.height;
  await read(page);
  expect((await meter(page).boundingBox())!.height).toBe(height);
  await expect(automatic(page)).toBeChecked();
  await expect(meter(page)).toContainText(HINT);
  // The thumb sits at the automatic line, which is never outside these.
  await expect.poll(async () => Number(await line(page).inputValue())).toBeGreaterThanOrEqual(-70);
  expect(Number(await line(page).inputValue())).toBeLessThanOrEqual(-40);
  await expect(line(page)).toHaveAttribute('aria-valuetext', /^-\d+ dB, automatic$/);
  await button(page, 'Stop').click();
  await expect(line(page)).toHaveCount(0);
  await expect(meter(page).getByText(HINT)).toBeHidden();
  await expect(meter(page).getByText(UNHEARD)).toBeHidden();
});

test('the bar moves with the sound', async ({ baseURL, errors }) => {
  const browser = await chromium.launch({ args: fakeMic('fading') });
  try {
    const page = await browser.newPage({ baseURL });
    watch(page, errors);
    await listen(page);
    const seen: number[] = [];
    await expect
      .poll(async () => {
        const at = await reach(page);
        if (at) seen.push(at); // not the empty bar before the first level
        return seen.length ? Math.max(...seen) - Math.min(...seen) : 0;
      }, { timeout: 12_000, intervals: [200] })
      .toBeGreaterThan(20);
  } finally {
    await browser.close();
  }
});

test('a line above the voice stops the readings, says so, and a lower one brings them back', async ({ page }) => {
  await evenSaved(page);
  await read(page);
  await drag(page, 1);
  await expect(automatic(page)).not.toBeChecked();
  await expect(line(page)).toHaveValue('0');
  await expect(pitch(page)).toContainText('no reading');
  const height = (await meter(page).boundingBox())!.height;
  await expect(meter(page).getByText(UNHEARD)).toBeHidden();
  await expect(meter(page).getByText(UNHEARD)).toBeVisible({ timeout: 8000 });
  await expect(meter(page).getByText(HINT)).toBeHidden();
  expect((await meter(page).boundingBox())!.height).toBe(height);
  await drag(page, 0);
  await expect(line(page)).toHaveValue('-80');
  await expect(pitch(page)).toContainText('Hz');
  await expect(meter(page).getByText(UNHEARD)).toBeHidden();
  await drag(page, 1);
  await expect(pitch(page)).toContainText('no reading');
  await automatic(page).check();
  await expect(pitch(page)).toContainText('Hz');
});

test('the keyboard moves the line, and it is kept', async ({ page }) => {
  await listen(page);
  await line(page).focus();
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowLeft');
  await expect(line(page)).toHaveValue('-1');
  await expect(automatic(page)).not.toBeChecked();
  await expect(line(page)).toHaveAttribute('aria-valuetext', '-1 dB');
  await page.reload();
  await listen(page);
  await expect(automatic(page)).not.toBeChecked();
  await expect(line(page)).toHaveValue('-1');
  // In force from Start, not only after a move.
  await expect(meter(page).getByText(UNHEARD)).toBeVisible({ timeout: 8000 });
});

test('a bad stored line is automatic', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('voice-meter:mic-gate', 'loud'));
  await read(page);
  await expect(automatic(page)).toBeChecked();
});

test('at 320 px the line is easy to touch and nothing overflows', async ({ page }) => {
  for (const size of [{ width: 320, height: 568 }, PHONE]) {
    await page.setViewportSize(size);
    await listen(page);
    const box = (await line(page).boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.width).toBeGreaterThanOrEqual(90);
    const card = (await meter(page).boundingBox())!;
    const check = (await automatic(page).boundingBox())!;
    expect(check.x + check.width).toBeLessThanOrEqual(card.x + card.width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  }
});

test('?size has the mic level too, and its line holds there', async ({ page }) => {
  await page.goto('./?size');
  await button(page, 'Start').click();
  const own = page.getByRole('region', { name: 'Dark to bright', exact: true });
  await expect(word(page)).toHaveText('Feminine', { timeout: 5000 });
  await drag(page, 1);
  await expect(own).toContainText('no reading');
  await expect(meter(page).getByText(UNHEARD)).toBeVisible({ timeout: 8000 });
  // Without the model the panel has nothing to learn, so it has no button to press.
  if (!existsSync(REAL)) return;
  await button(own, 'Set normal again').click();
  await page.waitForTimeout(3000); // over the line nothing is voice, so there is nothing to learn from
  await expect(own.locator('.say .hint:not(.off)')).toContainText('The chart appears once it has heard enough.');
});
