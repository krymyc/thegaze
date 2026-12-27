import type { AudioProcessor, EnvelopeSettings, FilterKind, OscillatorSettings, TemporalFractureSettings, Waveform } from './types';
import { WarpPitchProcessor } from './WarpPitchProcessor';

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

export class AudioWorkletProcessorAdapter<TConfig> implements AudioProcessor<TConfig> {
  readonly id: string;
  readonly input: AudioWorkletNode;
  readonly output: AudioWorkletNode;
  private constructor(id: string, node: AudioWorkletNode) { this.id = id; this.input = node; this.output = node; }
  static async create<TConfig>(context: AudioContext, id: string, moduleUrl: string, processorName: string) {
    await context.audioWorklet.addModule(moduleUrl);
    return new AudioWorkletProcessorAdapter<TConfig>(id, new AudioWorkletNode(context, processorName));
  }
  configure(config: TConfig) { this.input.port.postMessage({ type: 'configure', config }); }
  dispose() { this.input.port.postMessage({ type: 'dispose' }); this.input.disconnect(); this.input.port.close(); }
}

export class NativeFilterProcessor implements AudioProcessor<{ frequency: number; resonance: number; type: FilterKind }> {
  readonly id = 'dynamic-filter';
  readonly input: BiquadFilterNode;
  readonly output: BiquadFilterNode;
  constructor(context: BaseAudioContext) {
    this.input = context.createBiquadFilter(); this.output = this.input;
    this.input.type = 'lowpass'; this.input.frequency.value = 12000; this.input.Q.value = 0.7;
  }
  configure({ frequency, resonance, type }: { frequency: number; resonance: number; type: FilterKind }) {
    const t = this.input.context.currentTime;
    this.input.type = type;
    this.input.frequency.setTargetAtTime(clamp(frequency, 20, 20000), t, 0.025);
    this.input.Q.setTargetAtTime(clamp(resonance, 0.1, 18), t, 0.025);
  }
  dispose() { this.input.disconnect(); }
}

/** Time-domain effect: modulated micro-delay with a bounded feedback loop. */
export class TemporalFractureProcessor implements AudioProcessor<TemporalFractureSettings> {
  readonly id = 'temporal-fracture';
  readonly input: GainNode;
  readonly output: GainNode;
  private dry: GainNode;
  private delay: DelayNode;
  private wet: GainNode;
  private feedback: GainNode;
  private modulator: OscillatorNode;
  private modulationDepth: GainNode;
  private context: BaseAudioContext;

  constructor(context: BaseAudioContext) {
    this.context = context;
    this.input = context.createGain();
    this.output = context.createGain();
    this.dry = context.createGain();
    this.delay = context.createDelay(1.5);
    this.wet = context.createGain();
    this.feedback = context.createGain();
    this.modulator = context.createOscillator();
    this.modulationDepth = context.createGain();

    this.input.connect(this.dry);
    this.dry.connect(this.output);
    this.input.connect(this.delay);
    this.delay.connect(this.wet);
    this.wet.connect(this.output);
    this.delay.connect(this.feedback);
    this.feedback.connect(this.delay);
    this.modulator.connect(this.modulationDepth);
    this.modulationDepth.connect(this.delay.delayTime);
    this.modulator.type = 'sine';
    this.modulator.frequency.value = 1.7;
    this.delay.delayTime.value = 0.12;
    this.dry.gain.value = 1;
    this.wet.gain.value = 0;
    this.feedback.gain.value = 0;
    this.modulationDepth.gain.value = 0;
    this.modulator.start();
  }

  get delayTimeParam() { return this.delay.delayTime; }
  get rateParam() { return this.modulator.frequency; }

  configure(settings: TemporalFractureSettings) {
    const t = this.context.currentTime;
    const active = settings.enabled;
    const mix = active ? clamp(settings.mix, 0, 1) : 0;
    const fragment = clamp(settings.fragment, 0.015, 0.75);
    this.dry.gain.setTargetAtTime(1 - mix * 0.65, t, 0.025);
    this.wet.gain.setTargetAtTime(mix, t, 0.025);
    this.delay.delayTime.setTargetAtTime(fragment, t, 0.04);
    this.modulator.frequency.setTargetAtTime(clamp(settings.rate, 0.1, 18), t, 0.04);
    this.modulationDepth.gain.setTargetAtTime(active ? clamp(settings.scatter, 0, 0.22) : 0, t, 0.04);
    this.feedback.gain.setTargetAtTime(active ? clamp(settings.feedback, 0, 0.72) : 0, t, 0.04);
  }

  dispose() {
    try { this.modulator.stop(); } catch { /* already stopped */ }
    this.input.disconnect(); this.output.disconnect(); this.dry.disconnect(); this.delay.disconnect();
    this.wet.disconnect(); this.feedback.disconnect(); this.modulator.disconnect(); this.modulationDepth.disconnect();
  }
}

export class OscillatorVoice {
  readonly oscillator: OscillatorNode;
  readonly level: GainNode;
  private context: BaseAudioContext;
  private settings: OscillatorSettings | null = null;
  private waveSignature = '';
  constructor(context: BaseAudioContext, destination: AudioNode) {
    this.context = context; this.oscillator = context.createOscillator(); this.level = context.createGain();
    this.level.gain.value = 0;
    this.oscillator.connect(this.level); this.level.connect(destination); this.oscillator.start();
  }
  configure(settings: OscillatorSettings) {
    this.settings = settings;
    const now = this.context.currentTime;
    this.oscillator.frequency.setTargetAtTime(clamp(settings.frequency, 20, 20000), now, 0.02);
    this.level.gain.setTargetAtTime(settings.enabled ? clamp(settings.level, 0, 1) : 0, now, 0.02);
    const signature = `${settings.waveform}:${settings.phase}`;
    if (signature !== this.waveSignature) {
      this.oscillator.setPeriodicWave(makeWave(this.context, settings.waveform, settings.phase));
      this.waveSignature = signature;
    }
  }
  configureNote(settings: OscillatorSettings, frequency: number, glideSeconds = 0) {
    this.settings = settings;
    const now = this.context.currentTime;
    const targetFrequency = clamp(frequency, 20, 20000);
    if (glideSeconds > 0) this.oscillator.frequency.setTargetAtTime(targetFrequency, now, Math.max(0.001, glideSeconds));
    else {
      this.oscillator.frequency.cancelScheduledValues(now);
      this.oscillator.frequency.setValueAtTime(targetFrequency, now);
    }
    this.level.gain.cancelScheduledValues(now);
    this.level.gain.setValueAtTime(settings.enabled ? clamp(settings.level, 0, 0.35) : 0, now);
    const signature = `${settings.waveform}:${settings.phase}`;
    if (signature !== this.waveSignature) {
      this.oscillator.setPeriodicWave(makeWave(this.context, settings.waveform, settings.phase));
      this.waveSignature = signature;
    }
  }
  dispose() { try { this.oscillator.stop(); } catch { /* already stopped */ } this.oscillator.disconnect(); this.level.disconnect(); }
}

function makeWave(context: BaseAudioContext, shape: Waveform, degrees: number) {
  const real = new Float32Array(65), imag = new Float32Array(65), phase = degrees * Math.PI / 180;
  for (let n = 1; n < 65; n++) {
    let sine = 0;
    if (shape === 'sine') sine = n === 1 ? 1 : 0;
    if (shape === 'square' && n % 2 === 1) sine = 4 / (Math.PI * n);
    if (shape === 'sawtooth') sine = 2 * (n % 2 ? 1 : -1) / (Math.PI * n);
    if (shape === 'triangle' && n % 2 === 1) sine = 8 * (n % 4 === 1 ? 1 : -1) / (Math.PI * Math.PI * n * n);
    real[n] = sine * Math.sin(n * phase);
    imag[n] = sine * Math.cos(n * phase);
  }
  return context.createPeriodicWave(real, imag, { disableNormalization: false });
}

export class EnvelopeProcessor {
  readonly id = 'adsr-envelope';
  readonly input: GainNode;
  readonly output: GainNode;
  private context: BaseAudioContext;
  private settings: EnvelopeSettings = { enabled: true, attack: 0.03, decay: 0.25, sustain: 0.7, release: 0.4 };
  private enabled = true;
  private gateHeld = false;
  private releasing = false;

  constructor(context: BaseAudioContext) {
    this.context = context; this.input = context.createGain(); this.output = context.createGain();
    this.input.gain.value = 1; this.output.gain.value = 0;
    this.input.connect(this.output);
  }

  configure(settings: EnvelopeSettings) {
    // Parameter edits do not restart an active segment. Bypass is a true VCA
    // bypass: the source remains audible at unity gain while its ADSR is off.
    const wasEnabled = this.enabled;
    this.settings = { ...settings };
    this.enabled = settings.enabled;
    if (!this.enabled) {
      const time = this.context.currentTime;
      this.output.gain.cancelScheduledValues(time);
      this.output.gain.setTargetAtTime(1, time, 0.008);
    } else if (!wasEnabled) {
      const time = this.context.currentTime;
      this.output.gain.cancelScheduledValues(time);
      if (this.gateHeld) this.scheduleAttackDecay();
      else this.output.gain.setTargetAtTime(0, time, 0.008);
    }
  }

  private holdCurrentValue(time: number) {
    const parameter = this.output.gain;
    if (typeof parameter.cancelAndHoldAtTime === 'function') parameter.cancelAndHoldAtTime(time);
    else { parameter.cancelScheduledValues(time); parameter.setValueAtTime(parameter.value, time); }
  }

  private scheduleAttackDecay() {
    const parameter = this.output.gain;
    const time = this.context.currentTime;
    this.holdCurrentValue(time);
    const attack = clamp(this.settings.attack, 0.005, 8);
    const decay = clamp(this.settings.decay, 0.005, 8);
    parameter.linearRampToValueAtTime(1, time + attack);
    parameter.linearRampToValueAtTime(clamp(this.settings.sustain, 0, 1), time + attack + decay);
  }

  private scheduleRelease() {
    if (!this.enabled) { this.output.gain.setTargetAtTime(1, this.context.currentTime, 0.008); return; }
    const parameter = this.output.gain;
    const time = this.context.currentTime;
    this.holdCurrentValue(time);
    parameter.linearRampToValueAtTime(0, time + clamp(this.settings.release, 0.005, 12));
  }

  resetForNote() {
    const parameter = this.output.gain;
    const time = this.context.currentTime;
    parameter.cancelScheduledValues(time);
    parameter.setValueAtTime(0, time);
    this.gateHeld = false;
    this.releasing = false;
  }

  gateOn() {
    this.gateHeld = true;
    this.releasing = false;
    // Every note starts from a known zero level, independent of any previous
    // release automation left on this pooled voice.
    this.resetForNote();
    this.gateHeld = true;
    if (this.enabled) this.scheduleAttackDecay();
    else this.output.gain.setTargetAtTime(1, this.context.currentTime, 0.008);
  }

  gateOff() {
    this.gateHeld = false;
    this.releasing = true;
    if (this.enabled) this.scheduleRelease();
    else this.output.gain.setTargetAtTime(1, this.context.currentTime, 0.008);
  }

  dispose() { this.input.disconnect(); this.output.disconnect(); }
}

export interface SourceChainSettings {
  lfo: { enabled: boolean; waveform: OscillatorType; rate: number; depth: number };
  filter: { frequency: number; resonance: number; type: FilterKind };
  temporalFracture: TemporalFractureSettings;
  warp: WarpSettings;
}

/** Independent per-source processing path: LFO -> filter -> Temporal Fracture. */
export class SourceProcessingChain {
  readonly input: GainNode;
  readonly output: GainNode;
  readonly filter: NativeFilterProcessor;
  readonly temporalFracture: TemporalFractureProcessor;
  readonly warp: WarpPitchProcessor;
  private lfo: OscillatorNode;
  private lfoDepth: GainNode;
  private context: BaseAudioContext;

  constructor(context: BaseAudioContext) {
    this.context = context;
    this.input = context.createGain();
    this.output = context.createGain();
    this.filter = new NativeFilterProcessor(context);
    this.temporalFracture = new TemporalFractureProcessor(context);
    this.warp = new WarpPitchProcessor(context, { enabled: false, equation: 'linear', amount: 0, range: 24, mix: 1, power: 2, iterations: 4, chaos: 3.8 });
    this.lfo = context.createOscillator();
    this.lfoDepth = context.createGain();
    this.input.connect(this.warp.input);
    this.warp.output.connect(this.filter.input);
    this.filter.output.connect(this.temporalFracture.input);
    this.temporalFracture.output.connect(this.output);
    this.lfo.connect(this.lfoDepth);
    this.lfoDepth.connect(this.filter.input.frequency);
    this.lfo.frequency.value = 2;
    this.lfoDepth.gain.value = 0;
    this.lfo.start();
  }

  configure(settings: SourceChainSettings) {
    this.filter.configure(settings.filter);
    this.warp.configure(settings.warp);
    this.temporalFracture.configure(settings.temporalFracture);
    const now = this.context.currentTime;
    this.lfo.type = settings.lfo.waveform;
    this.lfo.frequency.setTargetAtTime(Math.max(0.01, settings.lfo.rate), now, 0.02);
    this.lfoDepth.gain.setTargetAtTime(settings.lfo.enabled ? Math.min(8000, settings.lfo.depth * settings.filter.frequency * 0.8) : 0, now, 0.03);
  }

  dispose() {
    try { this.lfo.stop(); } catch { /* already stopped */ }
    this.input.disconnect(); this.output.disconnect(); this.lfo.disconnect(); this.lfoDepth.disconnect();
    this.warp.dispose(); this.filter.dispose(); this.temporalFracture.dispose();
  }
}
