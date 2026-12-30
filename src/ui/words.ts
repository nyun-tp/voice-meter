// The words for measures, zones and values, shared by the charts and the clip list.
import { LIVE, type Look } from '../look';
import { score, subRange, zoneOf } from '../scoring';
import type { Measure, Zone } from '../types';
import { ENDS } from './draw';

export const ZONE_WORDS: Record<Zone, string> = { masculine: 'Masculine', androgynous: 'Androgynous', feminine: 'Feminine' };
export const NAMES: Record<Measure, string> = {
  pitch: 'Pitch',
  resonance: 'Size',
  intonation: 'Intonation',
  weight: 'Vocal weight',
};

/** A value with its unit, and where it sits in the chart's own end words. */
export function describe(measure: Measure, value: number, small: boolean, look: Look = LIVE): [string, string] {
  if (measure === 'pitch') {
    const hz = Math.round(value);
    // In the chart's grey band the zone is the word; a sub-range name beside it would read as a disagreement.
    const andro = zoneOf(score(measure, hz, look), look) === 'androgynous';
    return [`${hz} Hz`, andro ? 'androgynous' : `${subRange(hz, look)} range`];
  }
  const n = Math.round(value);
  const zone = zoneOf(score(measure, n, look), look); // of the number shown, so the two agree
  const word = zone === 'androgynous' ? 'medium' : ENDS[measure][zone === 'feminine' ? 0 : 1].toLowerCase();
  if (measure === 'resonance') return [`${n} Hz${small ? '' : ' spacing'}`, word];
  if (measure === 'intonation') return [`${n} semitone${n === 1 ? '' : 's'}`, word];
  return [`${n} dB`, word];
}
