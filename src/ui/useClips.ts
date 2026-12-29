// The stored clips, newest first. Storage failures end here: they are said, never thrown.
import { useEffect, useRef, useState } from 'react';
import type { Clip, ClipDetails } from '../clips/recording';
import { deleteClip, listClips, saveClip, saveDetails } from '../clips/store';
import { ASSETS_NOT_DELETED, ASSETS_NOT_SAVED, catchUp, noteToAssets, removeFromAssets, saveToAssets } from './assets';

const TOO_SHORT = 'Clip too short to keep. Record at least 1 second.';
const NOT_SAVED = "Couldn't save the clip. Storage may be full or turned off.";
const NOT_DELETED = "Couldn't delete the clip.";
const NOT_READ = "Couldn't read your clips.";
const NOTE_NOT_SAVED = "Couldn't save the note.";

export function useClips() {
  const [clips, setClips] = useState<ClipDetails[]>([]);
  const [notice, setNotice] = useState('');
  const persisted = useRef(false);
  const caughtUp = useRef(false); // StrictMode runs the effect twice

  /** Reads the list again: another tab may have changed it. */
  const refresh = (): Promise<void> => listClips().then(setClips, () => setNotice(NOT_READ));

  // Each call asks for `DEV` itself, so that the build drops the lot.
  /** The copies in assets/ come after the browser's, and failing only says so. */
  const copy = (done: Promise<void>, failed = ASSETS_NOT_SAVED): void => void done.catch(() => setNotice(failed));

  useEffect(() => void refresh(), []);
  useEffect(() => {
    if (!import.meta.env.DEV || caughtUp.current) return;
    caughtUp.current = true;
    copy(catchUp());
  }, []);

  /** Takes a finished recording: `build` gives a clip, or null when too short. */
  const add = (build: () => Clip | null): void => {
    let clip: Clip | null;
    try {
      clip = build();
    } catch {
      return setNotice(NOT_SAVED); // no room for the sound, say
    }
    if (!clip) return setNotice(TOO_SHORT);
    if (!persisted.current) {
      persisted.current = true;
      // Asks the browser not to clear this site's data when short of space; the answer changes nothing here.
      navigator.storage?.persist?.().catch(() => {});
    }
    saveClip(clip).then(
      () => {
        setClips((all) => [clip.details, ...all]);
        if (import.meta.env.DEV) copy(saveToAssets(clip));
      },
      () => setNotice(NOT_SAVED),
    );
  };

  const remove = (id: string): void => {
    const gone = clips.find((c) => c.id === id);
    deleteClip(id).then(
      () => {
        setClips((all) => all.filter((c) => c.id !== id));
        if (import.meta.env.DEV && gone) copy(removeFromAssets(gone), ASSETS_NOT_DELETED);
      },
      () => setNotice(NOT_DELETED),
    );
  };

  const setNote = (clip: ClipDetails, note: string): void => {
    const next = { ...clip, note };
    setClips((all) => all.map((c) => (c.id === clip.id ? next : c)));
    saveDetails(next).then(
      (there) => {
        if (!there) setClips((all) => all.filter((c) => c.id !== clip.id));
        else if (import.meta.env.DEV) copy(noteToAssets(next));
      },
      () => setNotice(NOTE_NOT_SAVED),
    );
  };

  return { clips, notice, clearNotice: () => setNotice(''), refresh, add, remove, setNote };
}
