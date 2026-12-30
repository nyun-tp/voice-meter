// What the ?size trial's worker has said, for the page.
import { CHART_SECONDS } from '../config';
import type { Frame } from '../types';
import type { FromTrial } from './sizeWorker';

export const SIZE_TRIAL = new URLSearchParams(location.search).has('size');

export const heard = {
  points: [] as Frame[], // the last CHART_SECONDS, with a position in place of the resonance
  missing: false, // the weights could not be loaded
  reset(): void {
    this.points = [];
    this.missing = false;
  },
  take(message: FromTrial): void {
    if ('missing' in message) {
      this.missing = true;
      return;
    }
    this.points.push(...message.points);
    const from = this.points[this.points.length - 1].t - CHART_SECONDS;
    while (this.points[0].t < from) this.points.shift();
  },
};
