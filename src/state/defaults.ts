import type { EngineSettings } from '../audio/AudioEngine';

export const defaultSettings: EngineSettings = {
  oscillators: [
    { frequency: 110, waveform: 'sine', phase: 0, level: 0.35, enabled: true },
    { frequency: 164.81, waveform: 'triangle', phase: 0, level: 0.25, enabled: false },
    { frequency: 220, waveform: 'sawtooth', phase: 0, level: 0.2, enabled: false },
  ],
  envelope: { enabled: true, attack: 0.03, decay: 0.25, sustain: 0.7, release: 0.4 },
  sourceEnvelopes: {
    osc1: { enabled: true, attack: 0.03, decay: 0.25, sustain: 0.7, release: 0.4 },
    osc2: { enabled: true, attack: 0.03, decay: 0.25, sustain: 0.7, release: 0.4 },
    osc3: { enabled: true, attack: 0.03, decay: 0.25, sustain: 0.7, release: 0.4 },
    input: { enabled: true, attack: 0.01, decay: 0.15, sustain: 1, release: 0.2 },
    sampler: { enabled: true, attack: 0.01, decay: 0.15, sustain: 1, release: 0.2 },
  },
  lfo: { enabled: false, waveform: 'sine', rate: 2, depth: 0 },
  filter: { frequency: 12000, resonance: 0.7, type: 'lowpass' },
  temporalFracture: { enabled: false, rate: 3.2, fragment: 0.12, scatter: 0.035, feedback: 0.28, mix: 0.35 },
  globalWarp: { enabled: false, equation: 'linear', amount: 0, range: 24, mix: 1, power: 2, iterations: 4, chaos: 3.8 },
  noteMapping: { enabled: true, root: 0, scale: 'minor', morph: 100, spectralShift: 0, tonalGravity: 0, harmonicStructure: 0 },
  sourceMorphogenesis: { osc1: { enabled: true, root: 0, scale: 'minor', morph: 100, spectralShift: 0, tonalGravity: 0, harmonicStructure: 0 }, osc2: { enabled: true, root: 0, scale: 'minor', morph: 100, spectralShift: 0, tonalGravity: 0, harmonicStructure: 0 }, osc3: { enabled: true, root: 0, scale: 'minor', morph: 100, spectralShift: 0, tonalGravity: 0, harmonicStructure: 0 } },
  sourceProcessing: { osc1: { lfo: { enabled: false, waveform: 'sine' as OscillatorType, rate: 2, depth: 0 }, filter: { frequency: 12000, resonance: 0.7, type: 'lowpass' as const }, temporalFracture: { enabled: false, rate: 3.2, fragment: 0.12, scatter: 0.035, feedback: 0.28, mix: 0.35 }, warp: { enabled: false, equation: 'linear', amount: 0, range: 24, mix: 1, power: 2, iterations: 4, chaos: 3.8 } }, osc2: { lfo: { enabled: false, waveform: 'sine' as OscillatorType, rate: 2, depth: 0 }, filter: { frequency: 12000, resonance: 0.7, type: 'lowpass' as const }, temporalFracture: { enabled: false, rate: 3.2, fragment: 0.12, scatter: 0.035, feedback: 0.28, mix: 0.35 }, warp: { enabled: false, equation: 'linear', amount: 0, range: 24, mix: 1, power: 2, iterations: 4, chaos: 3.8 } }, osc3: { lfo: { enabled: false, waveform: 'sine' as OscillatorType, rate: 2, depth: 0 }, filter: { frequency: 12000, resonance: 0.7, type: 'lowpass' as const }, temporalFracture: { enabled: false, rate: 3.2, fragment: 0.12, scatter: 0.035, feedback: 0.28, mix: 0.35 }, warp: { enabled: false, equation: 'linear', amount: 0, range: 24, mix: 1, power: 2, iterations: 4, chaos: 3.8 } }, input: { lfo: { enabled: false, waveform: 'sine' as OscillatorType, rate: 2, depth: 0 }, filter: { frequency: 12000, resonance: 0.7, type: 'lowpass' as const }, temporalFracture: { enabled: false, rate: 3.2, fragment: 0.12, scatter: 0.035, feedback: 0.28, mix: 0.35 }, warp: { enabled: false, equation: 'linear', amount: 0, range: 24, mix: 1, power: 2, iterations: 4, chaos: 3.8 } }, sampler: { lfo: { enabled: false, waveform: 'sine' as OscillatorType, rate: 2, depth: 0 }, filter: { frequency: 12000, resonance: 0.7, type: 'lowpass' as const }, temporalFracture: { enabled: false, rate: 3.2, fragment: 0.12, scatter: 0.035, feedback: 0.28, mix: 0.35 }, warp: { enabled: false, equation: 'linear', amount: 0, range: 24, mix: 1, power: 2, iterations: 4, chaos: 3.8 } } },
  master: 0.7, muted: false,
};
