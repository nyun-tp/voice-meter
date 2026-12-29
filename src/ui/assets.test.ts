// The dev server's copy of each clip in assets/, run against a real server in a temporary folder.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { request as secureRequest } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer, type InlineConfig, type ViteDevServer } from 'vite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Clip, ClipDetails } from '../clips/recording';
import { getClip, listClips, loadWav } from '../clips/store';
import { catchUp, noteToAssets, removeFromAssets, saveToAssets } from './assets';

vi.mock('../clips/store', () => ({ getClip: vi.fn(), listClips: vi.fn(), loadWav: vi.fn() }));

const CONFIG = fileURLToPath(new URL('../../vite.config.ts', import.meta.url));
const AT = new Date(2026, 0, 2, 3, 4, 5, 6).getTime();
const NAME = 'voice-clip-2026-01-02-030405';
const ISO = new Date(AT).toISOString();
const realFetch = fetch;

let root: string;
let server: ViteDevServer | undefined;
let origin: string;
let address: string; // what the server listens on
let sent: string[]; // "METHOD file" of every request the client made

const assets = (...path: string[]) => join(root, 'assets', ...path);
const held = () => (existsSync(assets()) ? readdirSync(assets()).filter((f) => f !== '.gitignore').sort() : []);
const json = (file = `${NAME}.json`) => JSON.parse(readFileSync(assets(file), 'utf8'));

const details = (over: Partial<ClipDetails> = {}): ClipDetails =>
  ({ id: 'a', recordedAt: AT, seconds: 1, note: '', frames: [], ...over }) as ClipDetails;
const clip = (over: Partial<ClipDetails> = {}, byte = 1): Clip => ({ details: details(over), wav: new Uint8Array([byte, 2, 3]).buffer });

async function start(config: InlineConfig = {}): Promise<void> {
  server = await createServer({ root, configFile: CONFIG, logLevel: 'silent', ...config, server: { port: 0, ...config.server } });
  await server.listen();
  const { port } = server.httpServer!.address() as AddressInfo;
  address = config.server?.host === '127.0.0.1' ? '127.0.0.1' : 'localhost';
  origin = `http://localhost:${port}`;
}

/** A request with any headers at all, as `fetch` will not send a made-up Host. */
function raw(method: string, file: string, headers: Record<string, string> = {}, body: string | Buffer = ''): Promise<number> {
  const { port, host, protocol } = new URL(origin);
  return new Promise((done, fail) => {
    const sending = (protocol === 'https:' ? secureRequest : request)(
      {
        host: address, port, method, path: `/voice-meter/${file}`, rejectUnauthorized: false,
        headers: { host, origin, 'x-clip-at': ISO, ...headers },
      },
      (response) => {
        response.resume();
        done(response.statusCode!);
      },
    );
    sending.on('error', fail).end(body);
  });
}
const put = (file: string, headers?: Record<string, string>, body: string | Buffer = JSON.stringify({ recordedAt: ISO })) =>
  raw('PUT', `__assets/${file}`, headers, body);

beforeEach(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'assets-test-')));
  sent = [];
  vi.stubEnv('SAVE_TO_ASSETS', '1');
  vi.stubEnv('BASE_URL', '/voice-meter/');
  // What a browser does with the app's relative addresses.
  vi.stubGlobal('fetch', (path: string, init: RequestInit) => {
    sent.push(`${init.method} ${path.split('__assets/')[1]}`);
    return realFetch(origin + path, { ...init, headers: { ...(init.headers as Record<string, string>), origin } });
  });
  vi.mocked(listClips).mockReset();
  vi.mocked(loadWav).mockReset();
  vi.mocked(getClip).mockReset().mockImplementation(async (id) => details({ id })); // still there
});

afterEach(async () => {
  await server?.close();
  server = undefined;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(root, { recursive: true, force: true });
});

describe('the dev server', () => {
  beforeEach(() => start());

  it('saves a recording as the two files Save file makes', async () => {
    await saveToAssets(clip({ note: 'hi' }));
    expect(held()).toEqual([`${NAME}.json`, `${NAME}.wav`]);
    expect([...readFileSync(assets(`${NAME}.wav`))]).toEqual([1, 2, 3]);
    expect(json()).toEqual({ recordedAt: ISO, seconds: 1, note: 'hi', frames: [] });
  });

  it('rewrites the numbers when the note changes', async () => {
    await saveToAssets(clip());
    await noteToAssets(details({ note: 'new' }));
    expect(json().note).toBe('new');
    expect(held()).toHaveLength(2);
  });

  it('deletes both files', async () => {
    await saveToAssets(clip());
    await removeFromAssets(details());
    expect(held()).toEqual([]);
  });

  it('keeps two clips of the same second apart, and deletes only the one asked for', async () => {
    await saveToAssets(clip({}, 1));
    await saveToAssets(clip({ id: 'b', recordedAt: AT + 1 }, 9));
    expect(held()).toEqual([`${NAME}-2.json`, `${NAME}-2.wav`, `${NAME}.json`, `${NAME}.wav`]);
    expect(readFileSync(assets(`${NAME}.wav`))[0]).toBe(1);
    expect(readFileSync(assets(`${NAME}-2.wav`))[0]).toBe(9);
    await removeFromAssets(details());
    expect(held()).toEqual([`${NAME}-2.json`, `${NAME}-2.wav`]);
  });

  it('keeps its files out of git without the repo ignoring the folder', async () => {
    execFileSync('git', ['init', '-q'], { cwd: root });
    await saveToAssets(clip());
    expect(execFileSync('git', ['add', '-n', '-A'], { cwd: root, encoding: 'utf8' })).not.toContain('assets/');
  });

  it('leaves a .gitignore that is already in assets', async () => {
    mkdirSync(assets());
    writeFileSync(assets('.gitignore'), 'mine');
    await saveToAssets(clip());
    expect(readFileSync(assets('.gitignore'), 'utf8')).toBe('mine');
  });

  // As left by a time zone change, which changes the name the clip would get now.
  const rename = (from: string, to: string) => {
    for (const end of ['.json', '.wav']) renameSync(assets(from + end), assets(to + end));
  };

  it('finds a clip saved under another name, and does not copy it again', async () => {
    await saveToAssets(clip());
    const other = 'voice-clip-2026-01-01-220405';
    rename(NAME, other);
    vi.mocked(listClips).mockResolvedValue([details()]);
    vi.mocked(getClip).mockResolvedValue(details());
    await catchUp();
    expect(held()).toEqual([`${other}.json`, `${other}.wav`]);
    await noteToAssets(details({ note: 'new' }));
    expect(json(`${other}.json`).note).toBe('new');
    expect(held()).toHaveLength(2);
    await removeFromAssets(details());
    expect(held()).toEqual([]);
  });

  it('deletes the second clip of a second after the first is gone', async () => {
    await saveToAssets(clip());
    await saveToAssets(clip({ id: 'b', recordedAt: AT + 1 }, 9));
    await removeFromAssets(details());
    await removeFromAssets(details({ id: 'b', recordedAt: AT + 1 }));
    expect(held()).toEqual([]);
  });

  it('deletes every copy of a clip', async () => {
    await saveToAssets(clip());
    for (const end of ['.json', '.wav']) copyFileSync(assets(NAME + end), assets(`voice-clip-2026-01-01-220405${end}`));
    await removeFromAssets(details());
    expect(held()).toEqual([]);
  });

  it('takes a .wav only after its .json', async () => {
    expect(await put(`${NAME}.wav`, {}, 'sound')).toBe(409);
    expect(held()).toEqual([]);
  });

  it('refuses a .json recorded at another time than the request says', async () => {
    expect(await put(`${NAME}.json`, {}, JSON.stringify({ recordedAt: new Date(AT + 1).toISOString() }))).toBe(400);
    expect(held()).toEqual([]);
  });

  it('writes through a temporary file, replacing the old one instead of writing into it', async () => {
    await saveToAssets(clip());
    const other = join(root, 'other-name');
    linkSync(assets(`${NAME}.wav`), other); // the same file under a second name
    await saveToAssets(clip({}, 9));
    expect(readFileSync(assets(`${NAME}.wav`))[0]).toBe(9);
    expect(readFileSync(other)[0]).toBe(1);
    expect(held()).toEqual([`${NAME}.json`, `${NAME}.wav`]); // and no temporary file stays
  });

  it('deletes the .json last, so that a half-done delete can be tried again', async () => {
    await saveToAssets(clip());
    rmSync(assets(`${NAME}.wav`));
    mkdirSync(assets(`${NAME}.wav`)); // a .wav that cannot be removed
    await expect(removeFromAssets(details())).rejects.toThrow();
    expect(held()).toContain(`${NAME}.json`);
  });

  it('refuses other websites', async () => {
    await saveToAssets(clip());
    const { port } = new URL(origin);
    for (const headers of <Record<string, string>[]>[
      { origin: 'http://example.com' },
      { origin: 'http://localhost:1' }, // another app on this computer
      { origin: 'null' },
      { origin: '' },
      { host: `example.com:${port}`, origin: `http://example.com:${port}` }, // a name pointed at this computer
      { 'x-clip-at': '' },
    ]) {
      // 403 from here, or refused earlier by Vite's own host check.
      expect(await put(`${NAME}.json`, headers, '{"recordedAt":"x"}'), JSON.stringify(headers)).toBeGreaterThanOrEqual(400);
      expect(await raw('DELETE', `__assets/${NAME}`, headers), JSON.stringify(headers)).toBeGreaterThanOrEqual(400);
    }
    expect(held()).toEqual([`${NAME}.json`, `${NAME}.wav`]);
    expect(json().note).toBe('');
  });

  it.each([
    'notes.txt',
    `${NAME}.txt`,
    `${NAME}-2.json`,
    `${NAME}.json.exe`,
    `..%2F${NAME}.json`,
    `../${NAME}.json`,
    `sub/${NAME}.json`,
    'voice-clip-2026-1-2-030405.json',
  ])('refuses the name %s', async (file) => {
    expect(await put(file)).toBeGreaterThanOrEqual(400);
    expect(held()).toEqual([]);
    expect(readdirSync(root).filter((f) => f.startsWith('voice-clip'))).toEqual([]);
  });

  it('refuses a body too large for a clip', async () => {
    expect(await put(`${NAME}.json`, {}, Buffer.alloc(6_000_000, 32))).toBe(413);
    expect(await put(`${NAME}.json`)).toBe(204);
    expect(await put(`${NAME}.wav`, {}, Buffer.alloc(23_040_045))).toBe(413);
    expect(await put(`${NAME}.wav`, {}, Buffer.alloc(23_040_044))).toBe(204); // 60 s at 192 kHz
    expect(held()).toEqual([`${NAME}.json`, `${NAME}.wav`]);
  });

  it('does not follow a symlink out of assets', async () => {
    const outside = join(root, 'outside');
    writeFileSync(outside, 'mine');
    mkdirSync(assets());
    symlinkSync(outside, assets(`${NAME}.wav`));
    symlinkSync(outside, assets(`${NAME}.json`));
    await saveToAssets(clip());
    await removeFromAssets(details());
    expect(readFileSync(outside, 'utf8')).toBe('mine');
  });

  it('writes nothing when assets itself is a symlink', async () => {
    mkdirSync(join(root, 'elsewhere'));
    symlinkSync(join(root, 'elsewhere'), assets());
    await expect(saveToAssets(clip())).rejects.toThrow();
    expect(readdirSync(join(root, 'elsewhere'))).toEqual([]);
  });

  it('does not hand the files back', async () => {
    await saveToAssets(clip());
    for (const file of [`assets/${NAME}.json`, `assets/${NAME}.wav`, `assets/${NAME}.json?raw`, `@fs${assets(`${NAME}.wav`)}`]) {
      expect(await raw('GET', file), file).toBe(403);
    }
  });

  it('saves on load what is missing, one at a time, and no sound twice', async () => {
    const old = details({ id: 'old', recordedAt: AT - 60_000 });
    await saveToAssets(clip());
    vi.mocked(listClips).mockResolvedValue([details(), old]);
    vi.mocked(getClip).mockImplementation(async (id) => (id === 'old' ? old : details()));
    let loading = 0;
    let most = 0;
    vi.mocked(loadWav).mockImplementation(async () => {
      most = Math.max(most, ++loading);
      await new Promise((done) => setTimeout(done, 5));
      loading--;
      return new ArrayBuffer(4);
    });
    const sounds = () => sent.filter((s) => s.startsWith('PUT') && s.endsWith('.wav'));
    sent = [];
    await catchUp();
    expect(vi.mocked(loadWav).mock.calls).toEqual([['old']]);
    expect(sounds()).toHaveLength(1);
    expect(held()).toHaveLength(4);
    rmSync(assets(`${NAME}.wav`));
    await catchUp();
    expect(held()).toHaveLength(4);
    expect(most).toBe(1);
    sent = [];
    await catchUp();
    expect(sounds()).toEqual([]);
    expect(vi.mocked(loadWav)).toHaveBeenCalledTimes(2);
  });

  it('writes on load a note changed while the server was stopped', async () => {
    await saveToAssets(clip());
    vi.mocked(listClips).mockResolvedValue([details({ note: 'later' })]);
    vi.mocked(getClip).mockResolvedValue(details({ note: 'later' }));
    await catchUp();
    expect(json().note).toBe('later');
    expect(loadWav).not.toHaveBeenCalled();
  });

  it('reads the list once, then each clip by its id', async () => {
    const two = [details(), details({ id: 'b', recordedAt: AT + 1 })];
    vi.mocked(listClips).mockResolvedValue(two);
    vi.mocked(getClip).mockImplementation(async (id) => two.find((c) => c.id === id));
    vi.mocked(loadWav).mockResolvedValue(new ArrayBuffer(4));
    await catchUp();
    expect(listClips).toHaveBeenCalledTimes(1);
    expect(held()).toHaveLength(4);
  });

  // Another tab deletes the clip, and its DELETE arrives before the files are all written.
  it.each<[string, () => Promise<void>, boolean]>([
    ['catch-up', catchUp, false],
    ['catch-up of a saved clip', catchUp, true],
    ['a recording', () => saveToAssets(clip()), false],
    ['a note', () => noteToAssets(details({ note: 'new' })), true],
  ])('leaves no files of a clip deleted during %s', async (_, work, saved) => {
    if (saved) await saveToAssets(clip());
    vi.mocked(listClips).mockResolvedValue([details()]);
    vi.mocked(loadWav).mockResolvedValue(new ArrayBuffer(4));
    let gone = false;
    vi.mocked(getClip).mockImplementation(async () => (gone ? undefined : details()));
    const send = fetch;
    vi.stubGlobal('fetch', (path: string, init: RequestInit) => {
      if (init.method === 'PUT') gone = true; // after the check, before the write
      return send(path, init);
    });
    await work();
    expect(sent.some((s) => s.startsWith('PUT'))).toBe(true);
    expect(held()).toEqual([]);
  });

  it('says nothing went wrong when the delete lands between the two files', async () => {
    vi.mocked(getClip).mockResolvedValue(undefined);
    const send = fetch;
    vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
      if (path.endsWith('.wav')) rmSync(assets(`${NAME}.json`)); // the other tab's DELETE
      return send(path, init);
    });
    await saveToAssets(clip());
    expect(held()).toEqual([]);
  });

  it('does not bring back a clip deleted while catching up', async () => {
    vi.mocked(listClips).mockResolvedValue([details()]);
    vi.mocked(getClip).mockResolvedValue(undefined); // gone by its turn
    await catchUp();
    expect(held()).toEqual([]);
  });
});

it.each<[string, InlineConfig]>([
  ['phone mode', { mode: 'phone', server: { host: '127.0.0.1' } }],
  ['a server open to the network', { server: { host: true } }],
  ['a server started with --host 0.0.0.0', { server: { host: '0.0.0.0' } }],
])('is off in %s', async (_, config) => {
  await start(config);
  if (config.mode === 'phone') origin = origin.replace('http:', 'https:');
  expect(server!.config.define?.['import.meta.env.SAVE_TO_ASSETS']).toBe('""');
  expect(await put(`${NAME}.json`)).toBe(404);
  expect(existsSync(assets())).toBe(false);
});

it('sends nothing when off', async () => {
  vi.stubEnv('SAVE_TO_ASSETS', '');
  vi.mocked(listClips).mockResolvedValue([details()]);
  await saveToAssets(clip());
  await noteToAssets(details());
  await removeFromAssets(details());
  await catchUp();
  expect(sent).toEqual([]);
});
