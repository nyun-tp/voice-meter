import { readFileSync } from 'node:fs';
import { chromium, expect, type Page } from '@playwright/test';
import { PRESS_DEBOUNCE_MS } from '../src/config';
import { button, evenSaved, expected, hide, LANDSCAPE, listen, meter, PHONE, read, test, watch, word } from './page';
import { fakeMic } from './voices';

const pitchCard = (page: Page) => page.getByRole('region', { name: 'Pitch', exact: true });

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

/** Holds the permission prompt open; `grant()` in the page answers the oldest request still waiting. */
async function holdPrompt(page: Page): Promise<() => Promise<void>> {
  await page.addInitScript(() => {
    const waiting: (() => void)[] = [];
    const open = navigator.mediaDevices.getUserMedia;
    navigator.mediaDevices.getUserMedia = function (constraints) {
      return new Promise<void>((grant) => waiting.push(grant)).then(() => open.call(this, constraints));
    };
    Object.assign(window, { grant: () => waiting.shift()!() });
  });
  return () => page.evaluate(() => (window as any).grant());
}

/** Voice-colored pixels in the left 70% of each chart, where only an older line can be. */
const oldInk = (page: Page) =>
  page.locator('main canvas').evaluateAll((all) =>
    (all as HTMLCanvasElement[]).map((c) => {
      const { data } = c.getContext('2d')!.getImageData(0, 0, Math.round(c.width * 0.7), c.height);
      let count = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] === 0xa8 && data[i + 1] === 0x1a && data[i + 2] === 0x9a) count++;
      }
      return count;
    }),
  );

const scrolls = (page: Page) => page.getByRole('main').evaluate((el) => el.scrollHeight - el.clientHeight > 1);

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

const debug = (page: Page) => page.locator('pre.debug');

/** Waits out the time in which a second press counts as part of the same tap. */
const pastDoubleTap = (page: Page) => page.waitForTimeout(PRESS_DEBOUNCE_MS + 50);

const pictures = (page: Page) =>
  page.locator('canvas').evaluateAll((all) => all.map((c) => (c as HTMLCanvasElement).toDataURL()));

const map = (page: Page) => page.getByRole('region', { name: 'Fullness estimate', exact: true });
const REGION = /(Full|Overfull|Underfull)-(fem|andro|masc)/;

test('with nothing saved the Fullness view is shown, first in the switch', async ({ page }) => {
  await page.goto('./');
  await expect(page.getByRole('group', { name: 'View' }).getByRole('button')).toHaveText(['Fullness', 'Even', 'Pitch focus']);
  await expect(button(page, 'Fullness')).toHaveAttribute('aria-pressed', 'true');
  await expect(map(page)).toContainText('no reading');
  await expect(map(page)).toContainText('After the Fullness Chart by Clover Grigsby and Zheanna Erose');
  await expect(page.getByRole('img', { name: 'Fullness map: no reading' })).toBeVisible();
  await expect(page.getByRole('main').getByRole('heading')).toHaveText(['Fullness estimate', 'Pitch', 'Intonation']);
});

test('the Fullness view says the region, and keeps it after Stop', async ({ page }) => {
  await read(page);
  await expect(map(page).locator('.title p')).toHaveText(REGION);
  const region = await map(page).locator('.title p').innerText();
  await expect(page.getByRole('img', { name: /^Fullness map:/ })).toHaveAccessibleName(`Fullness map: ${region}`);
  await button(page, 'Stop').click();
  await expect(map(page).locator('.title p')).toHaveText(REGION);
});

/** Where the map's heart is, each way from 0 (left, top) to 1: the middle of the pixels in the voice's own colour. */
const heartAt = (page: Page) =>
  page.getByRole('img', { name: /^Fullness map:/ }).evaluate((canvas: HTMLCanvasElement) => {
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

for (const [voice, region, where, left, top] of [
  ['smallHeavy', 'Overfull', 'upper left', true, true],
  ['largeLight', 'Underfull', 'lower right', false, false],
] as const) {
  test(`a ${voice} voice reads ${region}, with the heart ${where}`, async ({ baseURL, errors }) => {
    const browser = await chromium.launch({ args: fakeMic(voice) });
    try {
      const page = await browser.newPage({ baseURL });
      watch(page, errors);
      await listen(page);
      await expect(map(page).locator('.title p')).toHaveText(new RegExp(`^${region}-`), { timeout: 8000 });
      await expect(word(page)).toHaveText(/^(Feminine|Androgynous|Masculine)$/);
      await button(page, 'Stop').click();
      // These voices sit in the map's andro area and the meter says otherwise; the word follows the meter.
      const zone = await word(page).innerText();
      expect(zone).not.toBe('Androgynous');
      await expect(map(page).locator('.title p')).toHaveText(`${region}-${zone === 'Feminine' ? 'fem' : 'masc'}`);
      const at = await heartAt(page);
      // Well to one side of the middle, so that a heart merely near it does not pass.
      expect(left ? at.across : 1 - at.across, `across ${at.across}`).toBeLessThan(0.35);
      expect(top ? at.down : 1 - at.down, `down ${at.down}`).toBeLessThan(0.35);
    } finally {
      await browser.close();
    }
  });
}

test('a saved view is kept', async ({ page }) => {
  await page.goto('./');
  for (const view of ['Even', 'Pitch focus', 'Fullness']) {
    await button(page, view).click();
    await page.reload();
    await expect(button(page, view)).toHaveAttribute('aria-pressed', 'true');
  }
});

for (const [width, height] of [[320, 568], [390, 844], [1280, 800]]) {
  test(`the Fullness view fits across at ${width}x${height}, with a square map`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await read(page);
    const card = (await map(page).boundingBox())!;
    expect(card.x + card.width).toBeLessThanOrEqual(width);
    expect(await page.getByRole('main').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    const plot = (await page.getByRole('img', { name: /^Fullness map:/ }).boundingBox())!;
    expect(plot.width).toBeGreaterThanOrEqual(240);
    // The whole map, down to its size axis, without scrolling.
    expect(plot.y + plot.height).toBeLessThanOrEqual(height);
    const pitch = (await pitchCard(page).boundingBox())!;
    if (width < 600) expect(pitch.y).toBeGreaterThanOrEqual(card.y + card.height);
    else expect(pitch.x).toBeGreaterThanOrEqual(card.x + card.width);
  });
}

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
  await evenSaved(page);
  await read(page);
  await expect(pitchCard(page)).toContainText(/\d+ Hz, soprano range/);
  await expect(page.getByRole('img', { name: /Pitch chart: \d+ Hz, soprano range/ })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Size' })).toContainText(/\d+ Hz spacing, small/);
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
  await evenSaved(page);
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
  await evenSaved(page);
  const count = await spy(page);
  await read(page);
  // Long enough for every line to reach the part of its chart a new session cannot.
  await expect.poll(async () => Math.min(...(await oldInk(page))), { timeout: 8000 }).toBeGreaterThan(0);
  await button(page, 'Stop').click();
  expect(await count()).toMatchObject({ live: 0, workers: 0 });
  await frames(page, 2);
  const before = { pictures: await pictures(page), text: await page.locator('body').innerText() };
  await frames(page, 40);
  expect({ pictures: await pictures(page), text: await page.locator('body').innerText() }).toEqual(before);
  await expect(word(page)).toHaveText('Feminine');
  await expect(pitchCard(page)).toContainText('Hz');

  for (const count of await oldInk(page)) expect(count).toBeGreaterThan(0);
  await pastDoubleTap(page);
  await button(page, 'Start').click();
  await expect(word(page)).toHaveText('Keep talking');
  expect(await oldInk(page)).toEqual([0, 0, 0, 0]);
  await expect(word(page)).toHaveText('Feminine', { timeout: 5000 });
  expect(await count()).toEqual({ opened: 2, live: 1, workers: 1, made: 2 });
});

test('no animation frames are requested after Stop', async ({ page }) => {
  await page.addInitScript(() => {
    const raw = window.requestAnimationFrame.bind(window);
    const seen = { asked: 0, raw };
    Object.assign(window, { seen });
    window.requestAnimationFrame = (callback) => {
      seen.asked++;
      return raw(callback);
    };
  });
  await read(page);
  await button(page, 'Stop').click();
  await expect(button(page, 'Start')).toBeVisible();
  const [before, after] = await page.evaluate(
    () =>
      new Promise<number[]>((done) => {
        const { seen } = window as any;
        const before = seen.asked;
        let left = 30;
        const step = () => (left-- > 0 ? seen.raw(step) : done([before, seen.asked]));
        step();
      }),
  );
  expect(before).toBeGreaterThan(0);
  expect(after).toBe(before);
});

test('a double tap opens one mic and one worker', async ({ page }) => {
  const count = await spy(page);
  await page.goto('./');
  await button(page, 'Start').click();
  await button(page, 'Stop').click(); // a second, separate tap on the same button
  await expect(word(page)).toHaveText('Feminine', { timeout: 5000 });
  await expect(button(page, 'Stop')).toBeVisible();
  expect(await count()).toEqual({ opened: 1, live: 1, workers: 1, made: 1 });
});

test('a double tap on Stop leaves the mic off and the reading frozen', async ({ page }) => {
  const count = await spy(page);
  await read(page);
  await page.locator('button.go').dblclick();
  await expect(button(page, 'Start')).toBeVisible();
  await frames(page, 2);
  const before = await pictures(page);
  await frames(page, 30);
  expect(await pictures(page)).toEqual(before);
  await expect(word(page)).toHaveText('Feminine');
  expect(await count()).toEqual({ opened: 1, live: 0, workers: 0, made: 1 });
});

/** A stand-in screen lock. `log` has the order the mic and the lock were asked for in. */
async function fakeLock(page: Page, mode: 'grant' | 'hold' | 'refuse' | 'missing') {
  await page.addInitScript((mode) => {
    const seen = { log: [] as string[], released: 0, grant: () => {} };
    Object.assign(window, { seen });
    const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = (constraints) => {
      seen.log.push('mic');
      return open(constraints);
    };
    const request = (type: string) => {
      seen.log.push(`lock ${type}`);
      if (mode === 'refuse') return Promise.reject(new DOMException('low battery', 'NotAllowedError'));
      const lock = {
        released: false,
        release: async () => {
          lock.released = true;
          seen.released++;
        },
      };
      return new Promise((done) => {
        seen.grant = () => done(lock);
        if (mode === 'grant') seen.grant();
      });
    };
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: mode === 'missing' ? undefined : { request } });
  }, mode);
  return () => page.evaluate(() => ({ log: (window as any).seen.log as string[], released: (window as any).seen.released as number }));
}

test('the screen lock is asked for inside the tap, after the mic, and released on Stop', async ({ page }) => {
  const lock = await fakeLock(page, 'grant');
  await page.goto('./?debug');
  // Read back in the same task as the press.
  const asked = await page.evaluate(() => {
    document.querySelector<HTMLButtonElement>('button.go')!.click();
    return [...(window as any).seen.log];
  });
  expect(asked).toEqual(['mic', 'lock screen']);
  await expect(debug(page)).toContainText('screen lock: held');
  await expect(word(page)).toHaveText('Feminine', { timeout: 5000 });
  await button(page, 'Stop').click();
  await expect.poll(async () => (await lock()).released).toBe(1);
  await expect(debug(page)).toContainText('screen lock: not held');
});

test('the screen lock is released when the page is hidden', async ({ page }) => {
  const lock = await fakeLock(page, 'grant');
  await read(page);
  await hide(page);
  await expect.poll(async () => (await lock()).released).toBe(1);
});

test('a screen lock granted after the session is over is released', async ({ page }) => {
  const lock = await fakeLock(page, 'hold');
  await read(page);
  await button(page, 'Stop').click();
  expect((await lock()).released).toBe(0);
  await page.evaluate(() => (window as any).seen.grant());
  await expect.poll(async () => (await lock()).released).toBe(1);
});

for (const mode of ['refuse', 'missing'] as const) {
  test(`Start and Stop work when the screen lock is ${mode === 'refuse' ? 'refused' : 'missing'}`, async ({ page }) => {
    await fakeLock(page, mode);
    await page.goto('./?debug');
    await button(page, 'Start').click();
    await expect(word(page)).toHaveText('Feminine', { timeout: 5000 });
    await expect(debug(page)).toContainText('screen lock: not held');
    await button(page, 'Stop').click();
    await expect(button(page, 'Start')).toBeVisible();
  });
}

test('a headset rate below the context rate says the sound is too low', async ({ page }) => {
  await evenSaved(page);
  await page.addInitScript(() => {
    const settings = MediaStreamTrack.prototype.getSettings;
    MediaStreamTrack.prototype.getSettings = function () {
      return { ...settings.call(this), sampleRate: 8000 };
    };
  });
  await page.goto('./?debug');
  await button(page, 'Start').click();
  await expect(word(page)).toHaveText(
    "This microphone's sound quality is too low to read size. Try another one.",
  );
  await expect(pitchCard(page)).toContainText(/\d+ Hz, soprano range/);
  await expect(page.getByRole('region', { name: 'Size' })).toContainText('no reading');
  await expect(debug(page)).toContainText(/context sample rate: (44100|48000) Hz/);
  await expect(debug(page)).toContainText('mic sample rate: 8000 Hz');
});

const UNSUPPORTED = "Couldn't start listening. Reload the page, or try the latest Safari or Chrome.";

test('no microphone says what to do', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('busy', 'NotReadableError'));
  });
  await page.goto('./');
  await button(page, 'Start').click();
  await expect(word(page)).toHaveText(
    'No microphone available. Connect one or close other apps using it, then tap Start.',
  );
});

test('Stop cancels while the permission prompt is open, and a late grant leaves no mic on', async ({ page }) => {
  const grant = await holdPrompt(page);
  const count = await spy(page);
  await page.goto('./');
  await button(page, 'Start').click();
  await pastDoubleTap(page);
  await button(page, 'Stop').click();
  await expect(button(page, 'Start')).toBeVisible();
  await expect(word(page)).toHaveText('Your voice stays on this device');
  await grant();
  await expect.poll(count).toEqual({ opened: 1, live: 0, workers: 0, made: 1 });
  await pastDoubleTap(page);
  await button(page, 'Start').click();
  await grant();
  await expect(word(page)).toHaveText('Feminine', { timeout: 5000 });
  expect(await count()).toEqual({ opened: 2, live: 1, workers: 1, made: 2 });
});

test('hiding the page while the prompt is open leaves no mic on', async ({ page }) => {
  const grant = await holdPrompt(page);
  const count = await spy(page);
  await page.goto('./');
  await button(page, 'Start').click();
  await expect(button(page, 'Stop')).toBeVisible();
  await hide(page);
  await expect(word(page)).toHaveText('Stopped because you left the page.');
  await grant();
  await expect.poll(count).toEqual({ opened: 1, live: 0, workers: 0, made: 1 });
});

for (const [how, reply, detail] of [
  ['fails to load', { status: 404, body: '' }, 'the worker failed to load'],
  ['throws', { contentType: 'text/javascript', body: 'onmessage = () => { throw new Error("boom"); };' }, 'Error: boom'],
] as const) {
  test(`a worker that ${how} stops the mic`, async ({ page }) => {
    await page.context().route(/\/assets\/worker-.*\.js$/, (route) => route.fulfill(reply));
    const count = await spy(page);
    await page.goto('./?debug');
    await button(page, 'Start').click();
    await expect(word(page)).toHaveText(UNSUPPORTED);
    await expect(debug(page)).toContainText(detail);
    await expect(button(page, 'Start')).toBeVisible();
    await expect.poll(count).toMatchObject({ live: 0, workers: 0 });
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
    "This microphone's sound quality is too low to read size. Try another one.",
  );
  await expect(pitchCard(page)).toContainText(/\d+ Hz, soprano range/);
});

test('a font that fails to load does not block Start', async ({ page, errors }) => {
  await page.route(/\.woff2$/, (route) => route.abort());
  await read(page);
  expected(errors, /net::ERR_FAILED/);
});

test('hiding the page stops the mic and offers Start', async ({ page }) => {
  const count = await spy(page);
  await read(page);
  await hide(page);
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
      'Microphone is blocked. Allow it for this page in your browser settings, then reload and tap Start.',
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
    const url = new URL(r.url());
    sent.push(`${r.method()} ${url.origin} ${url.search}${r.postData() ?? ''}`);
  });
  page.on('websocket', (socket) => sent.push(`websocket ${socket.url()}`));
  await button(page, 'Start').click();
  await expect(word(page)).toHaveText('Feminine', { timeout: 5000 });
  await button(page, 'Stop').click();
  expect(sent.length).toBeGreaterThan(0); // the worker and worklet
  expect([...new Set(sent)]).toEqual(['GET http://localhost:4173 ']); // no query, no body
});

test('Pitch focus fits at 390x664', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await read(page);
  await button(page, 'Pitch focus').click();
  expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(0);
  expect(await scrolls(page)).toBe(false);
  const heights = await page.locator('main canvas').evaluateAll((all) => all.map((c) => c.getBoundingClientRect()));
  expect(heights).toHaveLength(4);
  const [pitch, ...small] = heights;
  // 30 px of each small canvas is the words above and below its plot.
  for (const box of small) expect(box.height).toBeGreaterThanOrEqual(90);
  expect(pitch.height).toBeGreaterThan(small[0].height);
  for (const box of heights) expect(box.bottom).toBeLessThanOrEqual(PHONE.height);
});

test('top bar stays within the card edges at 390 and 320 wide', async ({ page }) => {
  for (const width of [390, 360, 320]) {
    await page.setViewportSize({ width, height: 664 });
    await page.goto('./');
    const card = (await meter(page).boundingBox())!;
    const parts = [page.getByRole('heading', { level: 1 }), ...['Fullness', 'Even', 'Pitch focus', 'Start'].map((n) => button(page, n))];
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
  await evenSaved(page);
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

for (const [label, size] of [
  ['a phone in landscape', LANDSCAPE],
  ['a short desktop window', { width: 1280, height: 560 }],
  ['a small phone', { width: 375, height: 553 }],
] as const) {
  for (const view of ['Even', 'Pitch focus']) {
    test(`the meter stays put while ${view} charts scroll on ${label}`, async ({ page }) => {
      await page.setViewportSize(size);
      await read(page);
      await button(page, view).click();
      const charts = page.getByRole('main');
      const before = (await meter(page).boundingBox())!;
      expect(before.y + before.height).toBeLessThanOrEqual(size.height);
      expect((await charts.boundingBox())!.height).toBeGreaterThanOrEqual(150);
      await expect(charts).toHaveAttribute('tabindex', '0');
      await charts.evaluate((el) => el.scrollTo(0, el.scrollHeight));
      expect(await charts.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
      expect(await meter(page).boundingBox()).toEqual(before);
      expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(0);
      await expect(page.getByRole('region', { name: /[Ww]eight/ })).toBeInViewport();
    });
  }
}

test('the charts are a tab stop only when they scroll', async ({ page }) => {
  await page.goto('./');
  const charts = page.getByRole('main');
  for (const view of ['Even', 'Pitch focus']) {
    await button(page, view).click();
    await page.setViewportSize({ width: 1280, height: 900 });
    await expect(charts).not.toHaveAttribute('tabindex');
    await page.setViewportSize(LANDSCAPE);
    await expect(charts).toHaveAttribute('tabindex', '0');
  }
});

for (const [how, break_] of [
  [
    'throws',
    () => {
      Storage.prototype.getItem = Storage.prototype.setItem = () => {
        throw new DOMException('off', 'SecurityError');
      };
    },
  ],
  ['holds an unknown value', () => localStorage.setItem('voice-meter:view', 'sideways')],
] as const) {
  test(`storage that ${how} gives the Fullness view`, async ({ page }) => {
    await page.addInitScript(break_);
    await page.goto('./');
    await expect(button(page, 'Fullness')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Pitch focus').click();
    await expect(button(page, 'Pitch focus')).toHaveAttribute('aria-pressed', 'true');
  });
}

test('?debug shows what a tester needs, as text, and only with ?debug', async ({ page }) => {
  await read(page);
  await expect(debug(page)).toHaveCount(0);

  await page.goto('./?debug');
  await expect(debug(page)).toContainText('state: idle');
  await button(page, 'Start').click();
  await expect(debug(page)).toContainText('state: listening');
  await expect(debug(page)).toContainText(/frames drawn per second: [1-9]\d/);
  await expect(debug(page)).toContainText(/newest frame age, without the phone's own mic delay: \d{1,3} ms/);
  await expect(debug(page)).toContainText(/context sample rate: \d{4,6} Hz/);
  await expect(debug(page)).toContainText(/mic sample rate: (\d{4,6} Hz|-)/);
  await expect(debug(page)).toContainText('audio context: running');
  await expect(debug(page)).toContainText('mic track muted: no');
  await expect(debug(page)).toContainText(/"echoCancellation": ?false/);
  await expect(debug(page)).toContainText(/input level, last second: -\d+ dBFS/);
  await expect(debug(page)).not.toContainText(/deviceId|groupId/);
  await pastDoubleTap(page);
  await button(page, 'Stop').click();
  await expect(debug(page)).toContainText('state: stopped');
  await expect(debug(page)).toContainText('last stop reason: user');
  await expect(debug(page)).toContainText('frames drawn per second: 0');
  expect(await debug(page).evaluate((el) => getComputedStyle(el).userSelect)).not.toBe('none');
  expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([]);
});

test('?debug names the error behind a refused mic', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('nope', 'NotAllowedError'));
  });
  await page.goto('./?debug');
  await button(page, 'Start').click();
  await expect(debug(page)).toContainText('error: NotAllowedError: nope');
});

test('the license texts of everything bundled are served with the app', async ({ request }) => {
  const served = await (await request.get('./licenses.txt')).text();
  const text = (path: string) => readFileSync(new URL(`../node_modules/${path}`, import.meta.url), 'utf8').trim();
  for (const path of [
    'react/LICENSE',
    'react-dom/LICENSE',
    'scheduler/LICENSE',
    'pitchy/LICENSE',
    '@fontsource-variable/nunito/LICENSE',
    'rolldown/LICENSE',
  ]) {
    expect(served, path).toContain(text(path));
  }
  expect(served).toContain(text('fft.js/README.md').split('#### LICENSE')[1].trim());
  expect(served).toContain(text('vite/LICENSE.md').split('# Licenses of bundled dependencies')[0].trim());
  expect(await (await request.get('./')).text()).toContain('licenses.txt');
});

test('a voice that fades under the room is told size cannot be read, beside the zone word', async ({ baseURL, errors }) => {
  const browser = await chromium.launch({ args: fakeMic('fading') });
  try {
    const page = await browser.newPage({ baseURL });
    watch(page, errors);
    await listen(page);
    await expect(word(page)).toHaveText('Feminine', { timeout: 5000 });
    await expect(meter(page)).not.toContainText('Too quiet');
    await expect(meter(page).getByRole('status')).toHaveText(
      'Too quiet to read size. Move closer to the mic or find a quieter room.',
      { timeout: 15_000 },
    );
    await expect(word(page)).toHaveText('Feminine');
    await expect(word(page)).toHaveClass(/held/); // and the meter holds still
  } finally {
    await browser.close();
  }
});

test('a voice under the room from the start is told so where the zone word would be', async ({ baseURL, errors }) => {
  const browser = await chromium.launch({ args: fakeMic('buried') });
  try {
    const page = await browser.newPage({ baseURL });
    watch(page, errors);
    await listen(page);
    await expect(word(page)).toHaveText('Too quiet to read size. Move closer to the mic or find a quieter room.', {
      timeout: 10_000,
    });
    await expect(meter(page).getByRole('status')).toHaveText('');
  } finally {
    await browser.close();
  }
});
