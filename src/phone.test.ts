// What the phone server hands to others on the network.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { get } from 'node:https';
import type { AddressInfo } from 'node:net';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));
const PRIVATE = ['docs/notes.md', '.superpowers/state.md', 'clip.wav', 'voice-clip-2026-01-01-000000.json'];
let server: ViteDevServer;
let folder: string;

const status = (path: string): Promise<number> =>
  new Promise((done, fail) => {
    const { port } = server.httpServer!.address() as AddressInfo;
    get({ host: '127.0.0.1', port, path: `/voice-meter/${path}`, rejectUnauthorized: false }, (response) => {
      response.resume();
      done(response.statusCode!);
    }).on('error', fail);
  });

beforeAll(async () => {
  // A folder of its own, so no real file is written over.
  folder = mkdtempSync(join(root, '.phone-test-'));
  for (const file of PRIVATE) {
    mkdirSync(join(folder, file, '..'), { recursive: true });
    writeFileSync(join(folder, file), 'private');
  }
  server = await createServer({ root, mode: 'phone', logLevel: 'silent', server: { host: '127.0.0.1', port: 5299 } });
  await server.listen();
}, 30_000);

afterAll(async () => {
  await server?.close();
  rmSync(folder, { recursive: true, force: true });
});

describe('npm run phone', () => {
  it.each(PRIVATE)('refuses %s', async (file) => {
    expect(await status(`${basename(folder)}/${file}`)).toBe(403);
  });

  it.each(['', 'src/main.tsx', 'capture-worklet.js', 'src/ui/App.tsx', 'src/analysis/worker.ts'])('serves /%s', async (file) => {
    expect(await status(file)).toBe(200);
  });
});
