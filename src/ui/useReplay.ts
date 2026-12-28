// Plays a clip, handing the charts and the meter the readings stored for the moment being heard.
import { useEffect, useRef, useState } from 'react';
import { framesBy, type ClipDetails } from '../clips/recording';
import { Meter } from '../meter';
import type { Frame, MeterReading } from '../types';

export function useReplay() {
  const [clip, setClip] = useState<ClipDetails | null>(null);
  const [playing, setPlaying] = useState(false);
  const audio = useRef<HTMLAudioElement | null>(null);
  const shown = useRef(clip);
  // The same shape as a live session's, so what draws them cannot tell the difference.
  const frames = useRef<Frame[]>([]);
  const reading = useRef<MeterReading>(new Meter().read());

  /** Brings `frames` and `reading` up to `time`, from the beginning if it went back. */
  const seek = (time: number): void => {
    const stored = shown.current!;
    if (frames.current.length && frames.current[frames.current.length - 1].t > time) frames.current.length = 0;
    const count = framesBy(stored.frames, time, frames.current.length);
    for (let i = frames.current.length; i < count; i++) frames.current.push(stored.frames[i]);
    reading.current = stored.readings[Math.max(0, count - 1)] ?? new Meter().read();
  };

  // A refused play leaves the Play button, whose tap the browser will accept.
  const play = (): void => void audio.current?.play().catch(() => {});

  const close = (): void => {
    const element = audio.current;
    if (!element) return;
    audio.current = null;
    element.onplay = element.onpause = element.onended = null;
    element.pause();
    URL.revokeObjectURL(element.src);
    setClip(null);
    setPlaying(false);
  };

  /** Call inside the tap: iOS only starts audio there. */
  const open = (next: ClipDetails, sound: Blob): void => {
    close();
    const element = new Audio(URL.createObjectURL(sound));
    audio.current = element;
    shown.current = next;
    frames.current = [];
    seek(0);
    element.onplay = () => {
      seek(element.currentTime);
      setPlaying(true);
    };
    element.onpause = () => setPlaying(false);
    element.onended = () => {
      seek(Infinity);
      setPlaying(false);
    };
    setClip(next);
    play();
  };

  useEffect(() => {
    if (!playing) return;
    let request = requestAnimationFrame(function follow() {
      request = requestAnimationFrame(follow);
      if (audio.current) seek(audio.current.currentTime);
    });
    return () => cancelAnimationFrame(request);
  }, [playing]);

  useEffect(() => {
    const pause = () => audio.current?.pause();
    const change = () => {
      if (document.visibilityState === 'hidden') pause();
    };
    document.addEventListener('visibilitychange', change);
    window.addEventListener('pagehide', pause);
    return () => {
      document.removeEventListener('visibilitychange', change);
      window.removeEventListener('pagehide', pause);
      pause();
    };
  }, []);

  return {
    clip,
    playing,
    elapsed: () => (audio.current?.ended ? clip!.seconds : (audio.current?.currentTime ?? 0)),
    open,
    toggle: () => (playing ? audio.current?.pause() : play()),
    close,
    frames,
    reading,
  };
}
