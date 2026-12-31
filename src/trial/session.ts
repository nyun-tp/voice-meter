// What the ?size trial's worker has said, for the page.
import { CHART_SECONDS } from '../config';
// The Harvard sentences: IEEE Recommended Practice for Speech Quality Measurements, 1969, Appendix C.
import SENTENCES from '../sentences.json';
import type { Frame } from '../types';
import type { FromTrial } from './sizeWorker';

export const SIZE_TRIAL = typeof location !== 'undefined' && new URLSearchParams(location.search).has('size');

/** Five sentences in a row from a random block of five, to be read while your normal is learned and again after. */
function five(): string[] {
  const at = 5 * Math.floor((Math.random() * SENTENCES.length) / 5);
  return SENTENCES.slice(at, at + 5);
}

export const heard = {
  points: [] as Frame[], // the last CHART_SECONDS, with a position in place of the resonance
  missing: false, // the weights could not be loaded
  learned: false, // your normal is known
  prompt: five(), // never changes under someone reading: only when asked, or when listening ends
  next(): void {
    this.prompt = five();
  },
  reset(): void {
    this.points = [];
    this.missing = false;
    this.learned = false;
  },
  take(message: FromTrial): void {
    if ('missing' in message) {
      this.missing = true;
      return;
    }
    if (this.learned && !message.learned) this.next(); // "Set normal again"
    this.learned = message.learned;
    // Positions against an old normal say nothing about the new one.
    if (!message.learned) {
      this.points = [];
      return;
    }
    this.points.push(...message.points);
    const from = this.points[this.points.length - 1].t - CHART_SECONDS;
    while (this.points[0].t < from) this.points.shift();
  },
};
