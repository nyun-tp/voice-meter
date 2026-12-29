// On a dev server only this computer can reach: each clip is also kept as files in assets/. See assets-plugin.ts.
import type { Clip, ClipDetails } from '../clips/recording';
import { listClips, loadWav } from '../clips/store';
import { files } from './save';

export const ASSETS_NOT_SAVED = "Couldn't save this clip to the assets folder.";
export const ASSETS_NOT_DELETED = "Couldn't delete this clip's files from the assets folder.";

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

async function send(method: string, file: string, clip: ClipDetails, body?: Blob): Promise<number> {
  const response = await fetch(`${import.meta.env.BASE_URL}__assets/${file}`, {
    method,
    body,
    headers: { 'x-clip-at': new Date(clip.recordedAt).toISOString() },
  });
  if (!response.ok) throw new Error(`${method} ${file}: ${response.status}`);
  return response.status;
}

async function put(clip: ClipDetails, sound: Blob): Promise<void> {
  const [wav, json] = wavAndJson(clip, sound);
  await send('PUT', json.name, clip, json); // first: it claims the name
  await send('PUT', wav.name, clip, wav);
}

export function saveToAssets({ details, wav }: Clip): Promise<void> {
  if (!import.meta.env.DEV || !import.meta.env.SAVE_TO_ASSETS) return Promise.resolve();
  return inTurn(() => put(details, new Blob([wav])));
}

export function noteToAssets(clip: ClipDetails): Promise<void> {
  if (!import.meta.env.DEV || !import.meta.env.SAVE_TO_ASSETS) return Promise.resolve();
  return inTurn(async () => {
    const json = wavAndJson(clip)[1];
    await send('PUT', json.name, clip, json);
  });
}

export function removeFromAssets(clip: ClipDetails): Promise<void> {
  if (!import.meta.env.DEV || !import.meta.env.SAVE_TO_ASSETS) return Promise.resolve();
  return inTurn(async () => void (await send('DELETE', baseName(clip), clip)));
}

/** Saves the stored clips whose files are missing. Throws if any could not be. */
export async function catchUp(): Promise<void> {
  if (!import.meta.env.DEV || !import.meta.env.SAVE_TO_ASSETS) return;
  let failed: unknown;
  for (const { id } of await listClips()) {
    await inTurn(async () => {
      // Read again in turn: it may have been deleted or given a new note since.
      const clip = (await listClips()).find((c) => c.id === id);
      if (!clip || (await send('POST', baseName(clip), clip)) === 204) return; // saved already
      await put(clip, new Blob([await loadWav(id)])); // one clip's sound in memory at a time
    }).catch((error) => (failed = error));
  }
  if (failed) throw failed;
}
