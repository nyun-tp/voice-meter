import { HOLD_AFTER_S, METER_FRAMES, METER_MIN_FRAMES, METER_SHARES, PITCH_STEP_S } from './config';
import { score, zoneOf } from './scoring';
import type { Frame, Measure, MeterReading } from './types';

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

/** Blends the four measures of recent speech into one masculine-to-feminine reading. */
export class Meter {
  private readonly frames: Scores[] = []; // the latest voiced frames
  private silent = 0; // unvoiced frames since the last voiced one
  private ready = false;

  push(frame: Frame): void {
    if (!frame.voiced) {
      this.silent++;
      return;
    }
    this.silent = 0;
    this.frames.push({
      pitch: scored('pitch', frame.pitch),
      resonance: scored('resonance', frame.resonance),
      intonation: scored('intonation', frame.intonation),
      weight: scored('weight', frame.weight),
    });
    if (this.frames.length > METER_FRAMES) this.frames.shift();
    this.ready ||= this.frames.filter((f) => f.pitch !== null && f.resonance !== null).length >= METER_MIN_FRAMES;
  }

  read(): MeterReading {
    if (!this.ready) return { status: 'waiting', position: null, zone: null, markers: {} };
    const markers: MeterReading['markers'] = {};
    let sum = 0;
    let shares = 0;
    for (const measure of MEASURES) {
      // Intonation already looks back over several seconds, so take its latest value, which outlasts a pause.
      const values = this.frames.map((f) => f[measure]);
      const value = measure === 'intonation' ? (values.filter((v) => v !== null).pop() ?? null) : mean(values);
      if (value === null) continue;
      markers[measure] = value;
      sum += METER_SHARES[measure] * value;
      shares += METER_SHARES[measure];
    }
    const position = shares ? sum / shares : null;
    return {
      status: this.silent < HOLD_FRAMES ? 'live' : 'held',
      position,
      zone: position === null ? null : zoneOf(position),
      markers,
    };
  }

  reset(): void {
    this.frames.length = 0;
    this.silent = 0;
    this.ready = false;
  }
}
