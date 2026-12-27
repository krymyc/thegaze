import type { WarpSettings } from './types';

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Real-time dual-grain pitch shifter. Time is preserved approximately; grain overlap can add texture. */
export class WarpPitchProcessor {
  readonly input: ScriptProcessorNode;
  readonly output: GainNode;
  private context: BaseAudioContext;
  private settings: WarpSettings;
  private ring: Float32Array[];
  private writeIndex = 0;
  private phase = 0;
  private readonly grainSize = 1024;
  private readonly ringSize = 32768;

  constructor(context: BaseAudioContext, settings: WarpSettings) {
    this.context = context;
    this.settings = { ...settings };
    this.input = context.createScriptProcessor(1024, 2, 2);
    this.output = context.createGain();
    this.ring = [new Float32Array(this.ringSize), new Float32Array(this.ringSize)];
    this.input.onaudioprocess = event => this.process(event);
    this.input.connect(this.output);
  }

  configure(settings: WarpSettings) { this.settings = { ...settings }; }

  private semitoneWarp(x: number, settings: WarpSettings, phase: number) {
    const amount = clamp(x, -1, 1);
    const range = clamp(settings.range, 1, 48);
    const sign = Math.sign(amount);
    const magnitude = Math.abs(amount);
    let curve = magnitude;
    switch (settings.equation) {
      case 'exponential': curve = Math.expm1(magnitude * 3) / Math.expm1(3); break;
      case 'logarithmic': curve = Math.log1p(magnitude * 9) / Math.log(10); break;
      case 'power': curve = Math.pow(magnitude, clamp(settings.power, 0.25, 5)); break;
      case 'sine-fold': curve = Math.sin(magnitude * Math.PI * 0.5); break;
      case 'frequency-fold': {
        const raw = magnitude * range;
        const period = range * 0.5;
        curve = period > 0 ? Math.abs(((raw + period) % (period * 2)) - period) / range : magnitude;
        break;
      }
      case 'chaos': {
        const iterations = Math.max(1, Math.min(12, Math.round(settings.iterations)));
        let state = 0.15 + magnitude * 0.6 + phase * 0.25;
        for (let i = 0; i < iterations; i++) state = clamp(settings.chaos * state * (1 - state), 0, 1);
        curve = state;
        break;
      }
      default: curve = magnitude;
    }
    const semitones = sign * curve * range;
    return Math.pow(2, semitones / 12);
  }

  private process(event: AudioProcessingEvent) {
    const input = event.inputBuffer;
    const output = event.outputBuffer;
    const channels = Math.min(2, output.numberOfChannels);
    const settings = this.settings;
    const active = settings.enabled && settings.mix > 0 && settings.amount !== 0;
    const grain = this.grainSize;
    for (let i = 0; i < output.length; i++) {
      const ratio = active ? this.semitoneWarp(settings.amount, settings, this.phase) : 1;
      const baseDelay = Math.min(this.ringSize - grain - 1, grain * Math.max(1.05, ratio) + 64);
      const phaseA = this.phase;
      const phaseB = (this.phase + 0.5) % 1;
      const delayA = baseDelay + phaseA * grain * (1 - ratio);
      const delayB = baseDelay + phaseB * grain * (1 - ratio);
      const readA = (this.writeIndex - Math.max(64, Math.min(this.ringSize - 1, delayA)) + this.ringSize) % this.ringSize;
      const readB = (this.writeIndex - Math.max(64, Math.min(this.ringSize - 1, delayB)) + this.ringSize) % this.ringSize;
      const indexA = Math.floor(readA), indexB = Math.floor(readB);
      const fracA = readA - indexA, fracB = readB - indexB;
      const winA = 0.5 - 0.5 * Math.cos(2 * Math.PI * phaseA);
      const winB = 0.5 - 0.5 * Math.cos(2 * Math.PI * phaseB);
      for (let channel = 0; channel < channels; channel++) {
        const source = input.getChannelData(Math.min(channel, input.numberOfChannels - 1));
        const target = output.getChannelData(channel);
        const ring = this.ring[channel];
        const sample = source[i] ?? 0;
        ring[this.writeIndex] = sample;
        const a = ring[indexA] * (1 - fracA) + ring[(indexA + 1) % this.ringSize] * fracA;
        const b = ring[indexB] * (1 - fracB) + ring[(indexB + 1) % this.ringSize] * fracB;
        const shifted = (a * winA + b * winB) / Math.max(0.001, winA + winB);
        target[i] = active ? sample * (1 - settings.mix) + shifted * settings.mix : sample;
      }
      this.writeIndex = (this.writeIndex + 1) % this.ringSize;
      this.phase += 1 / grain;
      if (this.phase >= 1) this.phase -= 1;
    }
  }

  dispose() { this.input.onaudioprocess = null; this.input.disconnect(); this.output.disconnect(); }
}
