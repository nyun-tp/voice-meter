// What the ?size trial's worker has said, for the page.
import { CHART_SECONDS } from '../config';
// The Harvard sentences: IEEE Recommended Practice for Speech Quality Measurements, 1969, Appendix C.
import SENTENCES from '../sentences.json';
import type { Frame } from '../types';
import type { FromTrial } from './sizeWorker';

export const SIZE_TRIAL = typeof location !== 'undefined' && new URLSearchParams(location.search).has('size');

/** One sentence at random, to be read while your normal is learned and again to compare against it. */
const sentence = (): string => SENTENCES[Math.floor(Math.random() * SENTENCES.length)];

export const heard = {
  points: [] as Frame[], // the last CHART_SECONDS, with a position in place of the resonance
  missing: false, // the weights could not be loaded
  learned: false, // your normal is known
  prompt: sentence(), // never changes under someone reading: only when asked, or at a Start after learning
  reset(): void {
    if (this.learned) this.prompt = sentence();
    this.points = [];
    this.missing = false;
    this.learned = false;
  },
  take(message: FromTrial): void {
    if ('missing' in message) {
      this.missing = true;
      return;
    }
    if (this.learned && !message.learned) this.prompt = sentence(); // "Set normal again"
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
