// Clips in this browser's IndexedDB. Sound has its own store, so that listing clips never loads it.
import type { Clip, ClipDetails } from './recording';

const DATABASE = 'voice-meter';
const STORES = ['details', 'audio'];

let opening: Promise<IDBDatabase> | undefined;

/** The next call opens a new connection. */
const forget = (): void => void (opening = undefined);

function open(): Promise<IDBDatabase> {
  if (opening) return opening;
  opening = new Promise((done, fail) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => STORES.forEach((name) => request.result.createObjectStore(name, { keyPath: 'id' }));
    request.onsuccess = () => {
      const db = request.result;
      db.onclose = forget; // the browser dropped it
      db.onversionchange = () => {
        db.close(); // another tab is changing or deleting the database, and waits for this
        forget();
      };
      done(db);
    };
    request.onerror = () => fail(request.error);
  });
  opening.catch(forget);
  return opening;
}

/** Runs `work` in one transaction and resolves with its request's result once that has committed. */
async function transact<T>(
  stores: string[],
  mode: IDBTransactionMode,
  work: (tx: IDBTransaction) => IDBRequest<T> | void,
): Promise<T> {
  const run = (db: IDBDatabase): Promise<T> =>
    new Promise((done, fail) => {
      const tx = db.transaction(stores, mode); // throws InvalidStateError on a dead connection
      const request = work(tx);
      tx.oncomplete = () => done(request?.result as T);
      tx.onabort = () => fail(tx.error);
    });
  try {
    return await run(await open());
  } catch (error) {
    if ((error as Error | null)?.name !== 'InvalidStateError') throw error;
    forget();
    return run(await open()); // once
  }
}

export async function listClips(): Promise<ClipDetails[]> {
  const all = await transact<ClipDetails[]>(['details'], 'readonly', (tx) => tx.objectStore('details').getAll());
  return all.sort((a, b) => b.recordedAt - a.recordedAt);
}

export const getClip = (id: string): Promise<ClipDetails | undefined> =>
  transact(['details'], 'readonly', (tx) => tx.objectStore('details').get(id));

export const saveClip = ({ details, wav }: Clip): Promise<void> =>
  transact(STORES, 'readwrite', (tx) => {
    tx.objectStore('details').put(details);
    tx.objectStore('audio').put({ id: details.id, wav });
  });

/** Changes a clip that is still there, and says whether it was: another tab may have deleted it. */
export const saveDetails = async (details: ClipDetails): Promise<boolean> =>
  (await transact(['details'], 'readwrite', (tx) => {
    const store = tx.objectStore('details');
    const found = store.getKey(details.id);
    found.onsuccess = () => {
      if (found.result === undefined) return;
      try {
        store.put(details);
      } catch {
        tx.abort(); // or the transaction would commit nothing and count as saved
      }
    };
    return found;
  })) !== undefined;

export const loadWav = async (id: string): Promise<ArrayBuffer> =>
  (await transact<{ wav: ArrayBuffer }>(['audio'], 'readonly', (tx) => tx.objectStore('audio').get(id))).wav;

export const deleteClip = (id: string): Promise<void> =>
  transact(STORES, 'readwrite', (tx) => STORES.forEach((name) => tx.objectStore(name).delete(id)));
