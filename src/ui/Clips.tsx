// The list of stored clips, in a native dialog.
import { useEffect, useRef, useState } from 'react';
import type { ClipDetails } from '../clips/recording';
import { loadWav } from '../clips/store';
import { CLIP_NOTE_MAX_LENGTH } from '../config';
import type { Measure } from '../types';
import { saveFiles } from './save';
import { describe, NAMES, ZONE_WORDS } from './words';

const MEASURES: Measure[] = ['pitch', 'resonance', 'intonation', 'weight'];
const CONFIRM = 'Delete this clip? Its sound and numbers cannot be brought back.';

export const minutes = (seconds: number): string =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/** Each clip's sound, loaded while the list is open so that Play and Save can act within their tap. */
function useSounds(clips: ClipDetails[]): Partial<Record<string, Blob>> {
  const [sounds, setSounds] = useState<Partial<Record<string, Blob>>>({});
  // ponytail: all of them, about 6 MB a minute at 48 kHz; load the visible rows if lists grow long.
  useEffect(() => {
    for (const { id } of clips) {
      if (sounds[id]) continue;
      loadWav(id).then(
        (wav) => setSounds((all) => ({ ...all, [id]: new Blob([wav], { type: 'audio/wav' }) })),
        () => {}, // its Play and Save file stay off
      );
    }
  }, [clips.length]);
  return sounds;
}

interface Props {
  clips: ClipDetails[];
  notice: string;
  onPlay(clip: ClipDetails, sound: Blob): void;
  onNote(clip: ClipDetails, note: string): void;
  onDelete(id: string): void;
  onClose(): void;
}

export function Clips({ clips, notice, onPlay, onNote, onDelete, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const sounds = useSounds(clips);

  useEffect(() => {
    if (!ref.current!.open) ref.current!.showModal();
  }, []);

  return (
    <dialog ref={ref} className="clips" aria-labelledby="clips-title" onClose={onClose}>
      <div className="head">
        <h2 id="clips-title">Clips</h2>
        <button type="button" onClick={() => ref.current!.close()}>
          Close
        </button>
      </div>
      <p className="notice" role="status">
        {notice}
      </p>
      {clips.length === 0 && <p>No clips</p>}
      <ul>
        {clips.map((clip) => {
          const sound = sounds[clip.id];
          return (
            <li key={clip.id}>
              <h3>{new Date(clip.recordedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</h3>
              <p>
                {minutes(clip.seconds)} · {clip.zone ? ZONE_WORDS[clip.zone] : 'No reading'}
              </p>
              <dl>
                {MEASURES.map((measure) => {
                  const value = clip.averages[measure];
                  return (
                    <div key={measure}>
                      <dt>
                        {NAMES[measure]}
                        {measure === 'weight' && ' (estimate)'}
                      </dt>
                      <dd>{value === null ? 'no reading' : describe(measure, value, true).join(', ')}</dd>
                    </div>
                  );
                })}
              </dl>
              <label>
                Note
                <input
                  type="text"
                  value={clip.note}
                  maxLength={CLIP_NOTE_MAX_LENGTH}
                  onChange={(event) => onNote(clip, event.target.value)}
                />
              </label>
              <div className="actions">
                <button
                  type="button"
                  className="go"
                  disabled={!sound}
                  onClick={() => {
                    // Closed first, so the focus it returns is then moved to the replay's button.
                    ref.current!.close();
                    onPlay(clip, sound!);
                  }}
                >
                  Play
                </button>
                <button type="button" disabled={!sound} onClick={() => saveFiles(clip, sound!)}>
                  Save file
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (confirm(CONFIRM)) onDelete(clip.id);
                  }}
                >
                  Delete
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </dialog>
  );
}
