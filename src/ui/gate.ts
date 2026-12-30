// The mic level line: kept beside the view choice, and watched for one that nothing reaches.
import { loudEnough } from '../analysis/pitch';
import { MIC_BAR_DBFS, UNHEARD_AFTER_S } from '../config';

const KEY = 'voice-meter:mic-gate';

/** The line the user set, in dBFS; null, which is automatic, when none or nonsense is kept. */
export function loadGate(): number | null {
  try {
    const stored = localStorage.getItem(KEY);
    const db = stored?.trim() ? Number(stored) : NaN;
    return db >= MIC_BAR_DBFS[0] && db <= MIC_BAR_DBFS[1] ? db : null;
  } catch {
    return null;
  }
}

export function saveGate(db: number | null): void {
  try {
    if (db === null) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, String(db));
  } catch {
    // Storage is off; the choice lasts until the page closes.
  }
}

/**
 * Whether sound has been heard, loud enough for the automatic rule, but nothing has reached the set line for
 * UNHEARD_AFTER_S. A quiet room alone does not count.
 */
export function unheard(
  watch: { line: number | null; from: number; sounded: boolean },
  nowMs: number,
  level: number,
  gate: number | null,
  auto: number,
): boolean {
  if (gate === null || watch.line !== gate || loudEnough(level, gate, auto)) {
    Object.assign(watch, { line: gate, from: nowMs, sounded: false });
    return false;
  }
  watch.sounded ||= loudEnough(level, null, auto);
  return watch.sounded && nowMs - watch.from >= UNHEARD_AFTER_S * 1000;
}
