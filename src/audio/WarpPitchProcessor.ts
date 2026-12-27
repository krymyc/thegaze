import type { WarpSettings } from './types';

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * Dual-head granular delay pitch shifter.
 * Uses two Hann-windowed read heads over a circular buffer. The read-head
 * velocity is derived from the selected equation's pitch ratio, so the
 * transformation changes pitch rather than merely changing gain or tone.
 *
 * ScriptProcessorNode is retained here for synchronous engine construction.
 * It is deprecated by the platform, but remains broadly supported; migrating
 * this processor to AudioWorklet requires making engine construction async.
 */
export class WarpPitchProcessor {
  readonly input: ScriptProcessorNode;
  readonly output: GainNode;
  private settings: WarpSettings;
  private readonly sampleRate: number;
  private readonly grainSamples: number;
  private readonly ringSize: number;
  private readonly ring: Float32Array[];
  private writeIndex = 0;
  private phase = 0;

  constructor(context: BaseAudioContext, settings: WarpSettings) {
    this.settings = { ...settings };
    this.sampleRate = context.sampleRate;
    this.grainSamples = Math.max(256, Math.round(this.sampleRate * 0.08));
    this.ringSize = Math.ceil(this.sampleRate * 3.2);
    this.ring = [new Float32Array(this.ringSize), new Float32Array(this.ringSize)];
    this.input = context.createScriptProcessor(1024, 2, 2);
    this.output = context.createGain();
    this.input.onaudioprocess = event => this.process(event);
    this.input.connect(this.output);
  }

  configure(settings: WarpSettings) {
    this.settings = { ...settings };
  }

  private pitchRatio(settings: WarpSettings, phase: number) {
    const x = clamp(settings.amount, -1, 1);
    if (x === 0) return 1;
    const magnitude = Math.abs(x);
    let curve = magnitude;
    switch (settings.equation) {
      case 'exponential':
        curve = Math.expm1(magnitude * 3) / Math.expm1(3);
        break;
      case 'logarithmic':
        curve = Math.log1p(magnitude * 9) / Math.log(10);
        break;
      case 'power':
        curve = Math.pow(magnitude, clamp(settings.power, 0.25, 5));
        break;
      case 'sine-fold':
        curve = Math.sin(magnitude * Math.PI * 0.5);
        break;
      case 'frequency-fold': {
        const folded = (magnitude * 4) % 2;
        curve = 1 - Math.abs(folded - 1);
        break;
      }
      case 'chaos': {
        let state = 0.15 + magnitude * 0.6 + phase * 0.25;
        const iterations = clamp(Math.round(settings.iterations), 1, 12);
        for (let i = 0; i < iterations; i++) state = clamp(settings.chaos * state * (1 - state), 0, 1);
        curve = state;
        break;
      }
      default:
        curve = magnitude;
    }
    const semitones = Math.sign(x) * curve * clamp(settings.range, 1, 48);
    return Math.pow(2, semitones / 12);
  }

  private read(channel: Float32Array, delay: number) {
    const position = (this.writeIndex - delay + this.ringSize) % this.ringSize;
    const index = Math.floor(position);
    const next = (index + 1) % this.ringSize;
    const fraction = position - index;
    return channel[index] * (1 - fraction) + channel[next] * fraction;
  }

  private process(event: AudioProcessingEvent) {
    const input = event.inputBuffer;
    const output = event.outputBuffer;
    const settings = this.settings;
    const active = settings.enabled && settings.mix > 0 && Math.abs(settings.amount) > 0.0001;
    const mix = active ? clamp(settings.mix, 0, 1) : 0;
    const frames = output.length;
    const grain = this.grainSamples;
    const grainSeconds = grain / this.sampleRate;

    for (let frame = 0; frame < frames; frame++) {
      const ratio = active ? this.pitchRatio(settings, this.phase) : 1;
      // d(delay)/dt = 1 - ratio. Two overlapping heads avoid a hard reset.
      const span = Math.min(this.sampleRate * 1.35, Math.abs(1 - ratio) * grain);
      const center = Math.max(grain * 1.5, span + grain);
      const phaseA = this.phase;
      const phaseB = (phaseA + 0.5) % 1;
      const delayA = center + (ratio >= 1 ? span * (1 - phaseA) : span * phaseA);
      const delayB = center + (ratio >= 1 ? span * (1 - phaseB) : span * phaseB);
      const windowA = 0.5 - 0.5 * Math.cos(2 * Math.PI * phaseA);
      const windowB = 0.5 - 0.5 * Math.cos(2 * Math.PI * phaseB);
      const windowSum = Math.max(0.0001, windowA + windowB);

      for (let channelIndex = 0; channelIndex < output.numberOfChannels; channelIndex++) {
        const source = input.getChannelData(Math.min(channelIndex, input.numberOfChannels - 1));
        const target = output.getChannelData(channelIndex);
        const ring = this.ring[Math.min(channelIndex, 1)];
        const sample = source[frame] ?? 0;
        ring[this.writeIndex] = sample;
        const shifted = (this.read(ring, delayA) * windowA + this.read(ring, delayB) * windowB) / windowSum;
        target[frame] = sample * (1 - mix) + shifted * mix;
      }

      this.writeIndex = (this.writeIndex + 1) % this.ringSize;
      this.phase += 1 / grain;
      if (this.phase >= 1) this.phase -= 1;
    }
  }

  dispose() {
    this.input.onaudioprocess = null;
    this.input.disconnect();
    this.output.disconnect();
  }
}
