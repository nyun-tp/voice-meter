import {
  HOLD_AFTER_S,
  INTONATION_WINDOW_S,
  MEDIAN_MIN_VALUES,
  MEDIAN_WINDOW_S,
  PITCH_STEP_S,
  RESONANCE_MIN_SAMPLE_RATE,
  RESONANCE_WINDOW_S,
} from '../config';
import type { Frame } from '../types';
import { pitchSwing } from './intonation';
import { dropIsolated, dropOctaveJump, PitchTracker } from './pitch';
import { findFormants, formantSpacing } from './resonance';
import { bandBalance } from './weight';

const MEDIAN_FRAMES = Math.round(MEDIAN_WINDOW_S / PITCH_STEP_S);
const INTONATION_FRAMES = Math.round(INTONATION_WINDOW_S / PITCH_STEP_S);
const HOLD_FRAMES = Math.round(HOLD_AFTER_S / PITCH_STEP_S);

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

function median(values: (number | null)[]): number | null {
  const sorted = values.filter((v) => v !== null).sort((a, b) => a - b);
  if (sorted.length < MEDIAN_MIN_VALUES) return null;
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
  private silent = 0; // unvoiced frames since the last voiced one
  private phrase = 0; // first frame after the last long silence; medians start there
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
    if (pitch === null) return { pitch, resonance: null, weight: null };
    return {
      pitch,
      resonance: this.hearsResonance ? formantSpacing(findFormants(this.window, this.sampleRate)) : null,
      weight: bandBalance(this.window, this.sampleRate),
    };
  }

  private frame(index: number, raw: Raw, next: number | null): Frame {
    const t = RESONANCE_WINDOW_S / 2 + index * PITCH_STEP_S;
    const pitch = dropIsolated(this.previous, dropOctaveJump(this.previous, raw.pitch, next), next);
    this.previous = raw.pitch;
    if (pitch === null) {
      this.silent++;
      return { t, voiced: false, pitch, resonance: null, intonation: null, weight: null };
    }
    if (this.silent >= HOLD_FRAMES) this.phrase = index;
    this.silent = 0;

    const history = this.history;
    history.push({ ...raw, pitch, index });
    while (history[0].index <= index - INTONATION_FRAMES) history.shift();
    const recent = history.filter((v) => v.index > index - MEDIAN_FRAMES && v.index >= this.phrase);
    return {
      t,
      voiced: true,
      pitch,
      resonance: median(recent.map((v) => v.resonance)),
      intonation: pitchSwing(history.map((v) => v.pitch)),
      weight: median(recent.map((v) => v.weight)),
    };
  }
}
