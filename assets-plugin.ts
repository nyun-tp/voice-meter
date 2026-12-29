// `npm run dev` only: the app's clips as files in assets/, which git ignores. These are voice recordings.
import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join, resolve } from 'node:path';
import type { Plugin } from 'vite';

const NAME = /^\/(voice-clip-\d{4}-\d{2}-\d{2}-\d{6})(\.wav|\.json)?$/;
const HOME = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
// A minute of 16-bit mono at 192 kHz, and a generous allowance for a minute of readings.
const MOST = { '.wav': 44 + 60 * 192_000 * 2, '.json': 5_000_000 };

const isFile = (path: string) => lstatSync(path, { throwIfNoEntry: false })?.isFile() ?? false;

function recordedAt(json: string | Buffer): unknown {
  try {
    return JSON.parse(String(json)).recordedAt;
  } catch {
    return undefined;
  }
}

/** The path, less its extension, that holds the clip recorded at `at`, or else the first free one. */
function slot(folder: string, name: string, at: string): { path: string; held: boolean } {
  // Names go by the second, so a second clip in that second gets -2. The .json says whose a pair is.
  for (let n = 1; ; n++) {
    const path = join(folder, n === 1 ? name : `${name}-${n}`);
    if (isFile(`${path}.json`) && recordedAt(readFileSync(`${path}.json`)) === at) return { path, held: true };
    const taken = ['.json', '.wav'].some((end) => lstatSync(path + end, { throwIfNoEntry: false }));
    if (!taken) return { path, held: false };
  }
}

/** The body, or null when it is larger than `most`. */
async function read(request: IncomingMessage, most: number): Promise<Buffer | null> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of request) {
    size += part.length;
    if (size <= most) parts.push(part);
  }
  return size <= most ? Buffer.concat(parts) : null;
}

/** PUT saves one file, DELETE drops a clip's two, POST asks whether both are there. */
async function handle(root: string, scheme: string, request: IncomingMessage, response: ServerResponse): Promise<number> {
  const { method, headers } = request;
  // Another website can send neither our Origin nor, without a preflight, the header.
  const at = headers['x-clip-at'];
  const host = headers.host ?? '';
  if (!HOME.test(host) || headers.origin !== `${scheme}://${host}` || typeof at !== 'string' || !at) return 403;
  const [, name, end] = NAME.exec(request.url ?? '') ?? [];
  if (!name || (method === 'PUT') !== !!end) return 400;

  let body: Buffer | null = null;
  if (method === 'PUT') {
    body = await read(request, MOST[end as keyof typeof MOST]);
    if (!body) return 413;
    if (end === '.json' && recordedAt(body) !== at) return 400;
  }

  // No awaits from here, so two requests cannot take the same slot.
  const folder = resolve(root, 'assets');
  mkdirSync(folder, { recursive: true });
  if (!lstatSync(folder).isDirectory()) return 500; // a symlink could lead anywhere
  const { path, held } = slot(folder, name, at);
  if (method === 'POST') return held && isFile(`${path}.wav`) ? 204 : 200; // 200: not all there; a 404 would fill the console
  if (method === 'DELETE') {
    // The .json last: while it is there, a half-done delete can be tried again.
    if (held) for (const each of ['.wav', '.json']) rmSync(path + each, { force: true });
    return 204;
  }
  if (method !== 'PUT') return 405;
  if (end === '.wav' && !held) return 409; // the .json claims the name first
  const temporary = join(folder, `.${randomUUID()}.tmp`);
  try {
    writeFileSync(temporary, body!, { flag: 'wx' });
    renameSync(temporary, path + end); // replaces a link, never follows it
  } finally {
    rmSync(temporary, { force: true });
  }
  return 204;
}

export const saveClips: Plugin = {
  name: 'save-clips',
  apply: (_, { command, mode, isPreview }) => command === 'serve' && mode !== 'test' && !isPreview,
  // Off unless only this computer can reach the server: a phone would be sending its voice over the network.
  config: ({ server }, { mode }) => ({
    define: {
      'import.meta.env.SAVE_TO_ASSETS': JSON.stringify(
        mode !== 'phone' && [undefined, false, 'localhost', '127.0.0.1', '::1'].includes(server?.host) ? '1' : '',
      ),
    },
  }),
  configureServer({ config, middlewares }) {
    if (!config.define?.['import.meta.env.SAVE_TO_ASSETS']?.includes('1')) return;
    const scheme = config.server.https ? 'https' : 'http';
    middlewares.use(`${config.base}__assets`, (request, response) => {
      handle(config.root, scheme, request, response)
        .catch(() => 500)
        .then((status) => response.writeHead(status).end());
    });
  },
};
