export type Waveform = 'sine' | 'triangle' | 'sawtooth' | 'square';
export type FilterKind = 'lowpass' | 'highpass' | 'bandpass' | 'notch';
export type ModuleStatus = 'architectural' | 'available';

export interface AudioProcessor<TConfig = unknown> {
  readonly id: string;
  readonly input: AudioNode;
  readonly output: AudioNode;
  configure(config: TConfig): void;
  dispose(): void;
}

export interface OscillatorSettings {
  frequency: number;
  waveform: Waveform;
  phase: number;
  level: number;
  enabled: boolean;
}

export interface EnvelopeSettings {
  enabled: boolean;
  attack: number;
  decay: number;
  sustain: number;
  release: number;
}

export interface TemporalFractureSettings {
  enabled: boolean;
  rate: number;
  fragment: number;
  scatter: number;
  feedback: number;
  mix: number;
}

export type { MusicalScale, NoteMappingSettings } from './NoteMapping';

export type WarpEquation = 'linear' | 'exponential' | 'logarithmic' | 'power' | 'sine-fold' | 'frequency-fold' | 'chaos';
export interface WarpSettings {
  enabled: boolean;
  equation: WarpEquation;
  amount: number;
  range: number;
  mix: number;
  power: number;
  iterations: number;
  chaos: number;
}
