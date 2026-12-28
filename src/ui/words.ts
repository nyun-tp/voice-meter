// The words for measures, zones and values, shared by the charts and the clip list.
import { LIVE, type Look } from '../look';
import { score, subRange, zoneOf } from '../scoring';
import type { Measure, Zone } from '../types';
import { ENDS } from './draw';

export const ZONE_WORDS: Record<Zone, string> = { masculine: 'Masculine', androgynous: 'Androgynous', feminine: 'Feminine' };
export const NAMES: Record<Measure, string> = {
  pitch: 'Pitch',
  resonance: 'Resonance',
  intonation: 'Intonation',
  weight: 'Vocal weight',
};

/** A value with its unit, and where it sits in the chart's own end words. */
export function describe(measure: Measure, value: number, small: boolean, look: Look = LIVE): [string, string] {
  if (measure === 'pitch') {
    const hz = Math.round(value);
    return [`${hz} Hz`, `${subRange(hz, look)} range`];
  }
  const zone = zoneOf(score(measure, value, look), look);
  const word = zone === 'androgynous' ? 'medium' : ENDS[measure][zone === 'feminine' ? 0 : 1].toLowerCase();
  const n = Math.round(value);
  if (measure === 'resonance') return [`${n} Hz${small ? '' : ' spacing'}`, word];
  if (measure === 'intonation') return [`${n} semitone${n === 1 ? '' : 's'}`, word];
  return [`${n} dB`, word];
}
