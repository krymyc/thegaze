export type MusicalScale = 'chromatic' | 'major' | 'minor' | 'dorian' | 'phrygian' | 'lydian' | 'mixolydian' | 'locrian' | 'minor-pentatonic' | 'major-pentatonic';

export interface NoteMappingSettings {
  enabled: boolean;
  root: number;
  scale: MusicalScale;
  morph: number;
  spectralShift: number;
  tonalGravity: number;
  harmonicStructure: number;
}

export const SCALE_INTERVALS: Record<MusicalScale, number[]> = {
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  locrian: [0, 1, 3, 5, 6, 8, 10],
  'minor-pentatonic': [0, 3, 5, 7, 10],
  'major-pentatonic': [0, 2, 4, 7, 9],
};

/** Morphs an incoming MIDI note toward the nearest note in the selected scale. */
export function mapMidiNote(midi: number, settings: NoteMappingSettings): number {
  if (!settings.enabled || settings.scale === 'chromatic' || settings.morph <= 0) return midi;
  const intervals = SCALE_INTERVALS[settings.scale];
  const root = ((settings.root % 12) + 12) % 12;
  let nearest = midi;
  let distance = Number.POSITIVE_INFINITY;
  for (let octave = Math.floor(midi / 12) - 1; octave <= Math.ceil(midi / 12) + 1; octave++) {
    for (const interval of intervals) {
      const candidate = octave * 12 + root + interval;
      const delta = Math.abs(candidate - midi);
      if (delta < distance || (delta === distance && candidate < nearest)) {
        nearest = candidate;
        distance = delta;
      }
    }
  }
  const amount = Math.max(0, Math.min(1, settings.morph / 100));
  const scaleMapped = midi + (nearest - midi) * amount;
  const gravity = Math.max(0, Math.min(1, settings.tonalGravity / 100));
  if (gravity === 0) return scaleMapped;
  const octave = Math.floor(scaleMapped / 12);
  const roots = [root + (octave - 1) * 12, root + octave * 12, root + (octave + 1) * 12];
  const nearestRoot = roots.reduce((best, candidate) => Math.abs(candidate - scaleMapped) < Math.abs(best - scaleMapped) ? candidate : best);
  return scaleMapped + (nearestRoot - scaleMapped) * gravity;
}
