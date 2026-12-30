import {
  INTONATION_WINDOW_S,
  MEDIAN_FORGET_AFTER_S,
  MEDIAN_MIN_VALUES,
  MEDIAN_MIN_VALUES_AFTER_FORGET,
  MEDIAN_WINDOW_S,
  PITCH_STEP_S,
  RESONANCE_MIN_SAMPLE_RATE,
  RESONANCE_WINDOW_S,
  SIZE_ABOVE_ROOM_DB,
  SIZE_KEEP_READINGS,
  SIZE_MIN_READINGS,
  SIZE_REACH_S,
  SIZE_READINGS,
  SIZE_ROOM_MIN_WINDOWS,
  SIZE_ROOM_PERCENTILE,
  SIZE_ROOM_WINDOWS,
} from '../config';
import type { Frame } from '../types';
import { pitchSwing } from './intonation';
import { dropIsolated, dropOctaveJump, PitchTracker } from './pitch';
import { findFormants, formantSpacing, sizeBandLevels } from './resonance';
import { h1h2 } from './weight';

const MEDIAN_FRAMES = Math.round(MEDIAN_WINDOW_S / PITCH_STEP_S);
const FORGET_FRAMES = Math.round(MEDIAN_FORGET_AFTER_S / PITCH_STEP_S);
const REACH_FRAMES = Math.round(SIZE_REACH_S / PITCH_STEP_S);
const INTONATION_FRAMES = Math.round(INTONATION_WINDOW_S / PITCH_STEP_S);

// What one window says, before clean-up has seen the next one.
interface Raw {
  pitch: number | null;
  resonance: number | null;
  weight: number | null;
}
interface Voiced extends Raw {
  index: number; // frame number
  pitch: number;
}

function median(values: (number | null)[], atLeast: number): number | null {
  const sorted = values.filter((v) => v !== null).sort((a, b) => a - b);
  if (sorted.length < atLeast) return null;
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export class Analyzer {
  private readonly sampleRate: number;
  private readonly tracker: PitchTracker;
  private readonly hearsResonance: boolean;
  // The window being filled: resonance and weight read all of it, pitch its middle.
  private readonly window: Float32Array;
  private readonly middle: Float32Array;
  private filled = 0;
  private windows = 0; // windows read so far
  private previous: number | null = null; // raw pitch of the frame before `pending`
  private pending: Raw | undefined;
  // The latest voiced frames, MEDIAN_WINDOW_S of voice at most; only a long silence empties it.
  private readonly recent: Voiced[] = [];
  // Levels around F3 and F4 in the latest windows without voice: the room.
  private readonly room: number[][] = [];
  // Readings each median needs before it is shown, and whether it has ever been shown.
  private readonly needed = { resonance: MEDIAN_MIN_VALUES, weight: MEDIAN_MIN_VALUES };
  private readonly shown = { resonance: false, weight: false };
  private hasSize = false; // the frame before had one
  // Cleaned voiced frames of the last INTONATION_WINDOW_S.
  private readonly history: Voiced[] = [];

  /** `micSampleRate` is what the mic itself delivers, which a headset can put far below `sampleRate`. */
  constructor(sampleRate: number, micSampleRate = sampleRate) {
    this.sampleRate = sampleRate;
    this.hearsResonance = micSampleRate >= RESONANCE_MIN_SAMPLE_RATE;
    this.tracker = new PitchTracker(sampleRate);
    this.window = new Float32Array(Math.round(RESONANCE_WINDOW_S * sampleRate));
    const start = Math.round((this.window.length - this.tracker.windowSize) / 2);
    this.middle = this.window.subarray(start, start + this.tracker.windowSize);
  }

  /** The mic level line in dBFS that replaces the automatic speech gate; null is automatic. */
  set gate(db: number | null) {
    this.tracker.gate = db;
  }

  /** The newest window's level in dBFS, as the gate judged it. */
  get level(): number {
    return this.tracker.level;
  }

  /** The automatic line for that window. */
  get auto(): number {
    return this.tracker.auto;
  }

  /** The frames that `samples` completes; each comes one window late, after its right neighbor. */
  push(samples: Float32Array): Frame[] {
    const frames: Frame[] = [];
    const hop = this.sampleRate * PITCH_STEP_S;
    for (let at = 0; at < samples.length; ) {
      const part = samples.subarray(at, at + this.window.length - this.filled);
      this.window.set(part, this.filled);
      this.filled += part.length;
      at += part.length;
      if (this.filled < this.window.length) break;
      const next = this.read();
      if (this.pending) frames.push(this.frame(this.windows - 1, this.pending, next.pitch));
      this.pending = next;
      // Rounding the start of each window, not the hop, keeps the fraction from adding up.
      const advance = Math.round((this.windows + 1) * hop) - Math.round(this.windows * hop);
      this.windows++;
      this.window.copyWithin(0, advance);
      this.filled -= advance;
    }
    return frames;
  }

  private read(): Raw {
    const pitch = this.tracker.read(this.middle);
    if (pitch === null) {
      if (this.hearsResonance && !this.tracker.hushed) this.hearRoom();
      return { pitch, resonance: null, weight: null };
    }
    const formants = findFormants(this.window, this.sampleRate);
    return {
      pitch,
      resonance: this.hearsResonance && this.overRoom() ? formantSpacing(formants) : null,
      weight: h1h2(this.window, this.sampleRate, pitch, formants),
    };
  }

  private overRoom(): boolean {
    const { room } = this;
    if (room.length < SIZE_ROOM_MIN_WINDOWS) return true;
    return sizeBandLevels(this.window, this.sampleRate).every((level, band) => {
      const sorted = room.map((levels) => levels[band]).sort((a, b) => a - b);
      return level > sorted[Math.floor(SIZE_ROOM_PERCENTILE * (sorted.length - 1))] + SIZE_ABOVE_ROOM_DB;
    });
  }

  private hearRoom(): void {
    const levels = sizeBandLevels(this.window, this.sampleRate);
    if (!levels.every((level) => level > -100)) return; // digital silence says nothing about the room
    this.room.push(levels);
    if (this.room.length > SIZE_ROOM_WINDOWS) this.room.shift();
  }

  private forget(): void {
    this.recent.length = 0;
    this.hasSize = false;
    // A first reading is never made to wait longer.
    for (const measure of ['resonance', 'weight'] as const) {
      if (this.shown[measure]) this.needed[measure] = MEDIAN_MIN_VALUES_AFTER_FORGET;
    }
  }

  private smoothed(measure: 'resonance' | 'weight'): number | null {
    // Weight looks at the last MEDIAN_WINDOW_S of voice; size at its latest readings, from further back.
    // The longer wait lasts only until the window has filled: a voice with few usable values may never have that many.
    const needed = this.recent.length < MEDIAN_FRAMES ? this.needed[measure] : MEDIAN_MIN_VALUES;
    const value =
      measure === 'weight'
        ? median(this.recent.slice(-MEDIAN_FRAMES).map((v) => v.weight), needed)
        : median(
            this.recent.slice(-REACH_FRAMES).map((v) => v.resonance).filter((v) => v !== null).slice(-SIZE_READINGS),
            this.hasSize ? SIZE_KEEP_READINGS : Math.max(needed, SIZE_MIN_READINGS),
          );
    if (value !== null) {
      this.needed[measure] = MEDIAN_MIN_VALUES;
      this.shown[measure] = true;
    }
    return value;
  }

  private size(): number | null {
    const size = this.smoothed('resonance');
    this.hasSize = size !== null;
    return size;
  }

  private frame(index: number, raw: Raw, next: number | null): Frame {
    const t = RESONANCE_WINDOW_S / 2 + index * PITCH_STEP_S;
    const pitch = dropIsolated(this.previous, dropOctaveJump(this.previous, raw.pitch, next), next);
    this.previous = raw.pitch;
    if (pitch === null) return { t, voiced: false, pitch, resonance: null, intonation: null, weight: null };

    const { history, recent } = this;
    const voiced = { ...raw, pitch, index };
    if (recent.length && index - recent[recent.length - 1].index > FORGET_FRAMES) this.forget();
    recent.push(voiced);
    if (recent.length > MEDIAN_FRAMES) recent.shift();
    history.push(voiced);
    while (history[0].index <= index - INTONATION_FRAMES) history.shift();
    return {
      t,
      voiced: true,
      pitch,
      resonance: this.size(),
      intonation: pitchSwing(history.map((v) => v.pitch)),
      weight: this.smoothed('weight'),
    };
  }
}
