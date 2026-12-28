// The list of stored clips, in a native dialog.
import { useEffect, useRef, useState, type RefObject } from 'react';
import type { ClipDetails } from '../clips/recording';
import { loadWav } from '../clips/store';
import { CLIP_NEAR_PX, CLIP_NOTE_MAX_LENGTH } from '../config';
import { lookOf } from '../look';
import type { Measure } from '../types';
import { saveFiles } from './save';
import { describe, NAMES, ZONE_WORDS } from './words';

const MEASURES: Measure[] = ['pitch', 'resonance', 'intonation', 'weight'];

export const EARLIER = 'Measured with an earlier version';

export const minutes = (seconds: number): string =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/** A clip's sound, loaded only while its row is near the screen, so that Play and Save can act within their tap. */
function useNearSound(id: string, scroller: RefObject<HTMLElement | null>) {
  const row = useRef<HTMLLIElement>(null);
  const [sound, setSound] = useState<Blob>();
  useEffect(() => {
    let near = false;
    const observer = new IntersectionObserver(
      (entries) => {
        near = entries[entries.length - 1].isIntersecting;
        if (!near) return setSound(undefined);
        loadWav(id).then(
          (wav) => near && setSound(new Blob([wav], { type: 'audio/wav' })),
          () => {}, // its Play and Save file stay off
        );
      },
      { root: scroller.current, rootMargin: `${CLIP_NEAR_PX}px` },
    );
    observer.observe(row.current!);
    return () => {
      near = false;
      observer.disconnect();
    };
  }, [id]);
  return [row, sound] as const;
}

interface RowProps {
  clip: ClipDetails;
  scroller: RefObject<HTMLDialogElement | null>;
  onPlay(clip: ClipDetails, sound: Blob): void;
  onNote(clip: ClipDetails, note: string): void;
  onDelete(id: string): void;
}

function Row({ clip, scroller, onPlay, onNote, onDelete }: RowProps) {
  const [row, sound] = useNearSound(clip.id, scroller);
  const { look, earlier } = lookOf(clip.config);
  const date = new Date(clip.recordedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  const dateId = `clip-date-${clip.id}`;
  return (
    <li ref={row}>
      <h3 id={dateId}>{date}</h3>
      <p>
        {minutes(clip.seconds)} · {clip.zone ? ZONE_WORDS[clip.zone] : 'No reading'}
      </p>
      {earlier && <p className="notice">{EARLIER}</p>}
      <dl>
        {MEASURES.map((measure) => {
          const value = clip.averages[measure];
          return (
            <div key={measure}>
              <dt>
                {NAMES[measure]}
                {measure === 'weight' && ' (estimate)'}
              </dt>
              <dd>{value === null ? 'no reading' : describe(measure, value, true, look).join(', ')}</dd>
            </div>
          );
        })}
      </dl>
      <label>
        Note
        <input
          type="text"
          aria-describedby={dateId}
          value={clip.note}
          maxLength={CLIP_NOTE_MAX_LENGTH}
          onChange={(event) => onNote(clip, event.target.value)}
        />
      </label>
      <div className="actions">
        <button
          type="button"
          className="go"
          aria-describedby={dateId}
          disabled={!sound}
          onClick={() => {
            // Closed first, so the focus it returns is then moved to the replay's button.
            scroller.current!.close();
            onPlay(clip, sound!);
          }}
        >
          Play
        </button>
        <button type="button" aria-describedby={dateId} disabled={!sound} onClick={() => saveFiles(clip, sound!)}>
          Save file
        </button>
        <button
          type="button"
          aria-describedby={dateId}
          onClick={() => {
            if (confirm(`Delete the clip from ${date}? Its sound and numbers cannot be brought back.`)) onDelete(clip.id);
          }}
        >
          Delete
        </button>
      </div>
    </li>
  );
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
  const close = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!ref.current!.open) ref.current!.showModal();
  }, []);

  return (
    <dialog ref={ref} className="clips" aria-labelledby="clips-title" onClose={onClose}>
      <div className="head">
        <h2 id="clips-title">Clips</h2>
        <button ref={close} type="button" onClick={() => ref.current!.close()}>
          Close
        </button>
      </div>
      <p className="notice" role="status">
        {notice}
      </p>
      {clips.length === 0 && <p>No clips</p>}
      <ul>
        {clips.map((clip) => (
          <Row
            key={clip.id}
            clip={clip}
            scroller={ref}
            onPlay={onPlay}
            onNote={onNote}
            onDelete={(id) => {
              close.current!.focus(); // the pressed button is about to go
              onDelete(id);
            }}
          />
        ))}
      </ul>
    </dialog>
  );
}
