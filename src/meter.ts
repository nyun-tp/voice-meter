import { HOLD_AFTER_S, METER_FRAMES, METER_MIN_FRAMES, METER_SHARES, PITCH_STEP_S } from './config';
import { score, zoneOf } from './scoring';
import type { Frame, MeterReading } from './types';

type Measure = keyof typeof METER_SHARES;
const MEASURES = Object.keys(METER_SHARES) as Measure[];
const HOLD_FRAMES = Math.round(HOLD_AFTER_S / PITCH_STEP_S);

type Scores = Record<Measure, number | null>;

function scored(measure: Measure, value: number | null): number | null {
  return value !== null && Number.isFinite(value) ? score(measure, value) : null;
}

function mean(values: (number | null)[]): number | null {
  const present = values.filter((v) => v !== null);
  return present.length ? present.reduce((sum, v) => sum + v, 0) / present.length : null;
}

/** Blends the measures of recent speech into one masculine-to-feminine reading. */
export class Meter {
  private readonly frames: Scores[] = []; // the latest voiced frames with a size
  private unread = 0; // frames since the last one with a size: silence, or voice whose size cannot be read
  private ready = false;

  push(frame: Frame): void {
    const resonance = scored('resonance', frame.resonance); // never set on an unvoiced frame
    // Voice without a size is left out like silence: blending the other two alone would move the meter on its own.
    if (resonance === null) {
      this.unread++;
      return;
    }
    this.unread = 0;
    this.frames.push({
      pitch: scored('pitch', frame.pitch),
      resonance,
      weight: scored('weight', frame.weight),
    });
    if (this.frames.length > METER_FRAMES) this.frames.shift();
    this.ready ||= this.frames.filter((f) => f.pitch !== null).length >= METER_MIN_FRAMES;
  }

  read(): MeterReading {
    if (!this.ready) return { status: 'waiting', position: null, zone: null, markers: {} };
    const markers: MeterReading['markers'] = {};
    let sum = 0;
    let shares = 0;
    for (const measure of MEASURES) {
      const values = this.frames.map((f) => f[measure]).filter((v) => v !== null);
      const value = mean(values);
      if (value === null) continue;
      markers[measure] = value;
      // Counted by how much of the window has it, so that it comes and goes without a jump.
      const share = (METER_SHARES[measure] * values.length) / this.frames.length;
      sum += share * value;
      shares += share;
    }
    const position = shares ? sum / shares : null;
    return {
      status: this.unread < HOLD_FRAMES ? 'live' : 'held',
      position,
      zone: position === null ? null : zoneOf(position),
      markers,
    };
  }

  reset(): void {
    this.frames.length = 0;
    this.unread = 0;
    this.ready = false;
  }
}
