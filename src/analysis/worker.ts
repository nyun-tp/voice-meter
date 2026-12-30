import type { FromWorker, ToWorker } from '../types';
import { Analyzer } from './analyzer';

let analyzer: Analyzer | undefined;

self.onmessage = ({ data }: MessageEvent<ToWorker>) => {
  if (data.type === 'start') {
    analyzer = new Analyzer(data.sampleRate, data.micSampleRate);
    return;
  }
  if (data.type === 'gate') {
    if (analyzer) analyzer.gate = data.db;
    return;
  }
  const frames = analyzer?.push(data.samples);
  if (frames?.length) {
    const { level, auto } = analyzer!;
    self.postMessage({ type: 'frames', frames, level, auto } satisfies FromWorker);
  }
};
