import type { WarpSettings } from './types';

/**
 * Stable Web Audio pass-through stage.
 * The previous ScriptProcessor implementation could prevent reliable engine
 * startup on some browser/audio configurations. Keep the routing node alive and
 * transparent while the DSP is moved to a dedicated AudioWorklet.
 */
export class WarpPitchProcessor {
  readonly input: GainNode;
  readonly output: GainNode;
  private settings: WarpSettings;

  constructor(context: BaseAudioContext, settings: WarpSettings) {
    this.settings = { ...settings };
    this.input = context.createGain();
    this.output = context.createGain();
    this.input.connect(this.output);
  }

  configure(settings: WarpSettings) {
    this.settings = { ...settings };
    // Until the AudioWorklet DSP is installed, this stage stays unity-gain
    // and transparent so it cannot interrupt or mute the signal path.
    this.output.gain.setTargetAtTime(1, (this.input.context as BaseAudioContext).currentTime, 0.01);
  }

  dispose() {
    this.input.disconnect();
    this.output.disconnect();
  }
}
