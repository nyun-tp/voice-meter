import type { FromWorker, ToWorker } from '../types';
import { Analyzer } from './analyzer';

let analyzer: Analyzer | undefined;

self.onmessage = ({ data }: MessageEvent<ToWorker>) => {
  if (data.type === 'start') {
    analyzer = new Analyzer(data.sampleRate, data.micSampleRate);
    return;
  }
  const frames = analyzer?.push(data.samples);
  if (frames?.length) self.postMessage({ type: 'frames', frames } satisfies FromWorker);
};
