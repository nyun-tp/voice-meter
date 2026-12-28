import { PitchDetector } from 'pitchy';
import {
  FLOOR_HISTORY_S,
  FLOOR_MAX_DBFS,
  FLOOR_MIN_DBFS,
  FLOOR_PERCENTILE,
  FLOOR_START_DBFS,
  FLOOR_START_S,
  OCTAVE_JUMP_SEMITONES,
  PITCH_LOWPASS_HZ,
  PITCH_MAX_HZ,
  PITCH_MIN_CLARITY,
  PITCH_MIN_HZ,
  PITCH_STEP_S,
  PITCH_WINDOW_S,
  SPEECH_ABOVE_FLOOR_DB,
} from '../config';

// The two biquad Q values that make a 4th-order Butterworth filter.
const BUTTERWORTH_Q = [0.5412, 1.3066];

export class PitchTracker {
  readonly windowSize: number;
  private readonly sampleRate: number;
  // pitchy's own volume gate is off by default, so only the gate below decides.
  private readonly detector: PitchDetector<Float32Array>;
  // Ring of recent window levels in dBFS, for the noise floor.
  private readonly levels = new Float64Array(Math.round(FLOOR_HISTORY_S / PITCH_STEP_S));
  private reads = Math.round(FLOOR_START_S / PITCH_STEP_S);
  private readonly filtered: Float32Array;

  constructor(sampleRate: number) {
    this.sampleRate = sampleRate;
    this.windowSize = Math.round(PITCH_WINDOW_S * sampleRate);
    this.detector = PitchDetector.forFloat32Array(this.windowSize);
    this.filtered = new Float32Array(this.windowSize);
    this.levels.fill(FLOOR_START_DBFS, 0, this.reads);
  }

  /** Pitch in Hz of a `windowSize` window, or null when it is not speech. */
  read(window: Float32Array): number | null {
    let squares = 0;
    for (const v of window) squares += v * v;
    // Digital zeros (some microphones send them at start-up) and NaN say nothing about the room.
    if (!(squares > 0)) return null;
    const level = 10 * Math.log10(squares / window.length);
    const floor = this.floor();
    this.levels[this.reads++ % this.levels.length] = Math.max(level, FLOOR_MIN_DBFS);
    if (!(level > floor + SPEECH_ABOVE_FLOOR_DB)) return null;
    const [hz, clarity] = this.detector.findPitch(this.lowpass(window), this.sampleRate);
    return clarity >= PITCH_MIN_CLARITY && hz >= PITCH_MIN_HZ && hz <= PITCH_MAX_HZ ? hz : null;
  }

  // Starts from rest on every window, so a read does not depend on the one before.
  private lowpass(window: Float32Array): Float32Array {
    const out = this.filtered;
    out.set(window);
    const k = Math.tan((Math.PI * PITCH_LOWPASS_HZ) / this.sampleRate);
    for (const q of BUTTERWORTH_Q) {
      const norm = 1 / (1 + k / q + k * k);
      const b = k * k * norm;
      const a1 = 2 * (k * k - 1) * norm;
      const a2 = (1 - k / q + k * k) * norm;
      let z1 = 0;
      let z2 = 0;
      for (let i = 0; i < out.length; i++) {
        const x = out[i];
        const y = b * x + z1;
        z1 = 2 * b * x - a1 * y + z2;
        z2 = b * x - a2 * y;
        out[i] = y;
      }
    }
    return out;
  }

  private floor(): number {
    const count = Math.min(this.reads, this.levels.length);
    const sorted = this.levels.slice(0, count).sort();
    return Math.min(FLOOR_MAX_DBFS, sorted[Math.floor(FLOOR_PERCENTILE * (count - 1))]);
  }
}

/** `cur`, or null when neither neighbor is voiced. */
export function dropIsolated(prev: number | null, cur: number | null, next: number | null): number | null {
  return prev === null && next === null ? null : cur;
}

/** `cur`, or null when it is far from every voiced neighbor: an octave error. */
export function dropOctaveJump(prev: number | null, cur: number | null, next: number | null): number | null {
  if (cur === null || (prev === null && next === null)) return cur;
  const far = (other: number | null) => other === null || Math.abs(12 * Math.log2(cur / other)) > OCTAVE_JUMP_SEMITONES;
  return far(prev) && far(next) ? null : cur;
}
