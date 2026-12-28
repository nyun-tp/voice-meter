// The stored clips, newest first. Storage failures end here: they are said, never thrown.
import { useEffect, useRef, useState } from 'react';
import type { Clip, ClipDetails } from '../clips/recording';
import { deleteClip, listClips, saveClip, saveDetails } from '../clips/store';

const TOO_SHORT = 'Clip too short to keep. Record at least 1 second.';
const NOT_SAVED = "Couldn't save the clip. Storage may be full or turned off.";
const NOT_DELETED = "Couldn't delete the clip.";

export function useClips() {
  const [clips, setClips] = useState<ClipDetails[]>([]);
  const [notice, setNotice] = useState('');
  const persisted = useRef(false);

  useEffect(() => {
    listClips().then(setClips, () => {});
  }, []);

  /** Takes what a finished recording gave: a clip, or null when too short. */
  const add = (clip: Clip | null): void => {
    if (!clip) return setNotice(TOO_SHORT);
    if (!persisted.current) {
      persisted.current = true;
      // Asks the browser not to clear this site's data when short of space; the answer changes nothing here.
      navigator.storage?.persist?.().catch(() => {});
    }
    saveClip(clip).then(
      () => setClips((all) => [clip.details, ...all]),
      () => setNotice(NOT_SAVED),
    );
  };

  const remove = (id: string): void => {
    deleteClip(id).then(
      () => setClips((all) => all.filter((c) => c.id !== id)),
      () => setNotice(NOT_DELETED),
    );
  };

  const setNote = (clip: ClipDetails, note: string): void => {
    const next = { ...clip, note };
    setClips((all) => all.map((c) => (c.id === clip.id ? next : c)));
    saveDetails(next).catch(() => setNotice(NOT_SAVED));
  };

  return { clips, notice, clearNotice: () => setNotice(''), add, remove, setNote };
}
