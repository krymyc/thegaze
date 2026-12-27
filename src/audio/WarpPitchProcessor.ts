import type { WarpSettings } from './types';

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * Dual-head granular pitch shifter.
 * Bypass is a literal direct GainNode connection: the ScriptProcessor is
 * disconnected from BOTH sides and cannot add a processing quantum to audio.
 */
export class WarpPitchProcessor {
  readonly input: GainNode;
  readonly output: GainNode;
  private readonly processor: ScriptProcessorNode;
  private readonly wet: GainNode;
  private readonly dry: GainNode;
  private settings: WarpSettings;
  private readonly sampleRate: number;
  private readonly grainSamples: number;
  private readonly ringSize: number;
  private readonly ring: Float32Array[];
  private writeIndex = 0;
  private phase = 0;
  private processingConnected = false;

  constructor(context: BaseAudioContext, settings: WarpSettings) {
    this.settings = { ...settings };
    this.sampleRate = context.sampleRate;
    this.grainSamples = Math.max(256, Math.round(this.sampleRate * 0.08));
    this.ringSize = Math.ceil(this.sampleRate * 3.2);
    this.ring = [new Float32Array(this.ringSize), new Float32Array(this.ringSize)];
    this.input = context.createGain();
    this.output = context.createGain();
    this.processor = context.createScriptProcessor(256, 2, 2);
    this.wet = context.createGain();
    this.dry = context.createGain();
    this.processor.onaudioprocess = event => this.process(event);
    this.configure(settings);
  }

  configure(settings: WarpSettings) {
    this.settings = { ...settings };
    const active = settings.enabled && settings.mix > 0 && Math.abs(settings.amount) > 0.0001;
    const now = this.input.context.currentTime;
    const mix = active ? clamp(settings.mix, 0, 1) : 0;

    if (active && !this.processingConnected) {
      // Remove the direct path before inserting the block-based processor.
      this.input.disconnect(this.output);
      this.input.connect(this.dry);
      this.dry.connect(this.output);
      this.input.connect(this.processor);
      this.processor.connect(this.wet);
      this.wet.connect(this.output);
      this.processingConnected = true;
    } else if (!active && this.processingConnected) {
      // Remove the ScriptProcessor from the signal graph completely.
      this.input.disconnect(this.processor);
      this.processor.disconnect(this.wet);
      this.wet.disconnect(this.output);
      this.input.disconnect(this.dry);
      this.dry.disconnect(this.output);
      this.input.connect(this.output);
      this.processingConnected = false;
    } else if (!active && !this.processingConnected) {
      // Keep bypass as a single direct edge, even after repeated UI updates.
      try { this.input.disconnect(this.output); } catch { /* not connected yet */ }
      this.input.connect(this.output);
    }

    if (active) {
      this.dry.gain.setTargetAtTime(1 - mix, now, 0.008);
      this.wet.gain.setTargetAtTime(mix, now, 0.008);
    }
  }

  private pitchRatio(settings: WarpSettings, phase: number) {
    const x = clamp(settings.amount, -1, 1);
    if (x === 0) return 1;
    const magnitude = Math.abs(x);
    let curve = magnitude;
    switch (settings.equation) {
      case 'exponential': curve = Math.expm1(magnitude * 3) / Math.expm1(3); break;
      case 'logarithmic': curve = Math.log1p(magnitude * 9) / Math.log(10); break;
      case 'power': curve = Math.pow(magnitude, clamp(settings.power, 0.25, 5)); break;
      case 'sine-fold': curve = Math.sin(magnitude * Math.PI * 0.5); break;
      case 'frequency-fold': {
        const folded = (magnitude * 4) % 2;
        curve = 1 - Math.abs(folded - 1);
        break;
      }
      case 'chaos': {
        let state = 0.15 + magnitude * 0.6 + phase * 0.25;
        for (let i = 0; i < clamp(Math.round(settings.iterations), 1, 12); i++) state = clamp(settings.chaos * state * (1 - state), 0, 1);
        curve = state;
        break;
      }
      default: curve = magnitude;
    }
    return Math.pow(2, Math.sign(x) * curve * clamp(settings.range, 1, 48) / 12);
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
    const frames = output.length;
    const grain = this.grainSamples;

    for (let frame = 0; frame < frames; frame++) {
      const ratio = this.pitchRatio(settings, this.phase);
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
        ring[this.writeIndex] = source[frame] ?? 0;
        target[frame] = (this.read(ring, delayA) * windowA + this.read(ring, delayB) * windowB) / windowSum;
      }

      this.writeIndex = (this.writeIndex + 1) % this.ringSize;
      this.phase += 1 / grain;
      if (this.phase >= 1) this.phase -= 1;
    }
  }

  dispose() {
    this.input.disconnect();
    this.processor.onaudioprocess = null;
    this.processor.disconnect();
    this.wet.disconnect();
    this.dry.disconnect();
    this.output.disconnect();
  }
}
