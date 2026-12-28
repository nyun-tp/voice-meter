import { chromium, expect, test as base, type Page } from '@playwright/test';
import { fakeMic } from './voices';

// Any console error or CSP violation fails the test.
function watch(page: Page, errors: string[]): void {
  page.on('console', (message) => {
    if (message.type() === 'error' || /content security policy/i.test(message.text())) errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(String(error)));
}

const test = base.extend<{ errors: string[] }>({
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

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const meter = (page: Page) => page.getByRole('region', { name: 'Your voice right now' });
const word = (page: Page) => meter(page).locator('[aria-live]');
const pitchCard = (page: Page) => page.getByRole('region', { name: 'Pitch', exact: true });
const PHONE = { width: 390, height: 664 };

async function listen(page: Page): Promise<void> {
  await page.goto('./');
  await button(page, 'Start').click();
  await expect(button(page, 'Stop')).toBeVisible();
}

async function read(page: Page): Promise<void> {
  await listen(page);
  await expect(word(page)).toHaveText('Feminine', { timeout: 5000 });
}

/** Counts workers and mic tracks that are still running. */
async function spy(page: Page): Promise<() => Promise<{ opened: number; live: number; workers: number; made: number }>> {
  await page.addInitScript(() => {
    const seen = { tracks: [] as MediaStreamTrack[], workers: 0, made: 0 };
    Object.assign(window, { seen });
    const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const stream = await open(constraints);
      seen.tracks.push(...stream.getTracks());
      return stream;
    };
    window.Worker = class extends Worker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        seen.workers++;
        seen.made++;
      }
      terminate(): void {
        seen.workers--;
        super.terminate();
      }
    };
  });
  return () =>
    page.evaluate(() => {
      const { tracks, workers, made } = (window as any).seen;
      return { opened: tracks.length, live: tracks.filter((t: MediaStreamTrack) => t.readyState === 'live').length, workers, made };
    });
}

/** Lets the page draw `count` frames. */
const frames = (page: Page, count: number) =>
  page.evaluate(
    (n) =>
      new Promise<void>((done) => {
        const step = () => (n-- > 0 ? requestAnimationFrame(step) : done());
        step();
      }),
    count,
  );

const pictures = (page: Page) =>
  page.locator('canvas').evaluateAll((all) => all.map((c) => (c as HTMLCanvasElement).toDataURL()));

test('high voice reads Feminine, low voice reads Masculine', async ({ page, baseURL, errors }) => {
  await read(page);
  const browser = await chromium.launch({ args: fakeMic('low') });
  try {
    const low = await browser.newPage({ baseURL });
    watch(low, errors);
    await listen(low);
    await expect(word(low)).toHaveText('Masculine', { timeout: 5000 });
  } finally {
    await browser.close();
  }
});

test('shows Hz and sub-range as text', async ({ page }) => {
  await read(page);
  await expect(pitchCard(page)).toContainText(/\d+ Hz, soprano range/);
  await expect(page.getByRole('img', { name: /Pitch chart: \d+ Hz, soprano range/ })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Resonance' })).toContainText(/\d+ Hz spacing, bright/);
  await expect(page.getByRole('region', { name: 'Intonation' })).toContainText(/\d+ semitones?, (flat|medium|melodic)/);
  await expect(page.getByRole('region', { name: /Vocal weight/ })).toContainText(/-?\d+ dB, (light|medium|heavy)/);
});

test('no numeric meter score in the meter text or its accessible name', async ({ page }) => {
  await read(page);
  const everything = await meter(page).evaluate((section) =>
    [section, ...section.querySelectorAll('*')]
      .flatMap((el) => [...el.attributes].filter((a) => /^(aria-label|title|data-)/.test(a.name)).map((a) => a.value))
      .concat(section.textContent ?? ''),
  );
  expect(everything.join(' ')).toContain('Feminine');
  expect(everything.join(' ')).not.toMatch(/\d/);
});

test('switching view keeps listening and is remembered after reload', async ({ page }) => {
  const count = await spy(page);
  await read(page);
  await expect(button(page, 'Even')).toHaveAttribute('aria-pressed', 'true');
  await button(page, 'Pitch focus').click();
  await expect(button(page, 'Pitch focus')).toHaveAttribute('aria-pressed', 'true');
  await expect(word(page)).toHaveText('Feminine');
  expect(await count()).toEqual({ opened: 1, live: 1, workers: 1, made: 1 });
  await page.reload();
  await expect(button(page, 'Pitch focus')).toHaveAttribute('aria-pressed', 'true');
});

test('stop freezes the reading; start clears it first', async ({ page }) => {
  const count = await spy(page);
  await read(page);
  await button(page, 'Stop').click();
  expect(await count()).toMatchObject({ live: 0, workers: 0 });
  await frames(page, 2);
  const before = { pictures: await pictures(page), text: await page.locator('body').innerText() };
  await frames(page, 40);
  expect({ pictures: await pictures(page), text: await page.locator('body').innerText() }).toEqual(before);
  await expect(word(page)).toHaveText('Feminine');
  await expect(pitchCard(page)).toContainText('Hz');

  await button(page, 'Start').click();
  await expect(word(page)).toHaveText('Keep talking');
  await expect(word(page)).toHaveText('Feminine', { timeout: 5000 });
  expect(await count()).toEqual({ opened: 2, live: 1, workers: 1, made: 2 });
});

test('a double tap opens one mic and one worker', async ({ page }) => {
  const count = await spy(page);
  await page.goto('./');
  await button(page, 'Start').evaluate((b: HTMLButtonElement) => {
    b.click();
    b.click();
  });
  await expect(word(page)).toHaveText('Feminine', { timeout: 5000 });
  expect(await count()).toEqual({ opened: 1, live: 1, workers: 1, made: 1 });
});

const UNSUPPORTED = "This browser can't analyze audio. Try the latest Safari or Chrome.";

for (const [how, reply] of [
  ['fails to load', { status: 404, body: '' }],
  ['throws', { contentType: 'text/javascript', body: 'onmessage = () => { throw new Error("boom"); };' }],
] as const) {
  test(`a worker that ${how} stops the mic`, async ({ page, errors }) => {
    await page.context().route(/\/assets\/worker-.*\.js$/, (route) => route.fulfill(reply));
    const count = await spy(page);
    await page.goto('./');
    await button(page, 'Start').click();
    await expect(word(page)).toHaveText(UNSUPPORTED);
    await expect(button(page, 'Start')).toBeVisible();
    await expect.poll(count).toMatchObject({ live: 0, workers: 0 });
    errors.length = 0; // the failure itself is logged
  });
}

test('a microphone too slow for resonance says so, and pitch still works', async ({ page }) => {
  await page.addInitScript(() => {
    window.AudioContext = class extends AudioContext {
      constructor() {
        super({ sampleRate: 8000 });
      }
    };
  });
  await listen(page);
  await expect(word(page)).toHaveText(
    "This microphone's sound quality is too low to read resonance. Try another one.",
  );
  await expect(pitchCard(page)).toContainText(/\d+ Hz, soprano range/);
});

test('a font that fails to load does not block Start', async ({ page, errors }) => {
  await page.route(/\.woff2$/, (route) => route.abort());
  await read(page);
  errors.length = 0;
});

test('hiding the page stops the mic and offers Start', async ({ page }) => {
  const count = await spy(page);
  await read(page);
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(meter(page)).toContainText('Stopped because you left the page.');
  await expect(button(page, 'Start')).toBeVisible();
  expect(await count()).toMatchObject({ live: 0, workers: 0 });
});

test('blocked mic shows the blocked message', async ({ baseURL, errors }) => {
  // The default headless shell reports a refused mic as unsupported; full Chromium refuses it as browsers do.
  const browser = await chromium.launch({ channel: 'chromium', args: fakeMic('high', false) });
  try {
    const page = await browser.newPage({ baseURL });
    watch(page, errors);
    await page.goto('./');
    await button(page, 'Start').click();
    await expect(word(page)).toHaveText(
      'Microphone is blocked. Allow it for this page in your browser settings, then tap Start.',
    );
    await expect(button(page, 'Start')).toBeVisible();
  } finally {
    await browser.close();
  }
});

test('nothing is sent after Start', async ({ page }) => {
  await page.goto('./');
  await expect(page.getByText('Your voice stays on this device')).toBeVisible();
  const sent: string[] = [];
  page.context().on('request', (r) => {
    sent.push(`${r.method()} ${new URL(r.url()).origin} ${r.postData() ?? ''}`);
  });
  page.on('websocket', (socket) => sent.push(`websocket ${socket.url()}`));
  await button(page, 'Start').click();
  await expect(word(page)).toHaveText('Feminine', { timeout: 5000 });
  await button(page, 'Stop').click();
  expect(sent.length).toBeGreaterThan(0); // the worker and worklet
  expect([...new Set(sent)]).toEqual(['GET http://localhost:4173 ']);
});

test('Pitch focus fits at 390x664', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await read(page);
  await button(page, 'Pitch focus').click();
  expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(0);
  const heights = await page.locator('main canvas').evaluateAll((all) => all.map((c) => c.getBoundingClientRect()));
  expect(heights).toHaveLength(4);
  const [pitch, ...small] = heights;
  // 30 px of each small canvas is the words above and below its plot.
  for (const box of small) expect(box.height).toBeGreaterThanOrEqual(90);
  expect(pitch.height).toBeGreaterThan(small[0].height);
  for (const box of heights) expect(box.bottom).toBeLessThanOrEqual(PHONE.height);
});

test('top bar stays within the card edges at 390 and 320 wide', async ({ page }) => {
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 664 });
    await page.goto('./');
    const card = (await meter(page).boundingBox())!;
    const parts = [page.getByRole('heading', { level: 1 }), ...['Even', 'Pitch focus', 'Start'].map((n) => button(page, n))];
    let edge = card.x - 0.5;
    for (const part of parts) {
      const box = (await part.boundingBox())!;
      expect(box.x, `${width}: overlaps or leaves the left edge`).toBeGreaterThanOrEqual(edge);
      edge = box.x + box.width;
      if ((await part.evaluate((el) => el.tagName)) === 'BUTTON') expect(box.height).toBeGreaterThanOrEqual(44);
    }
    expect(edge).toBeLessThanOrEqual(card.x + card.width + 0.5);
  }
});

test('Even view on a phone keeps the meter visible while charts scroll', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await read(page);
  const before = await meter(page).boundingBox();
  const charts = page.getByRole('main');
  await charts.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  expect(await charts.evaluate((el) => el.scrollTop)).toBeGreaterThan(100);
  expect(await meter(page).boundingBox()).toEqual(before);
  expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(0);
  await expect(page.getByRole('region', { name: /Vocal weight/ })).toBeInViewport();
});

test('works by keyboard alone', async ({ page }) => {
  await page.goto('./');
  const tabTo = async (name: string) => {
    for (let i = 0; i < 6; i++) {
      if (await button(page, name).evaluate((b) => b === document.activeElement)) break;
      await page.keyboard.press('Tab');
    }
    await expect(button(page, name)).toBeFocused();
    expect(await button(page, name).evaluate((b) => getComputedStyle(b).outlineStyle)).toBe('solid');
  };
  await tabTo('Start');
  await page.keyboard.press('Enter');
  await expect(button(page, 'Stop')).toBeFocused();
  await expect(word(page)).toHaveText('Feminine', { timeout: 5000 });
  await page.keyboard.press('Shift+Tab');
  await expect(button(page, 'Pitch focus')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(button(page, 'Pitch focus')).toHaveAttribute('aria-pressed', 'true');
  await tabTo('Stop');
  await page.keyboard.press('Enter');
  await expect(button(page, 'Start')).toBeFocused();
});
