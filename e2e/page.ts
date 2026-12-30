import { expect, test as base, type Locator, type Page } from '@playwright/test';

// Any console error or CSP violation fails the test.
export function watch(page: Page, errors: string[]): void {
  page.on('console', (message) => {
    if (message.type() === 'error' || /content security policy/i.test(message.text())) errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(String(error)));
}

export const test = base.extend<{ errors: string[] }>({
  errors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      watch(page, errors);
      await use(errors);
      expect(errors).toEqual([]);
    },
    { auto: true },
  ],
});

export const button = (within: Page | Locator, name: string) => within.getByRole('button', { name, exact: true });
export const meter = (page: Page) => page.getByRole('region', { name: 'Your voice right now' });
export const word = (page: Page) => meter(page).locator('[aria-live]');
export const PHONE = { width: 390, height: 664 };
export const LANDSCAPE = { width: 844, height: 390 };

/** Removes the one console message a test causes on purpose; anything else still fails it. */
export function expected(errors: string[], message: RegExp): void {
  const others = errors.filter((e) => !message.test(e));
  expect(errors.length).toBeGreaterThan(others.length);
  errors.splice(0, errors.length, ...others);
}

/** Starts from a saved choice of the Even view, which has all four charts. A later choice is kept. */
export const evenSaved = (page: Page) =>
  page.addInitScript(() => {
    if (!localStorage.getItem('voice-meter:view')) localStorage.setItem('voice-meter:view', 'even');
  });

export async function listen(page: Page): Promise<void> {
  await page.goto('./');
  await button(page, 'Start').click();
  await expect(button(page, 'Stop')).toBeVisible();
}

export async function read(page: Page): Promise<void> {
  await listen(page);
  await expect(word(page)).toHaveText('Feminine', { timeout: 5000 });
}

export const hide = (page: Page) =>
  page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });

/** Where a map's heart is, each way from 0 (left, top) to 1: the middle of the pixels in the voice's own colour. */
export const heartAt = (page: Page, name: RegExp) =>
  page.getByRole('img', { name }).evaluate((canvas: HTMLCanvasElement) => {
    const { width, height } = canvas;
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, width, height);
    let n = 0;
    let across = 0;
    let down = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (Math.abs(data[i] - 0xa8) + Math.abs(data[i + 1] - 0x1a) + Math.abs(data[i + 2] - 0x9a) > 12) continue;
      n++;
      across += (i / 4) % width;
      down += Math.floor(i / 4 / width);
    }
    return { across: across / n / width, down: down / n / height };
  });
