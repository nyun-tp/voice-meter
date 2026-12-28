// Clips in this browser's IndexedDB. Sound has its own store, so that listing clips never loads it.
import type { Clip, ClipDetails } from './recording';

const DATABASE = 'voice-meter';
const STORES = ['details', 'audio'];

let opening: Promise<IDBDatabase> | undefined;

function open(): Promise<IDBDatabase> {
  if (opening) return opening;
  opening = new Promise((done, fail) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => STORES.forEach((name) => request.result.createObjectStore(name, { keyPath: 'id' }));
    request.onsuccess = () => done(request.result);
    request.onerror = () => fail(request.error);
  });
  // A failure is not remembered: the next call tries again.
  opening.catch(() => (opening = undefined));
  return opening;
}

/** Runs `work` in one transaction and resolves with its request's result once that has committed. */
async function transact<T>(
  stores: string[],
  mode: IDBTransactionMode,
  work: (tx: IDBTransaction) => IDBRequest<T> | void,
): Promise<T> {
  const db = await open();
  return new Promise((done, fail) => {
    const tx = db.transaction(stores, mode);
    const request = work(tx);
    tx.oncomplete = () => done(request?.result as T);
    tx.onabort = () => fail(tx.error);
  });
}

export async function listClips(): Promise<ClipDetails[]> {
  const all = await transact<ClipDetails[]>(['details'], 'readonly', (tx) => tx.objectStore('details').getAll());
  return all.sort((a, b) => b.recordedAt - a.recordedAt);
}

export const saveClip = ({ details, wav }: Clip): Promise<void> =>
  transact(STORES, 'readwrite', (tx) => {
    tx.objectStore('details').put(details);
    tx.objectStore('audio').put({ id: details.id, wav });
  });

export const saveDetails = (details: ClipDetails): Promise<unknown> =>
  transact(['details'], 'readwrite', (tx) => tx.objectStore('details').put(details));

export const loadWav = async (id: string): Promise<ArrayBuffer> =>
  (await transact<{ wav: ArrayBuffer }>(['audio'], 'readonly', (tx) => tx.objectStore('audio').get(id))).wav;

export const deleteClip = (id: string): Promise<void> =>
  transact(STORES, 'readwrite', (tx) => STORES.forEach((name) => tx.objectStore(name).delete(id)));
