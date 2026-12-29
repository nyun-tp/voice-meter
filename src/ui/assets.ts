// On a dev server only this computer can reach: each clip is also kept as files in assets/. See assets-plugin.ts.
import type { Clip, ClipDetails } from '../clips/recording';
import { getClip, listClips, loadWav } from '../clips/store';
import { files } from './save';

export const ASSETS_NOT_SAVED = "Couldn't save this clip to the assets folder.";

// Each use is written out, so the build sees `DEV` is false and drops what follows it.
let last: Promise<unknown> = Promise.resolve();

/** One at a time, in the order asked, so a delete is never overtaken by a save. */
function inTurn(work: () => Promise<void>): Promise<void> {
  const next = last.then(work);
  last = next.catch(() => {});
  return next;
}

const wavAndJson = (clip: ClipDetails, sound: Blob = new Blob()) => files(clip, sound);
const baseName = (clip: ClipDetails) => wavAndJson(clip)[0].name.replace('.wav', '');

/** The files stay, so say which they are. */
export const notDeleted = (clip: ClipDetails): string =>
  `Couldn't delete this clip's files from the assets folder. Remove ${baseName(clip)} by hand.`;

async function send(method: string, file: string, clip: ClipDetails, body?: Blob): Promise<number> {
  const response = await fetch(`${import.meta.env.BASE_URL}__assets/${file}`, {
    method,
    body,
    headers: { 'x-clip-at': new Date(clip.recordedAt).toISOString() },
  });
  if (!response.ok) throw new Error(`${method} ${file}: ${response.status}`);
  return response.status;
}

async function putJson(clip: ClipDetails): Promise<void> {
  const json = wavAndJson(clip)[1];
  await send('PUT', json.name, clip, json);
}

async function put(clip: ClipDetails, sound: Blob): Promise<void> {
  await putJson(clip); // first: it claims the name
  const wav = wavAndJson(clip, sound)[0];
  await send('PUT', wav.name, clip, wav);
}

/** Runs `write`. Another tab may delete the clip meanwhile, its DELETE arriving first: then the files go. */
async function unlessDeleted(clip: ClipDetails, write: () => Promise<void>): Promise<void> {
  const failed = await write().then(() => undefined, (error: Error) => error);
  if (!(await getClip(clip.id))) await send('DELETE', baseName(clip), clip);
  else if (failed) throw failed;
}

export function saveToAssets({ details, wav }: Clip): Promise<void> {
  if (!import.meta.env.DEV || !import.meta.env.SAVE_TO_ASSETS) return Promise.resolve();
  return inTurn(() => unlessDeleted(details, () => put(details, new Blob([wav]))));
}

export function noteToAssets(clip: ClipDetails): Promise<void> {
  if (!import.meta.env.DEV || !import.meta.env.SAVE_TO_ASSETS) return Promise.resolve();
  return inTurn(() => unlessDeleted(clip, () => putJson(clip)));
}

export function removeFromAssets(clip: ClipDetails): Promise<void> {
  if (!import.meta.env.DEV || !import.meta.env.SAVE_TO_ASSETS) return Promise.resolve();
  return inTurn(async () => void (await send('DELETE', baseName(clip), clip)));
}

/** Saves the stored clips whose files are missing, and rewrites the rest's .json. Throws if any could not be. */
export async function catchUp(): Promise<void> {
  if (!import.meta.env.DEV || !import.meta.env.SAVE_TO_ASSETS) return;
  let failed: unknown;
  for (const { id } of await listClips()) {
    await inTurn(async () => {
      // Read again in turn: it may have been deleted or given a new note since.
      const clip = await getClip(id);
      if (!clip) return;
      const saved = (await send('POST', baseName(clip), clip)) === 204;
      // A saved clip's note may have changed while the server was stopped. One clip's sound in memory at a time.
      await unlessDeleted(clip, async () => (saved ? putJson(clip) : put(clip, new Blob([await loadWav(id)]))));
    }).catch((error) => (failed = error));
  }
  if (failed) throw failed;
}
