import { EnvelopeProcessor, NativeFilterProcessor, OscillatorVoice } from './processors';
import type { EnvelopeSettings, FilterKind, OscillatorSettings } from './types';

export interface EngineSettings {
  oscillators: OscillatorSettings[];
  envelope: EnvelopeSettings;
  lfo: { enabled: boolean; waveform: OscillatorType; rate: number; depth: number };
  filter: { frequency: number; resonance: number; type: FilterKind };
  master: number;
  muted: boolean;
}

interface KeyboardVoice {
  key: string | null;
  held: boolean;
  noteFrequency: number;
  oscillators: OscillatorVoice[];
  envelope: EnvelopeProcessor;
  releaseTimer: ReturnType<typeof setTimeout> | null;
  age: number;
}

/** Explicit graph: source mixer -> ADSR VCA -> filter -> master -> stereo output. */
export class AudioEngine {
  private context: AudioContext;
  private sourceBus: GainNode;
  private voices: OscillatorVoice[];
  private keyboardVoices: KeyboardVoice[];
  private voiceAge = 0;
  private envelope: EnvelopeProcessor;
  private filter: NativeFilterProcessor;
  private compressor: DynamicsCompressorNode;
  private master: GainNode;
  private analyser: AnalyserNode;
  private lfo: OscillatorNode;
  private lfoDepth: GainNode;
  private microphone: MediaStream | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private fileSource: AudioBufferSourceNode | null = null;
  private buffer: AudioBuffer | null = null;
  private disposed = false;
  onStateChange: (() => void) | null = null;

  constructor() {
    if (typeof window === 'undefined' || !('AudioContext' in window)) {
      throw new Error('Web Audio is not available in this browser.');
    }
    this.context = new AudioContext({ latencyHint: 'interactive' });
    this.context.addEventListener('statechange', () => this.onStateChange?.());
    this.sourceBus = this.context.createGain();
    this.envelope = new EnvelopeProcessor(this.context);
    this.filter = new NativeFilterProcessor(this.context);
    this.compressor = this.context.createDynamicsCompressor();
    this.compressor.threshold.value = -4; this.compressor.knee.value = 0; this.compressor.ratio.value = 12;
    this.compressor.attack.value = 0.003; this.compressor.release.value = 0.15;
    this.master = this.context.createGain(); this.analyser = this.context.createAnalyser();
    this.analyser.fftSize = 1024;
    this.voices = Array.from({ length: 3 }, () => new OscillatorVoice(this.context, this.sourceBus));
    this.keyboardVoices = Array.from({ length: 9 }, () => {
      const mixer = this.context.createGain();
      const envelope = new EnvelopeProcessor(this.context);
      mixer.connect(envelope.input); envelope.output.connect(this.sourceBus);
      return {
        key: null, held: false, noteFrequency: 0,
        oscillators: Array.from({ length: 3 }, () => new OscillatorVoice(this.context, mixer)),
        envelope, releaseTimer: null, age: 0,
      };
    });
    this.lfo = this.context.createOscillator(); this.lfoDepth = this.context.createGain();
    this.lfo.connect(this.lfoDepth); this.lfoDepth.connect(this.filter.input.frequency); this.lfoDepth.gain.value = 0; this.lfo.start();
    this.sourceBus.connect(this.envelope.input); this.envelope.output.connect(this.filter.input);
    this.filter.output.connect(this.compressor); this.compressor.connect(this.master); this.master.connect(this.analyser); this.analyser.connect(this.context.destination);
  }
  get state() { return this.context.state; }
  get analyserNode() { return this.analyser; }
  async start() {
    this.assertAlive();
    // Calling resume directly from the click path is required by autoplay policy.
    await this.context.resume();
    if (this.context.state !== 'running') throw new Error('Audio could not start. Check browser audio permissions.');
    this.envelope.gateOn();
  }
  async stop() {
    if (this.disposed) return;
    this.releaseAllNotes(0.01);
    this.stopFile();
    this.envelope.gateOff();
    await this.disconnectMicrophone();
    if (this.context.state === 'running') await this.context.suspend();
  }
  configure(s: EngineSettings) {
    if (this.disposed) return;
    s.oscillators.forEach((v, i) => this.voices[i]?.configure(v));
    this.keyboardVoices.forEach(voice => {
      voice.envelope.configure(s.envelope);
      voice.oscillators.forEach((oscillator, i) => {
        const setting = s.oscillators[i];
        if (setting && voice.noteFrequency > 0) {
          oscillator.configureNote(setting, voice.noteFrequency * setting.frequency / 110);
        }
      });
    });
    this.envelope.configure(s.envelope); this.filter.configure(s.filter);
    const t = this.context.currentTime;
    this.lfo.type = s.lfo.waveform; this.lfo.frequency.setTargetAtTime(Math.max(0.01, s.lfo.rate), t, 0.02);
    this.lfoDepth.gain.setTargetAtTime(s.lfo.enabled ? Math.min(8000, s.lfo.depth * s.filter.frequency * 0.8) : 0, t, 0.03);
    // Keep headroom after the three independently leveled voices are mixed.
    this.master.gain.setTargetAtTime(s.muted ? 0 : Math.min(1, Math.max(0, s.master)), t, 0.025);
  }
  gateOn() { this.envelope.gateOn(); }
  gateOff() { this.envelope.gateOff(); }
  noteOn(key: string, frequency: number, settings: EngineSettings) {
    this.assertAlive();
    let voice = this.keyboardVoices.find(candidate => candidate.key === key && candidate.held);
    if (voice) return;
    voice = this.keyboardVoices.find(candidate => candidate.key === null)
      ?? this.keyboardVoices.reduce((oldest, candidate) => candidate.age < oldest.age ? candidate : oldest);
    if (voice.releaseTimer) clearTimeout(voice.releaseTimer);
    voice.releaseTimer = null;
    voice.key = key; voice.held = true; voice.noteFrequency = frequency; voice.age = ++this.voiceAge;
    voice.envelope.configure(settings.envelope);
    voice.oscillators.forEach((oscillator, i) => {
      const setting = settings.oscillators[i];
      if (setting) oscillator.configureNote(setting, frequency * setting.frequency / 110);
    });
    voice.envelope.gateOn();
  }
  noteOff(key: string, release: number) {
    const voice = this.keyboardVoices.find(candidate => candidate.key === key && candidate.held);
    if (!voice || !voice.held) return;
    voice.held = false;
    voice.envelope.gateOff();
    voice.releaseTimer = setTimeout(() => {
      if (voice.key === key && !voice.held) { voice.key = null; voice.noteFrequency = 0; voice.releaseTimer = null; }
    }, Math.max(5, Math.min(12000, release * 1000 + 30)));
  }
  releaseAllNotes(release: number) {
    this.keyboardVoices.forEach(voice => { if (voice.key && voice.held) this.noteOff(voice.key, release); });
  }
  async connectMicrophone(deviceId?: string) {
    this.assertAlive(); await this.start(); await this.disconnectMicrophone();
    const stream = await navigator.mediaDevices.getUserMedia({ audio: deviceId ? { deviceId: { exact: deviceId } } : true });
    this.microphone = stream; this.micSource = this.context.createMediaStreamSource(stream); this.micSource.connect(this.sourceBus);
  }
  async disconnectMicrophone() {
    this.micSource?.disconnect(); this.micSource = null;
    this.microphone?.getTracks().forEach(track => track.stop()); this.microphone = null;
  }
  async loadFile(file: File) {
    this.assertAlive(); const bytes = await file.arrayBuffer(); this.buffer = await this.context.decodeAudioData(bytes);
  }
  async playFile(onEnded?: () => void) {
    if (!this.buffer) throw new Error('Load an audio file first.');
    await this.start(); this.stopFile();
    const source = this.context.createBufferSource(); source.buffer = this.buffer; source.connect(this.sourceBus);
    source.onended = () => {
      if (this.fileSource === source) { this.fileSource = null; this.envelope.gateOff(); onEnded?.(); }
      source.disconnect();
    };
    this.fileSource = source; source.start();
  }
  stopFile() { if (!this.fileSource) return; this.fileSource.onended = null; try { this.fileSource.stop(); } catch { /* already ended */ } this.fileSource.disconnect(); this.fileSource = null; }
  readLevel() {
    const data = new Float32Array(this.analyser.fftSize); this.analyser.getFloatTimeDomainData(data);
    let sum = 0; for (const sample of data) sum += sample * sample;
    return Math.sqrt(sum / data.length);
  }
  async dispose() {
    if (this.disposed) return; this.disposed = true;
    await this.disconnectMicrophone(); this.stopFile(); this.voices.forEach(v => v.dispose());
    this.keyboardVoices.forEach(voice => {
      if (voice.releaseTimer) clearTimeout(voice.releaseTimer);
      voice.oscillators.forEach(oscillator => oscillator.dispose()); voice.envelope.dispose();
    });
    try { this.lfo.stop(); } catch { /* already stopped */ }
    this.lfo.disconnect(); this.lfoDepth.disconnect(); this.envelope.dispose(); this.filter.dispose();
    this.sourceBus.disconnect(); this.compressor.disconnect(); this.master.disconnect(); this.analyser.disconnect(); await this.context.close();
  }
  private assertAlive() { if (this.disposed) throw new Error('Audio engine has been disposed.'); }
}
