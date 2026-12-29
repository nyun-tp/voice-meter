// What Record keeps: the sound, and the readings that were on screen with it. No DOM.
import { pitchSwing } from '../analysis/intonation';
import * as config from '../config';
import { zoneOf } from '../scoring';
import type { Frame, Measure, MeterReading, Zone } from '../types';

const ABOUT = "Values in a clip's first seconds also use speech from before Record was tapped, as the screen did. The intonation average uses only the clip's own speech.";

export interface Rates {
  sampleRate: number; // of the sound and of frame times
  micSampleRate: number;
}
export interface ClipDetails extends Rates {
  id: string;
  recordedAt: number; // ms since 1970
  seconds: number;
  note: string;
  zone: Zone | null;
  averages: Record<Measure, number | null>;
  about: string;
  frames: Frame[]; // t counts from the first recorded sample
  readings: MeterReading[]; // the meter as it stood with each frame
  config: typeof config;
}
export interface Clip {
  details: ClipDetails;
  wav: ArrayBuffer;
}

/** 16-bit mono PCM. */
export function encodeWav(parts: Float32Array[], sampleRate: number): ArrayBuffer {
  const length = parts.reduce((sum, p) => sum + p.length, 0);
  const wav = new ArrayBuffer(44 + 2 * length);
  const view = new DataView(wav);
  const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, wav.byteLength - 8, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, 2 * sampleRate, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, 2 * length, true);
  let at = 44;
  for (const part of parts) {
    for (const v of part) {
      view.setInt16(at, Math.round(Math.max(-1, Math.min(1, v)) * 32767), true);
      at += 2;
    }
  }
  return wav;
}

function mean(values: (number | null)[]): number | null {
  const present = values.filter((v) => v !== null);
  return present.length ? present.reduce((sum, v) => sum + v, 0) / present.length : null;
}

/** How many of `frames`, which are in time order, are due by `time`; `from` is a count already known to be. */
export function framesBy(frames: Frame[], time: number, from = 0): number {
  let count = from;
  while (count < frames.length && frames[count].t <= time) count++;
  return count;
}

export class Recording {
  private readonly rates: Rates;
  private readonly from: number; // session time of the first sample to be recorded
  private readonly most: number; // samples
  private readonly parts: Float32Array[] = [];
  private length = 0;
  private readonly frames: Frame[] = [];
  private readonly readings: MeterReading[] = [];

  /** `samplesBefore` is how many samples the analyzer has been sent in this session. */
  constructor(rates: Rates, samplesBefore: number) {
    this.rates = rates;
    this.from = samplesBefore / rates.sampleRate;
    this.most = config.CLIP_MAX_SECONDS * rates.sampleRate;
  }

  get seconds(): number {
    return this.length / this.rates.sampleRate;
  }

  /** Copies `samples`, and says whether the recording is now full. */
  add(samples: Float32Array): boolean {
    const part = samples.slice(0, this.most - this.length);
    this.parts.push(part);
    this.length += part.length;
    return this.length >= this.most;
  }

  push(frame: Frame, reading: MeterReading): void {
    const t = frame.t - this.from;
    if (t < 0) return; // sound from before Record
    this.frames.push({ ...frame, t });
    this.readings.push(reading);
  }

  /** Null when too short to keep. */
  finish(): Clip | null {
    const { seconds, rates, frames, readings } = this;
    if (seconds < config.CLIP_MIN_SECONDS) return null;
    const voiced = frames.filter((f) => f.voiced);
    const average = (measure: Measure) => mean(voiced.map((f) => f[measure]));
    const position = mean(readings.map((r) => (r.status === 'live' ? r.position : null)));
    const details: ClipDetails = {
      id: crypto.randomUUID(),
      recordedAt: Math.round(Date.now() - seconds * 1000),
      seconds,
      ...rates,
      note: '',
      zone: position === null ? null : zoneOf(position),
      averages: {
        pitch: average('pitch'),
        resonance: average('resonance'),
        intonation: pitchSwing(voiced.map((f) => f.pitch!)), // a frame's own swing reaches back before Record
        weight: average('weight'),
      },
      about: ABOUT,
      frames,
      readings,
      config: { ...config },
    };
    return { details, wav: encodeWav(this.parts, rates.sampleRate) };
  }
}
