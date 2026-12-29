// The app on a dev server saves its clips. It runs from a temporary copy, so the files land there.
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { createServer, type ViteDevServer } from 'vite';
import { PRESS_DEBOUNCE_MS } from '../src/config';
import { button, expected, read, test } from './page';

let root: string;
let server: ViteDevServer;
let url: string;

test.beforeAll(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'assets-e2e-')));
  for (const each of ['index.html', 'package.json', 'tsconfig.json', 'vite.config.ts', 'assets-plugin.ts', 'src', 'public']) {
    cpSync(resolve(each), join(root, each), { recursive: true });
  }
  symlinkSync(resolve('node_modules'), join(root, 'node_modules'));
  server = await createServer({
    root,
    configFile: join(root, 'vite.config.ts'),
    cacheDir: join(root, '.vite'),
    logLevel: 'silent',
    server: { port: 0, fs: { allow: [root, realpathSync('node_modules')] } },
  });
  await server.listen();
  url = `http://localhost:${(server.httpServer!.address() as AddressInfo).port}/voice-meter/`;
});

test.afterAll(async () => {
  await server?.close();
  rmSync(root, { recursive: true, force: true });
});

test.use({ baseURL: async ({}, use) => use(url) });

const held = () => (existsSync(join(root, 'assets')) ? readdirSync(join(root, 'assets')).filter((f) => f !== '.gitignore').sort() : []);
const note = () => {
  const file = held().find((f) => f.endsWith('.json'));
  return file && JSON.parse(readFileSync(join(root, 'assets', file), 'utf8')).note;
};

async function record(page: Page): Promise<void> {
  await read(page);
  await button(page, 'Record').click();
  await page.waitForTimeout(1600);
  await page.getByRole('button', { name: /^Finish/ }).click();
  await page.waitForTimeout(PRESS_DEBOUNCE_MS + 50);
}

test('a clip is saved, follows its note, comes back if missing, and is deleted with the clip', async ({ page }) => {
  await record(page);
  await expect.poll(held).toEqual([expect.stringMatching(/^voice-clip-[\d-]+\.json$/), expect.stringMatching(/^voice-clip-[\d-]+\.wav$/)]);
  await button(page, 'Stop').click();
  await page.getByRole('button', { name: 'Clips (1)' }).click();
  await page.getByRole('dialog').getByRole('textbox').fill('kept');
  await expect.poll(note).toBe('kept');

  rmSync(join(root, 'assets'), { recursive: true });
  const asked: string[] = [];
  page.on('request', (request) => void (request.url().includes('__assets') && asked.push(request.method())));
  await page.reload();
  await expect.poll(held).toHaveLength(2);
  await expect.poll(note).toBe('kept');
  await page.waitForTimeout(500);
  expect(asked.filter((method) => method === 'POST')).toHaveLength(1); // caught up once, though StrictMode runs it twice

  page.on('dialog', (asked) => void asked.accept());
  await page.getByRole('button', { name: 'Clips (1)' }).click();
  await button(page.getByRole('dialog'), 'Delete').click();
  await expect.poll(held).toEqual([]);
});

test('a failed save says so and keeps the clip', async ({ page, errors }) => {
  rmSync(join(root, 'assets'), { recursive: true, force: true });
  writeFileSync(join(root, 'assets'), 'a file where the folder goes');
  await record(page);
  await expect(page.getByText("Couldn't save this clip to the assets folder.")).toBeVisible();
  await button(page, 'Stop').click();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Clips (1)' })).toBeVisible();
  await expect(page.getByText("Couldn't save this clip to the assets folder.")).toBeVisible();
  expected(errors, /500|Failed to load resource/);
});

test('a delete with the server gone names the files to remove', async ({ page, errors }) => {
  rmSync(join(root, 'assets'), { recursive: true, force: true });
  await record(page);
  await expect.poll(held).toHaveLength(2);
  const name = held()[0].replace('.json', '');
  await button(page, 'Stop').click();
  await page.route('**/__assets/**', (route) => route.abort('connectionrefused'));
  page.on('dialog', (asked) => void asked.accept());
  await page.getByRole('button', { name: 'Clips (1)' }).click();
  await button(page.getByRole('dialog'), 'Delete').click();
  await expect(page.getByText(`Couldn't delete this clip's files from the assets folder. Remove ${name} by hand.`)).toBeVisible();
  expected(errors, /ERR_CONNECTION_REFUSED/);
});

test('the production build holds none of this', () => {
  // dist/ was just built for the preview server the other specs use.
  const built = readdirSync('dist', { recursive: true, encoding: 'utf8' });
  expect(built.filter((f) => f.includes('voice-clip'))).toEqual([]);
  for (const file of built.filter((f) => /\.(js|html)$/.test(f))) {
    expect(readFileSync(join('dist', file), 'utf8')).not.toMatch(/__assets|x-clip-at|assets folder|SAVE_TO_ASSETS/);
  }
});
