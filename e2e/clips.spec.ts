import { readFileSync } from 'node:fs';
import { expect, type Download, type Locator, type Page } from '@playwright/test';
import { encodeWav } from '../src/clips/recording';
import * as config from '../src/config';
import { CLIP_MAX_SECONDS, PRESS_DEBOUNCE_MS } from '../src/config';
import { button, evenSaved, heartAt, hide, LANDSCAPE, listen, meter, PHONE, read, test, word } from './page';

const finish = (page: Page) => page.getByRole('button', { name: /^Finish \d:\d\d$/ });
const clips = (page: Page) => page.getByRole('button', { name: /^Clips \(\d+\)$/ });
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Clips' });
const items = (page: Page) => dialog(page).getByRole('listitem');
const elapsed = (page: Page) => meter(page).getByText(/^\d:\d\d \/ \d:\d\d$/);
const TOO_SHORT = 'Clip too short to keep. Record at least 1 second.';
const NOT_SAVED = "Couldn't save the clip. Storage may be full or turned off.";

/** Records while listening; the clip is at least `ms` long. */
async function record(page: Page, ms = 1600): Promise<void> {
  await button(page, 'Record').click();
  await page.waitForTimeout(ms);
  await finish(page).click();
  await pastDoubleTap(page);
}

const pastDoubleTap = (page: Page) => page.waitForTimeout(PRESS_DEBOUNCE_MS + 50);

async function oneClip(page: Page, ms?: number): Promise<void> {
  await read(page);
  await record(page, ms);
  await button(page, 'Stop').click();
  await expect(clips(page)).toHaveText('Clips (1)');
}

/** Everything in the database: clip details, and how many bytes of sound each has. */
const stored = (page: Page) =>
  page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((done, fail) => {
      const request = indexedDB.open('voice-meter');
      request.onupgradeneeded = () => request.transaction!.abort(); // absent stays absent
      request.onsuccess = () => done(request.result);
      request.onerror = () => fail(request.error);
    }).catch(() => null);
    if (!db) return { details: [] as any[], sound: [] as number[] };
    const all = (name: string) =>
      new Promise<any[]>((done) => {
        const request = db.transaction(name).objectStore(name).getAll();
        request.onsuccess = () => done(request.result);
      });
    const details = await all('details');
    const sound = (await all('audio')).map((a) => a.wav.byteLength as number);
    db.close();
    return { details, sound };
  });

/** A digest of a canvas's pixels. The bytes of toDataURL can differ between two identical pictures. */
const pixels = (canvas: Locator) =>
  canvas.evaluate(async (c) => {
    const { width, height } = c as HTMLCanvasElement;
    const { data } = (c as HTMLCanvasElement).getContext('2d')!.getImageData(0, 0, width, height);
    return new Uint8Array(await crypto.subtle.digest('SHA-256', data)).join();
  });

const ZONE_WORDS: Record<string, string> = { masculine: 'Masculine', androgynous: 'Androgynous', feminine: 'Feminine' };

test('record, finish, list, and still there after a reload', async ({ page }) => {
  await read(page);
  const height = (await meter(page).boundingBox())!.height;
  await button(page, 'Record').click();
  await expect(finish(page)).toHaveText('Finish 0:01', { timeout: 3000 });
  expect((await meter(page).boundingBox())!.height).toBe(height);
  await finish(page).click();
  await expect(button(page, 'Record')).toBeVisible();
  await expect(clips(page)).toHaveCount(0); // not while listening
  await button(page, 'Stop').click();
  await expect(clips(page)).toHaveText('Clips (1)');
  await page.reload();
  await clips(page).click();
  await expect(items(page)).toHaveCount(1);
  await expect(items(page)).toContainText(/0:0[12]/);
  await expect(items(page)).toContainText('Feminine');
  await expect(items(page)).toContainText(/Pitch\s*\d+ Hz/);
  await expect(items(page)).toContainText(/Size\s*\d+ Hz/);
  await expect(items(page)).toContainText(/Intonation\s*\d+ semitones?/);
  await expect(items(page)).toContainText(/Vocal weight \(estimate\)\s*-?\d+ dB/);
  const { details, sound } = await stored(page);
  expect(sound).toEqual([44 + 2 * Math.round(details[0].seconds * details[0].sampleRate)]);
  expect(details[0].frames.length).toBeGreaterThan(30);
  expect(details[0].readings).toHaveLength(details[0].frames.length);
});

test('without a tap on Record nothing is kept', async ({ page }) => {
  await read(page);
  await page.waitForTimeout(1500);
  await button(page, 'Stop').click();
  await expect(button(page, 'Start')).toBeVisible();
  await expect(clips(page)).toHaveCount(0);
  expect(await stored(page)).toEqual({ details: [], sound: [] });
  expect(await page.evaluate(() => [Object.keys(localStorage), Object.keys(sessionStorage), document.cookie])).toEqual([[], [], '']);
});

test('under a second is discarded and says so', async ({ page }) => {
  await read(page);
  await record(page, 600);
  await expect(meter(page)).toContainText(TOO_SHORT);
  await button(page, 'Record').click();
  await expect(meter(page)).not.toContainText(TOO_SHORT);
  await page.waitForTimeout(600);
  await finish(page).click();
  await pastDoubleTap(page);
  await button(page, 'Record').click();
  await button(page, 'Stop').click(); // ending the session says it too
  await expect(meter(page)).toContainText(TOO_SHORT);
  await expect(clips(page)).toHaveCount(0);
  expect(await stored(page)).toEqual({ details: [], sound: [] });
});

for (const [how, end] of [
  ['Stop', (page: Page) => button(page, 'Stop').click()],
  ['leaving the page', hide],
] as const) {
  test(`${how} during a recording keeps what there was`, async ({ page }) => {
    await read(page);
    await button(page, 'Record').click();
    await page.waitForTimeout(1500);
    await end(page);
    await expect(clips(page)).toHaveText('Clips (1)');
    const { details } = await stored(page);
    expect(details[0].seconds).toBeGreaterThanOrEqual(1.2);
  });
}

/** Each batch of sound arrives many times over, so a minute passes in seconds. */
const fastSound = (page: Page) =>
  page.addInitScript(() => {
    window.AudioWorkletNode = class extends AudioWorkletNode {
      constructor(context: BaseAudioContext, name: string) {
        super(context, name);
        const port = this.port;
        Object.defineProperty(this, 'port', {
          value: {
            set onmessage(handle: (event: { data: Float32Array }) => void) {
              port.onmessage = ({ data }) => {
                for (let i = 0; i < 25; i++) handle({ data: data.slice() });
              };
            },
          },
        });
      }
    };
  });

test('recording finishes by itself at the time limit', async ({ page }) => {
  await fastSound(page);
  await listen(page);
  await button(page, 'Record').click();
  await expect(button(page, 'Record')).toBeVisible({ timeout: 15_000 });
  await button(page, 'Stop').click();
  await expect(clips(page)).toHaveText('Clips (1)');
  const { details, sound } = await stored(page);
  expect(details[0].seconds).toBe(CLIP_MAX_SECONDS);
  expect(sound).toEqual([44 + 2 * CLIP_MAX_SECONDS * details[0].sampleRate]);
});

test('a tone sits at the same moment in the sound and in the frames', async ({ page }) => {
  // A mic that is silent until told to sound.
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const context = new AudioContext();
      const tone = context.createOscillator();
      tone.type = 'sawtooth';
      tone.frequency.value = 200;
      const gain = context.createGain();
      gain.gain.value = 0;
      const out = context.createMediaStreamDestination();
      tone.connect(gain).connect(out);
      tone.start();
      await context.resume();
      Object.assign(window, { sound: () => (gain.gain.value = 0.2) });
      return out.stream;
    };
  });
  await listen(page);
  await page.waitForTimeout(700);
  await button(page, 'Record').click();
  await page.waitForTimeout(900);
  await page.evaluate(() => (window as any).sound());
  await page.waitForTimeout(900);
  await finish(page).click();
  await button(page, 'Stop').click();
  await expect(clips(page)).toHaveText('Clips (1)');
  const times = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((done) => {
      const request = indexedDB.open('voice-meter');
      request.onsuccess = () => done(request.result);
    });
    const first = (name: string) =>
      new Promise<any>((done) => {
        const request = db.transaction(name).objectStore(name).getAll();
        request.onsuccess = () => done(request.result[0]);
      });
    const { frames, sampleRate } = await first('details');
    const samples = new Int16Array((await first('audio')).wav, 44);
    return {
      sound: samples.findIndex((v) => Math.abs(v) > 300) / sampleRate,
      frames: frames.find((f: any) => f.voiced).t as number,
    };
  });
  expect(times.sound).toBeGreaterThan(0.5);
  expect(Math.abs(times.frames - times.sound)).toBeLessThanOrEqual(0.05);
});

test('a replay moves the charts, ends on the stored reading, and Close goes back', async ({ page }) => {
  await oneClip(page, 2500);
  const before = await word(page).textContent();
  const pitchChart = page.getByRole('img', { name: /^Pitch chart/ });
  const picture = () => pixels(pitchChart);
  await page.waitForTimeout(100);
  const frozen = await picture();
  await clips(page).click();
  await button(dialog(page), 'Play').click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByRole('region', { name: /^Clip from \d{1,2}:\d\d/ })).toBeVisible();
  await expect(button(page, 'Pause')).toBeFocused();
  const card = page.getByRole('region', { name: /^Clip from/ });
  await expect(card.getByText(/^0:0\d \/ 0:0\d$/)).toBeVisible();
  const early = await picture();
  await page.waitForTimeout(800);
  expect(await picture()).not.toBe(early);
  // Over: the button offers Play again.
  await expect(button(page, 'Play')).toBeVisible({ timeout: 8000 });
  const { details } = await stored(page);
  const last = details[0].readings.at(-1);
  await expect(card.locator('[aria-live]')).toHaveText(ZONE_WORDS[last.zone]);
  const label = await card.getByRole('img').getAttribute('aria-label');
  const names: Record<string, string> = { pitch: 'Pitch', resonance: 'Size', intonation: 'Intonation', weight: 'Vocal weight' };
  const each = Object.entries(last.markers as Record<string, number>)
    .map(([m, s]) => `${names[m]} ${ZONE_WORDS[s < 40 ? 'masculine' : s > 60 ? 'feminine' : 'androgynous']}`);
  expect(label).toBe(`Meter: ${ZONE_WORDS[last.zone]}. ${each.join(', ')}`);
  const pitch = details[0].frames.findLast((f: any) => f.pitch !== null).pitch;
  await expect(page.getByRole('region', { name: 'Pitch', exact: true })).toContainText(`${Math.round(pitch)} Hz`);
  // It can be played again from the start.
  await button(page, 'Play').click();
  await expect(card.getByText(/^0:00 \/ /)).toBeVisible();
  await button(page, 'Close').click();
  await expect(clips(page)).toBeFocused();
  await expect(page.getByRole('region', { name: 'Your voice right now' })).toBeVisible();
  await expect(word(page)).toHaveText(before!);
  await expect.poll(picture).toBe(frozen);
});

test('Pause holds a replay, leaving the page pauses it, and Start ends it', async ({ page }) => {
  await page.addInitScript(() => {
    const revoke = URL.revokeObjectURL;
    Object.assign(window, { revoked: 0 });
    URL.revokeObjectURL = (url) => {
      (window as any).revoked++;
      revoke(url);
    };
  });
  await oneClip(page, 4000);
  await clips(page).click();
  await button(dialog(page), 'Play').click();
  await page.waitForTimeout(600);
  await button(page, 'Pause').click();
  await expect(button(page, 'Play')).toBeVisible();
  await page.waitForTimeout(100); // the last repaint
  const held = await pixels(page.locator('main canvas').first());
  await page.waitForTimeout(600);
  expect(await pixels(page.locator('main canvas').first())).toBe(held);
  await button(page, 'Play').click();
  await expect(button(page, 'Pause')).toBeVisible();
  await hide(page);
  await expect(button(page, 'Play')).toBeVisible();
  await button(page, 'Play').click();
  await button(page, 'Start').click();
  await expect(page.getByRole('region', { name: /^Clip from/ })).toHaveCount(0);
  await expect(button(page, 'Record')).toBeVisible();
  await expect(word(page)).toHaveText('Feminine', { timeout: 5000 });
  expect(await page.evaluate(() => (window as any).revoked)).toBe(1);
});

test('Delete asks once; cancel keeps the clip, yes removes sound and numbers', async ({ page }) => {
  await oneClip(page);
  await clips(page).click();
  const asked: string[] = [];
  page.once('dialog', (d) => {
    asked.push(d.message());
    void d.dismiss();
  });
  await button(dialog(page), 'Delete').click();
  const date = await items(page).getByRole('heading').textContent();
  expect(asked).toEqual([`Delete the clip from ${date}? Its sound and numbers cannot be brought back.`]);
  await expect(items(page)).toHaveCount(1);
  expect((await stored(page)).sound).toHaveLength(1);
  page.once('dialog', (d) => void d.accept());
  await button(dialog(page), 'Delete').click();
  await expect(items(page)).toHaveCount(0);
  await expect(dialog(page)).toContainText('No clips');
  expect(await stored(page)).toEqual({ details: [], sound: [] });
  await button(dialog(page), 'Close').click();
  await expect(button(page, 'Start')).toBeFocused();
});

test('a note survives a reload', async ({ page }) => {
  await oneClip(page);
  await clips(page).click();
  await dialog(page).getByRole('textbox', { name: 'Note' }).fill('reading a list, a bit lower');
  // Typing and reloading in the same instant would outrun any write.
  await expect.poll(async () => (await stored(page)).details[0].note).toBe('reading a list, a bit lower');
  await page.reload();
  await clips(page).click();
  await expect(dialog(page).getByRole('textbox', { name: 'Note' })).toHaveValue('reading a list, a bit lower');
});

test('the list is newest first, works by keyboard, and gives focus back', async ({ page }) => {
  await read(page);
  await record(page, 1200);
  await record(page, 2200);
  await button(page, 'Stop').click();
  await expect(clips(page)).toHaveText('Clips (2)');
  await clips(page).focus();
  await page.keyboard.press('Enter');
  await expect(items(page)).toHaveCount(2);
  await expect(items(page).first()).toContainText('0:02');
  await expect(items(page).last()).toContainText('0:01');
  await page.keyboard.press('Escape');
  // Gone from the page, not merely closed: its close event has been handled.
  await expect(page.locator('dialog')).toHaveCount(0);
  await expect(clips(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await button(dialog(page), 'Close').click();
  await expect(clips(page)).toBeFocused();
});

async function downloads(page: Page, tap: () => Promise<void>): Promise<Download[]> {
  const got: Download[] = [];
  page.on('download', (d) => got.push(d));
  await tap();
  await expect.poll(() => got.length).toBe(2);
  return got;
}

test('Save file gives the sound as WAV and the numbers as JSON', async ({ page }) => {
  await oneClip(page);
  await clips(page).click();
  await dialog(page).getByRole('textbox', { name: 'Note' }).fill('hello');
  const got = await downloads(page, () => button(dialog(page), 'Save file').click());
  const file = async (end: string) => readFileSync(await got.find((d) => d.suggestedFilename().endsWith(end))!.path());
  expect(got.map((d) => d.suggestedFilename()).sort()).toEqual([
    expect.stringMatching(/^voice-clip-\d{4}-\d\d-\d\d-\d{6}\.json$/),
    expect.stringMatching(/^voice-clip-\d{4}-\d\d-\d\d-\d{6}\.wav$/),
  ]);
  const { details, sound } = await stored(page);
  const wav = await file('.wav');
  expect(wav.length).toBe(sound[0]);
  expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
  const json = JSON.parse((await file('.json')).toString());
  expect(json).toMatchObject({
    note: 'hello',
    sampleRate: details[0].sampleRate,
    micSampleRate: details[0].micSampleRate,
    averages: details[0].averages,
    frames: details[0].frames,
    readings: details[0].readings,
    config: { CLIP_MAX_SECONDS: 60, METER_SHARES: { pitch: 45 } },
  });
  expect(json.recordedAt).toMatch(/^\d{4}-\d\d-\d\dT/);
  expect(json.about).toContain('before Record');
});

test('on a touch device Save file shares the two files', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, hasTouch: true, isMobile: true, viewport: PHONE });
  const page = await context.newPage();
  await page.addInitScript(() => {
    navigator.canShare = () => true;
    navigator.share = async (data) => {
      Object.assign(window, { shared: data!.files!.map((f) => [f.name.split('.').at(-1), f.type, f.size > 0]) });
    };
  });
  await oneClip(page);
  await clips(page).click();
  await button(dialog(page), 'Save file').click();
  await expect.poll(() => page.evaluate(() => (window as any).shared)).toEqual([
    ['wav', 'audio/wav', true],
    ['json', 'application/json', true],
  ]);
  await context.close();
});

test('a list asked for before Start does not open over the live session', async ({ page }) => {
  await page.addInitScript(() => {
    // Lets the test slow down what the database answers.
    const done = Object.getOwnPropertyDescriptor(IDBTransaction.prototype, 'oncomplete')!;
    Object.defineProperty(IDBTransaction.prototype, 'oncomplete', {
      ...done,
      set(this: IDBTransaction, handler: (event: Event) => void) {
        done.set!.call(this, (event: Event) => setTimeout(() => handler.call(this, event), (window as any).slow ?? 0));
      },
    });
  });
  await oneClip(page);
  await page.waitForTimeout(PRESS_DEBOUNCE_MS + 100);
  await page.evaluate(() => ((window as any).slow = 1000));
  await clips(page).click();
  await button(page, 'Start').click();
  await page.waitForTimeout(1500);
  await expect(dialog(page)).toHaveCount(0);
  await expect(button(page, 'Stop')).toBeVisible();
});

test('storage that fails says so, and listening goes on', async ({ page }) => {
  await page.addInitScript(() => {
    IDBFactory.prototype.open = () => {
      throw new DOMException('off', 'SecurityError');
    };
  });
  await read(page);
  await record(page);
  await expect(meter(page)).toContainText(NOT_SAVED);
  await expect(button(page, 'Stop')).toBeVisible();
  await expect(word(page)).toHaveText('Feminine');
  await record(page);
  await button(page, 'Stop').click();
  await expect(clips(page)).toHaveCount(0);
});

test('recording, replaying and saving send nothing anywhere', async ({ page }) => {
  await page.goto('./');
  const sent: string[] = [];
  page.context().on('request', (r) => sent.push(`${r.method()} ${new URL(r.url()).origin.replace(/^null$/, 'blob')}`));
  page.on('websocket', (socket) => sent.push(`websocket ${socket.url()}`));
  await button(page, 'Start').click();
  await expect(word(page)).toHaveText('Feminine', { timeout: 5000 });
  await record(page);
  await button(page, 'Stop').click();
  await clips(page).click();
  await downloads(page, () => button(dialog(page), 'Save file').click());
  await button(dialog(page), 'Play').click();
  await expect(button(page, 'Play')).toBeVisible({ timeout: 8000 });
  for (const request of sent) expect(request).toMatch(/^GET (http:\/\/localhost:4173|blob)$/);
});

for (const [label, size] of [
  ['390x664', PHONE],
  ['320 wide', { width: 320, height: 664 }],
  ['844x390', LANDSCAPE],
  ['1280x800', { width: 1280, height: 800 }],
] as const) {
  test(`Record, Clips and replay controls fit the meter card at ${label}`, async ({ page }) => {
    await page.setViewportSize(size);
    await read(page);
    await button(page, 'Pitch focus').click();
    const card = () => meter(page).or(page.getByRole('region', { name: /^Clip from/ }));
    const fits = async (...buttons: ReturnType<typeof button>[]) => {
      const box = (await card().boundingBox())!;
      for (const each of buttons) {
        const b = (await each.boundingBox())!;
        expect(b.height).toBeGreaterThanOrEqual(44);
        expect(b.x + b.width).toBeLessThanOrEqual(box.x + box.width);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
      expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(0);
      return box.height;
    };
    const height = await fits(button(page, 'Record'));
    await button(page, 'Record').click();
    await page.waitForTimeout(1500);
    expect(await fits(finish(page))).toBe(height);
    if (label === '390x664') {
      expect(await page.getByRole('main').evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
    }
    await finish(page).click();
    await button(page, 'Stop').click();
    expect(await fits(clips(page))).toBe(height);
    await clips(page).click();
    const list = (await dialog(page).boundingBox())!;
    expect(list.x).toBeGreaterThanOrEqual(0);
    expect(list.x + list.width).toBeLessThanOrEqual(size.width);
    expect(list.y + list.height).toBeLessThanOrEqual(size.height);
    await button(dialog(page), 'Play').click();
    const replaying = await fits(button(page, 'Pause'), button(page, 'Close'));
    expect(replaying - height).toBeGreaterThanOrEqual(0);
    expect(replaying - height).toBeLessThanOrEqual(label === '320 wide' || label === '844x390' ? 20 : 0);
  });
}

test('a double tap on Record keeps recording, and on Finish starts nothing', async ({ page }) => {
  await read(page);
  await button(page, 'Record').dblclick();
  await expect(finish(page)).toBeVisible();
  await expect(meter(page)).not.toContainText(TOO_SHORT);
  await page.waitForTimeout(1500);
  await finish(page).dblclick();
  await expect(button(page, 'Record')).toBeVisible();
  await expect(finish(page)).toHaveCount(0);
  await button(page, 'Stop').click();
  await expect(clips(page)).toHaveText('Clips (1)');
});

test('Finish then a quick Stop still stops', async ({ page }) => {
  await read(page);
  await button(page, 'Record').click();
  await page.waitForTimeout(1500);
  await finish(page).click();
  await button(page, 'Stop').click();
  await expect(button(page, 'Start')).toBeVisible();
});

test('a tap just after the time limit does not start another recording', async ({ page }) => {
  await fastSound(page);
  await listen(page);
  await button(page, 'Record').click();
  // Pressed in the page, in the same moment the button turns back.
  await page.evaluate(
    () =>
      new Promise<void>((done) => {
        const meter = document.querySelector('.meter')!;
        new MutationObserver((_, observer) => {
          const record = [...meter.querySelectorAll('button')].find((b) => b.textContent === 'Record');
          if (!record) return;
          observer.disconnect();
          setTimeout(() => {
            record.click();
            done();
          }, 100);
        }).observe(meter, { subtree: true, childList: true, characterData: true });
      }),
  );
  await page.waitForTimeout(300);
  // Looked at once: waiting would outlast a second recording, which finishes by itself too.
  expect(await finish(page).count()).toBe(0);
});

test('a note typed in another tab does not bring a deleted clip back', async ({ page, context }) => {
  await oneClip(page);
  const other = await context.newPage();
  await other.goto('./');
  await clips(other).click();
  await expect(items(other)).toHaveCount(1);
  await clips(page).click();
  page.once('dialog', (d) => void d.accept());
  await button(dialog(page), 'Delete').click();
  await expect(items(page)).toHaveCount(0);
  await dialog(other).getByRole('textbox', { name: 'Note' }).fill('still here?');
  await expect(items(other)).toHaveCount(0);
  expect(await stored(page)).toEqual({ details: [], sound: [] });
});

test('opening the list reads it again', async ({ page, context }) => {
  await oneClip(page);
  const other = await context.newPage();
  await other.goto('./');
  await expect(clips(other)).toHaveText('Clips (1)');
  await clips(page).click();
  page.once('dialog', (d) => void d.accept());
  await button(dialog(page), 'Delete').click();
  await expect(items(page)).toHaveCount(0);
  await clips(other).click();
  await expect(dialog(other)).toContainText('No clips');
});

/** Keeps hold of the app's database connections, so a test can cut them. */
const connections = (page: Page) =>
  page.addInitScript(() => {
    const open = IDBFactory.prototype.open;
    const made: IDBDatabase[] = [];
    Object.assign(window, { made });
    IDBFactory.prototype.open = function (name, version) {
      const request = open.call(this, name, version);
      if (version) request.addEventListener('success', () => made.push(request.result));
      return request;
    };
  });

test('saving goes on after the database connection has died', async ({ page }) => {
  await connections(page);
  await read(page);
  await record(page);
  await page.evaluate(() => (window as any).made.forEach((db: IDBDatabase) => db.close()));
  await record(page);
  await button(page, 'Stop').click();
  await expect(clips(page)).toHaveText('Clips (2)');
  await expect(meter(page)).not.toContainText(NOT_SAVED);
});

test('another tab changing the database is not held up, and saving goes on', async ({ page }) => {
  await read(page);
  await record(page);
  const deleted = await page.evaluate(
    () =>
      new Promise<string>((done) => {
        const request = indexedDB.deleteDatabase('voice-meter');
        request.onsuccess = () => done('deleted');
        request.onblocked = () => done('blocked');
      }),
  );
  expect(deleted).toBe('deleted');
  await record(page);
  await button(page, 'Stop').click();
  expect((await stored(page)).sound).toHaveLength(1);
});

test('leaving is questioned only while recording', async ({ page }) => {
  const asks = () => page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })));
  await read(page);
  expect(await asks()).toBe(false);
  await button(page, 'Record').click();
  await expect(finish(page)).toBeVisible();
  expect(await asks()).toBe(true);
  await page.waitForTimeout(600);
  await finish(page).click();
  await expect(button(page, 'Record')).toBeVisible();
  expect(await asks()).toBe(false);
});

/** `count` copies of the one stored clip, each a second older than the last. */
const multiply = (page: Page, count: number) =>
  page.evaluate(async (count) => {
    const db = await new Promise<IDBDatabase>((done) => {
      const request = indexedDB.open('voice-meter');
      request.onsuccess = () => done(request.result);
    });
    const first = (name: string) =>
      new Promise<any>((done) => {
        const request = db.transaction(name).objectStore(name).getAll();
        request.onsuccess = () => done(request.result[0]);
      });
    const [details, audio] = [await first('details'), await first('audio')];
    const tx = db.transaction(['details', 'audio'], 'readwrite');
    for (let i = 1; i < count; i++) {
      tx.objectStore('details').put({ ...details, id: `copy-${i}`, recordedAt: details.recordedAt - 1000 * i });
      tx.objectStore('audio').put({ ...audio, id: `copy-${i}` });
    }
    await new Promise((done) => (tx.oncomplete = done));
    db.close();
  }, count);

test('only the clips near the screen have their sound loaded', async ({ page }) => {
  await oneClip(page);
  await multiply(page, 40);
  await page.reload();
  await clips(page).click();
  await expect(items(page)).toHaveCount(40);
  const plays = dialog(page).getByRole('button', { name: 'Play', exact: true });
  const loaded = () => plays.evaluateAll((all) => all.filter((b) => !(b as HTMLButtonElement).disabled).length);
  await expect(plays.first()).toBeEnabled();
  await page.waitForTimeout(500);
  expect(await loaded()).toBeLessThanOrEqual(8);
  await expect(plays.last()).toBeDisabled();
  await items(page).last().scrollIntoViewIfNeeded();
  await expect(plays.last()).toBeEnabled();
  await expect(plays.first()).toBeDisabled();
  expect(await loaded()).toBeLessThanOrEqual(8);
  // Delete needs no sound. Pressed without scrolling there, so none gets loaded.
  await expect(plays.first()).toBeDisabled();
  page.once('dialog', (d) => void d.accept());
  await dialog(page).getByRole('button', { name: 'Delete', exact: true }).first().dispatchEvent('click');
  await expect(items(page)).toHaveCount(39);
  expect((await stored(page)).sound).toHaveLength(39);
});

test('a clip that cannot be built still leaves the mic and worker off', async ({ page }) => {
  await page.addInitScript(() => {
    const seen = { tracks: [] as MediaStreamTrack[], workers: 0 };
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
      }
      terminate(): void {
        seen.workers--;
        super.terminate();
      }
    };
    DataView.prototype.setInt16 = () => {
      throw new RangeError('no room');
    };
  });
  await read(page);
  await button(page, 'Record').click();
  await page.waitForTimeout(1500);
  await button(page, 'Stop').click();
  await expect(button(page, 'Start')).toBeVisible();
  await expect(meter(page)).toContainText(NOT_SAVED);
  expect(
    await page.evaluate(() => {
      const { tracks, workers } = (window as any).seen;
      return [tracks.filter((t: MediaStreamTrack) => t.readyState === 'live').length, workers];
    }),
  ).toEqual([0, 0]);
});

test('a list that cannot be read says so', async ({ page }) => {
  await page.addInitScript(() => {
    IDBFactory.prototype.open = () => {
      throw new DOMException('off', 'SecurityError');
    };
  });
  await page.goto('./');
  await expect(meter(page)).toContainText("Couldn't read your clips.");
});

test('a note that cannot be saved says so', async ({ page }) => {
  await oneClip(page);
  await clips(page).click();
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = () => {
      throw new DOMException('full', 'QuotaExceededError');
    };
  });
  await dialog(page).getByRole('textbox', { name: 'Note' }).fill('x');
  await expect(dialog(page)).toContainText("Couldn't save the note.");
});

test('a clip\'s controls are described by its date, and Delete leaves focus on Close', async ({ page }) => {
  await oneClip(page);
  await multiply(page, 2);
  await page.reload();
  await clips(page).click();
  const first = items(page).first();
  const date = (await first.getByRole('heading').textContent())!;
  for (const control of [...['Play', 'Save file', 'Delete'].map((n) => button(dialog(page), n).first()), first.getByRole('textbox')]) {
    await expect(control).toHaveAccessibleDescription(date);
  }
  page.once('dialog', (d) => void d.accept());
  await first.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(items(page)).toHaveCount(1);
  await expect(button(dialog(page), 'Close')).toBeFocused();
});

for (const [label, size] of [
  ['320 wide', { width: 320, height: 664 }],
  ['844x390', LANDSCAPE],
] as const) {
  test(`the longest word does not reach the replay buttons at ${label}`, async ({ page }) => {
    await page.setViewportSize(size);
    await oneClip(page);
    await clips(page).click();
    await button(dialog(page), 'Play').click();
    await button(page, 'Pause').click();
    const gap = await page.evaluate(() => {
      const headline = document.querySelector('.meter [aria-live]')!;
      headline.textContent = 'Androgynous';
      const range = document.createRange();
      range.selectNodeContents(headline);
      return document.querySelector('.controls')!.getBoundingClientRect().left - range.getBoundingClientRect().right;
    });
    expect(gap).toBeGreaterThanOrEqual(6);
  });
}

test('a notice does not make Pitch focus scroll at 320x664', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 664 });
  await read(page);
  await button(page, 'Pitch focus').click();
  await record(page, 600);
  await expect(meter(page)).toContainText(TOO_SHORT);
  const hidden = () => page.getByRole('main').evaluate((el) => el.scrollHeight - el.clientHeight);
  expect(await hidden()).toBeLessThanOrEqual(1);
  // The longest of the notices.
  await meter(page).getByRole('status').evaluate((el, text) => (el.textContent = text), NOT_SAVED);
  expect(await hidden()).toBeLessThanOrEqual(1);
});

// Scales unlike any the app has had, so that this holds after the live ones change.
const OTHER = {
  ...config,
  SCORE_POINTS: {
    pitch: [[100, 0], [150, 40], [180, 60], [260, 100]],
    resonance: [[1200, 0], [1500, 100]],
    intonation: [[0, 0], [2, 100]],
    weight: [[-40, 100], [-20, 0]],
  },
  SUB_RANGE_FROM_HZ: { baritone: 90, tenor: 110, alto: 130, soprano: 190 },
};

/** Puts a clip with these stored scales straight into the database, then loads the page afresh. */
async function plant(
  page: Page,
  stored: unknown,
  changed: { resonance?: number; weight?: number | null } = {},
  reading: object = { status: 'live', position: 80, zone: 'feminine', markers: { pitch: 80, resonance: 80 } },
): Promise<void> {
  const values = { pitch: 200, resonance: 1180, intonation: 3, weight: -23, ...changed };
  const frames = Array.from({ length: 80 }, (_, i) => ({ t: 0.025 * (i + 1), voiced: true, ...values }));
  const details = {
    id: 'planted',
    recordedAt: Date.UTC(2026, 0, 2, 12),
    seconds: 2,
    sampleRate: 48000,
    micSampleRate: 48000,
    note: '',
    zone: 'feminine',
    averages: values,
    about: '',
    frames,
    readings: frames.map(() => reading),
    config: stored,
  };
  await put(page, details);
}

/** Puts these details into the database, with silence for their sound, then loads the page afresh. */
async function put(page: Page, details: { id: string; seconds: number; sampleRate: number }): Promise<void> {
  const silence = new Float32Array(Math.round(details.seconds * details.sampleRate));
  const wav = [...new Uint8Array(encodeWav([silence], details.sampleRate))];
  await page.goto('./');
  await expect(button(page, 'Start')).toBeVisible();
  await page.evaluate(
    async ([details, wav]) => {
      const db = await new Promise<IDBDatabase>((done) => {
        const request = indexedDB.open('voice-meter', 1);
        request.onupgradeneeded = () =>
          ['details', 'audio'].forEach((name) => request.result.createObjectStore(name, { keyPath: 'id' }));
        request.onsuccess = () => done(request.result);
      });
      const tx = db.transaction(['details', 'audio'], 'readwrite');
      tx.objectStore('details').put(details);
      tx.objectStore('audio').put({ id: (details as { id: string }).id, wav: new Uint8Array(wav as number[]).buffer });
      await new Promise((done) => (tx.oncomplete = done));
      db.close();
    },
    [details, wav] as const,
  );
  await page.reload();
}

const EARLIER = 'Measured with an earlier version';
const chart = (page: Page, name: string) => page.getByRole('img', { name: new RegExp(`^${name} chart`) });
const replayed = (page: Page) => page.getByRole('region', { name: /^Clip from/ });

test('a clip recorded with other scales keeps its words, and says so', async ({ page }) => {
  await evenSaved(page);
  await plant(page, OTHER);
  await clips(page).click();
  await expect(items(page)).toContainText(EARLIER);
  await expect(items(page)).toContainText(/Pitch\s*200 Hz, soprano range/);
  await expect(items(page)).toContainText(/Size\s*1180 Hz, large/);
  await expect(items(page)).toContainText(/Intonation\s*3 semitones, melodic/);
  await expect(items(page)).toContainText(/Vocal weight \(estimate\)\s*-23 dB, heavy/);
  await button(dialog(page), 'Play').click();
  await expect(replayed(page)).toContainText(EARLIER);
  await expect(button(page, 'Play')).toBeVisible({ timeout: 8000 });
  await expect(chart(page, 'Pitch')).toHaveAccessibleName('Pitch chart: 200 Hz, soprano range');
  await expect(chart(page, 'Size')).toHaveAccessibleName('Size chart: 1180 Hz spacing, large');
  await expect(chart(page, 'Intonation')).toHaveAccessibleName('Intonation chart: 3 semitones, melodic');
  await expect(chart(page, 'Vocal weight')).toHaveAccessibleName('Vocal weight chart: -23 dB, heavy');
  // The live view keeps its own scales.
  await button(page, 'Start').click();
  await expect(word(page)).toHaveText('Feminine', { timeout: 5000 });
  await expect(meter(page)).not.toContainText(EARLIER);
  await expect(chart(page, 'Size')).toHaveAccessibleName(/small$/);
});

test('a clip recorded with the live scales says nothing about versions', async ({ page }) => {
  await plant(page, config);
  await clips(page).click();
  await expect(items(page)).toContainText(/Size\s*1180 Hz, small/);
  await expect(items(page)).not.toContainText(EARLIER);
  await button(dialog(page), 'Play').click();
  await expect(replayed(page)).toBeVisible();
  await expect(replayed(page)).not.toContainText(EARLIER);
});

for (const [how, broken] of [
  ['no', undefined],
  ['a broken', { SCORE_POINTS: { pitch: 'x' } }],
] as const) {
  test(`a clip with ${how} stored config still opens, replays and can be deleted`, async ({ page }) => {
    await evenSaved(page);
    await plant(page, broken);
    await clips(page).click();
    await expect(items(page)).toContainText(EARLIER);
    await expect(items(page)).toContainText(/Size\s*1180 Hz, small/);
    await button(dialog(page), 'Play').click();
    await expect(replayed(page)).toContainText(EARLIER);
    await expect(button(page, 'Play')).toBeVisible({ timeout: 8000 });
    await expect(chart(page, 'Size')).toHaveAccessibleName('Size chart: 1180 Hz spacing, small');
    await button(page, 'Close').click();
    await clips(page).click();
    page.once('dialog', (d) => void d.accept());
    await button(dialog(page), 'Delete').click();
    await expect(items(page)).toHaveCount(0);
    expect(await stored(page)).toEqual({ details: [], sound: [] });
  });
}

test('a clip replays in the Fullness view, placed by its own scales', async ({ page }) => {
  await plant(page, OTHER);
  await expect(button(page, 'Fullness')).toHaveAttribute('aria-pressed', 'true');
  await clips(page).click();
  await button(dialog(page), 'Play').click();
  await expect(button(page, 'Play')).toBeVisible({ timeout: 8000 });
  // Full by the clip's own scales; by the live ones it would be Overfull. Fem is the clip's own meter reading.
  await expect(page.getByRole('img', { name: /^Fullness map:/ })).toHaveAccessibleName('Fullness map: Full-fem');
  await expect(page.getByRole('region', { name: 'Fullness estimate' })).toContainText('Full-fem');
  // Right of the middle by its meter reading, and a little low by its own scales; the live ones put it at the top.
  const at = await heartAt(page, /^Fullness map:/);
  expect(at.across).toBeGreaterThan(0.6);
  expect(at.down).toBeGreaterThan(0.5);
  expect(at.down).toBeLessThan(0.7);
});

for (const [when, reading, expected] of [
  // Size 1092.5 and weight 7 are both score 50, andro on their own.
  ['takes fem from the meter, though size and weight are andro', undefined, 'Full-fem'],
  ['is no reading while the meter is waiting', { status: 'waiting', position: null, zone: null, markers: {} }, 'no reading'],
] as const) {
  test(`the word above the map ${when}`, async ({ page }) => {
    await plant(page, config, { resonance: 1092.5, weight: 7 }, reading);
    await clips(page).click();
    await button(dialog(page), 'Play').click();
    await expect(page.getByText('0:02 / 0:02')).toBeVisible({ timeout: 8000 });
    await expect(page.getByRole('img', { name: /^Fullness map:/ })).toHaveAccessibleName(`Fullness map: ${expected}`);
    await expect(page.getByRole('region', { name: 'Fullness estimate' }).locator('.title p')).toHaveText(expected);
  });
}

// Recorded by the build of commit 673d100, whose weight was a band balance: lower was lighter.
test('a real clip from an earlier version looks as it did, beside a new one', async ({ page }) => {
  await evenSaved(page);
  await put(page, JSON.parse(readFileSync(new URL('fixtures/clip-673d100.json', import.meta.url), 'utf8')));
  await clips(page).click();
  await expect(items(page)).toContainText(EARLIER);
  await expect(items(page)).toContainText(/Pitch\s*185 Hz, alto range/);
  await expect(items(page)).toContainText(/Size\s*1116 Hz, medium/);
  await expect(items(page)).toContainText(/Intonation\s*5 semitones, medium/);
  await expect(items(page)).toContainText(/Vocal weight \(estimate\)\s*-2 dB, heavy/);
  await button(dialog(page), 'Play').click();
  await expect(replayed(page)).toContainText(EARLIER);
  await expect(button(page, 'Play')).toBeVisible({ timeout: 8000 });
  await expect(chart(page, 'Pitch')).toHaveAccessibleName('Pitch chart: 171 Hz, androgynous');
  await expect(chart(page, 'Size')).toHaveAccessibleName('Size chart: 1116 Hz spacing, medium');
  await expect(chart(page, 'Intonation')).toHaveAccessibleName('Intonation chart: 5 semitones, medium');
  await expect(chart(page, 'Vocal weight')).toHaveAccessibleName('Vocal weight chart: -5 dB, heavy');
  // Its meter keeps the intonation dot it was shown with.
  await expect(page.getByRole('img', { name: /^Meter:/ })).toHaveAccessibleName(
    'Meter: Androgynous. Pitch Feminine, Size Androgynous, Intonation Masculine, Vocal weight Masculine',
  );
  await button(page, 'Close').click();
  await read(page);
  await expect(page.getByRole('img', { name: /^Meter:/ })).toHaveAccessibleName(/Pitch \w+, Size/);
  await expect(page.getByRole('img', { name: /^Meter:/ })).not.toHaveAccessibleName(/Intonation/);
  await expect(chart(page, 'Intonation')).toBeVisible();
  await record(page);
  await button(page, 'Stop').click();
  await clips(page).click();
  await expect(items(page)).toHaveCount(2);
  await expect(items(page).first()).not.toContainText(EARLIER);
  const [fresh] = await page.evaluate(
    () =>
      new Promise<any[]>((done) => {
        indexedDB.open('voice-meter').onsuccess = (event) => {
          const db = (event.target as IDBOpenDBRequest).result;
          const all = db.transaction('details').objectStore('details').getAll();
          all.onsuccess = () => done(all.result);
        };
      }),
  ).then((all) => all.sort((a, b) => b.recordedAt - a.recordedAt));
  expect(fresh.config.SCORE_POINTS).toEqual(config.SCORE_POINTS);
});

test('a clip with no weight reading lists, replays and saves it as none', async ({ page }) => {
  await evenSaved(page);
  await plant(page, config, { weight: null });
  await clips(page).click();
  await expect(items(page)).toContainText(/Vocal weight \(estimate\)\s*no reading/);
  const files = await downloads(page, () => button(dialog(page), 'Save file').click());
  const json = JSON.parse(readFileSync(await files.find((f) => f.suggestedFilename().endsWith('.json'))!.path(), 'utf8'));
  expect(json.averages.weight).toBeNull();
  expect(json.frames[0].weight).toBeNull();
  await button(dialog(page), 'Play').click();
  await expect(button(page, 'Play')).toBeVisible({ timeout: 8000 });
  await expect(chart(page, 'Vocal weight')).toHaveAccessibleName('Vocal weight chart: no reading');
});
