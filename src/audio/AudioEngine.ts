import { EnvelopeProcessor, NativeFilterProcessor, OscillatorVoice, TemporalFractureProcessor, SourceProcessingChain } from './processors';
import { AudioRoutingMatrix } from './AudioRoutingMatrix';
import { ModulationMatrix } from './ModulationMatrix';
import type { EnvelopeSettings, FilterKind, OscillatorSettings, TemporalFractureSettings, WarpSettings } from './types';
import { mapMidiNote, type NoteMappingSettings } from './NoteMapping';

export interface EngineSettings {
  oscillators: OscillatorSettings[];
  envelope: EnvelopeSettings;
  sourceEnvelopes: { osc1: EnvelopeSettings; osc2: EnvelopeSettings; osc3: EnvelopeSettings; input: EnvelopeSettings; sampler: EnvelopeSettings };
  lfo: { enabled: boolean; waveform: OscillatorType; rate: number; depth: number };
  filter: { frequency: number; resonance: number; type: FilterKind };
  temporalFracture: TemporalFractureSettings;
  noteMapping: NoteMappingSettings;
  globalWarp: WarpSettings;
  sourceMorphogenesis: { osc1: NoteMappingSettings; osc2: NoteMappingSettings; osc3: NoteMappingSettings };
  sourceProcessing: Record<'osc1' | 'osc2' | 'osc3' | 'input' | 'sampler', { lfo: { enabled: boolean; waveform: OscillatorType; rate: number; depth: number }; filter: { frequency: number; resonance: number; type: FilterKind }; temporalFracture: TemporalFractureSettings; warp: WarpSettings }>;
  master: number;
  muted: boolean;
}

interface KeyboardVoice {
  key: string | null;
  held: boolean;
  noteFrequency: number;
  oscillators: OscillatorVoice[];
  envelopes: EnvelopeProcessor[];
  releaseTimer: ReturnType<typeof setTimeout> | null;
  age: number;
  releaseDuration: number;
}

/** Polyphonic note voices and external-source envelope feed a shared processor chain. */
export class AudioEngine {
  private context: AudioContext;
  private sourceBus: GainNode;
  private inputEnvelope: EnvelopeProcessor;
  private samplerEnvelope: EnvelopeProcessor;
  private keyboardVoices: KeyboardVoice[];
  private voiceAge = 0;
  private oscillatorSettings: OscillatorSettings[] = [];
  private envelope: EnvelopeProcessor;
  private filter: NativeFilterProcessor;
  private temporalFracture: TemporalFractureProcessor;
  private globalWarp: WarpPitchProcessor;
  private sourceChains: Record<'osc1' | 'osc2' | 'osc3' | 'input' | 'sampler', SourceProcessingChain>;
  readonly audioMatrix: AudioRoutingMatrix;
  readonly modulationMatrix: ModulationMatrix;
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
    if (typeof window === 'undefined' || !('AudioContext' in window)) throw new Error('Web Audio is not available in this browser.');
    this.context = new AudioContext({ latencyHint: 'interactive' });
    this.context.addEventListener('statechange', () => this.onStateChange?.());
    this.sourceBus = this.context.createGain();
    this.envelope = new EnvelopeProcessor(this.context);
    this.inputEnvelope = new EnvelopeProcessor(this.context);
    this.samplerEnvelope = new EnvelopeProcessor(this.context);
    this.filter = new NativeFilterProcessor(this.context);
    this.temporalFracture = new TemporalFractureProcessor(this.context);
    this.globalWarp = new WarpPitchProcessor(this.context, { enabled: false, equation: 'linear', amount: 0, range: 24, mix: 1, power: 2, iterations: 4, chaos: 3.8 });
    this.sourceChains = { osc1: new SourceProcessingChain(this.context), osc2: new SourceProcessingChain(this.context), osc3: new SourceProcessingChain(this.context), input: new SourceProcessingChain(this.context), sampler: new SourceProcessingChain(this.context) };
    this.audioMatrix = new AudioRoutingMatrix(this.context);
    this.modulationMatrix = new ModulationMatrix(this.context);
    this.compressor = this.context.createDynamicsCompressor();
    this.compressor.threshold.value = -4; this.compressor.knee.value = 0; this.compressor.ratio.value = 12;
    this.compressor.attack.value = 0.003; this.compressor.release.value = 0.15;
    this.master = this.context.createGain(); this.analyser = this.context.createAnalyser();
    this.analyser.fftSize = 1024;

    this.keyboardVoices = Array.from({ length: 9 }, () => {
      const sources = Array.from({ length: 3 }, () => {
        const mixer = this.context.createGain();
        const envelope = new EnvelopeProcessor(this.context);
        mixer.connect(envelope.input);
        return { oscillator: new OscillatorVoice(this.context, mixer), envelope };
      });
      return {
        key: null, held: false, noteFrequency: 0,
        oscillators: sources.map(source => source.oscillator),
        envelopes: sources.map(source => source.envelope),
        releaseTimer: null, age: 0, releaseDuration: 0.4,
      };
    });

    this.lfo = this.context.createOscillator(); this.lfoDepth = this.context.createGain();
    this.lfo.connect(this.lfoDepth); this.lfoDepth.connect(this.filter.input.frequency); this.lfoDepth.gain.value = 0; this.lfo.start();

    this.registerMatrixEndpoints();
    this.audioMatrix.connect('global-pre', 'source.mix', 'envelope.global.in');
    this.audioMatrix.connect('global-warp-in', 'envelope.global.out', 'global.warp.in');
    this.audioMatrix.connect('global-filter', 'global.warp.out', 'filter.in');
    this.audioMatrix.connect('filter-fracture', 'filter.out', 'temporal-fracture.in');
    this.audioMatrix.connect('fracture-compressor', 'temporal-fracture.out', 'compressor.in');
    this.audioMatrix.connect('compressor-master', 'compressor.out', 'master.out');
    this.audioMatrix.connect('master-analyser', 'master.out', 'analyser.in');
    this.audioMatrix.connect('analyser-output', 'analyser.out', 'audio.destination');
  }

  private registerMatrixEndpoints() {
    this.audioMatrix.register('source.mix', this.sourceBus);
    this.audioMatrix.register('envelope.global.in', this.envelope.input);
    this.audioMatrix.register('envelope.global.out', this.envelope.output);
    this.audioMatrix.register('global.warp.in', this.globalWarp.input);
    this.audioMatrix.register('global.warp.out', this.globalWarp.output);
    this.audioMatrix.register('filter.in', this.filter.input);
    this.audioMatrix.register('filter.out', this.filter.output);
    this.audioMatrix.register('temporal-fracture.in', this.temporalFracture.input);
    this.audioMatrix.register('temporal-fracture.out', this.temporalFracture.output);
    this.audioMatrix.register('compressor.in', this.compressor);
    this.audioMatrix.register('compressor.out', this.compressor);
    this.audioMatrix.register('master.out', this.master);
    this.audioMatrix.register('analyser.in', this.analyser);
    this.audioMatrix.register('analyser.out', this.analyser);
    this.audioMatrix.register('audio.destination', this.context.destination);
    this.audioMatrix.register('source.input.in', this.inputEnvelope.input);
    this.audioMatrix.register('source.sampler.in', this.samplerEnvelope.input);
    this.audioMatrix.register('source.input', this.inputEnvelope.output);
    this.audioMatrix.register('source.sampler', this.samplerEnvelope.output);
    (['osc1','osc2','osc3','input','sampler'] as const).forEach(source => {
      const chain = this.sourceChains[source];
      this.audioMatrix.register(`source.${source}.chain.in`, chain.input);
      this.audioMatrix.register(`source.${source}.chain.out`, chain.output);
      this.audioMatrix.connect(`source.${source}.chain-to-mix`, `source.${source}.chain.out`, 'source.mix');
    });
    this.audioMatrix.connect('input-to-chain', 'source.input', 'source.input.chain.in');
    this.audioMatrix.connect('sampler-to-chain', 'source.sampler', 'source.sampler.chain.in');
    this.modulationMatrix.registerSource('lfo.1', this.lfo, 'bipolar');
    this.modulationMatrix.registerSource('adsr.global', this.envelope.output, 'unipolar');
    this.modulationMatrix.registerSource('adsr.input', this.inputEnvelope.output, 'unipolar');
    this.modulationMatrix.registerSource('adsr.sampler', this.samplerEnvelope.output, 'unipolar');
    this.modulationMatrix.registerSource('audio.mix', this.sourceBus, 'bipolar');
    this.modulationMatrix.registerSource('processor.temporal-fracture', this.temporalFracture.output, 'bipolar');
    this.modulationMatrix.registerParameter('filter.cutoff', this.filter.input.frequency, { minimum: 20, maximum: 20000 });
    this.modulationMatrix.registerParameter('filter.resonance', this.filter.input.Q, { minimum: 0.1, maximum: 18 });
    this.modulationMatrix.registerParameter('temporal-fracture.delay', this.temporalFracture.delayTimeParam, { minimum: 0.015, maximum: 0.75 });
    this.modulationMatrix.registerParameter('temporal-fracture.rate', this.temporalFracture.rateParam, { minimum: 0.1, maximum: 18 });
    
    this.keyboardVoices.forEach((voice, voiceIndex) => {
      voice.envelopes.forEach((envelope, sourceIndex) => {
        const id = `voice.${voiceIndex}.osc${sourceIndex + 1}.envelope`;
        const route = `voice.${voiceIndex}.osc${sourceIndex + 1}.to-mix`;
        this.audioMatrix.register(id, envelope.output);
        this.audioMatrix.connect(route, id, `source.osc${sourceIndex + 1}.chain.in`);
        this.modulationMatrix.registerSource(id, envelope.output, 'unipolar');
        const oscillator = voice.oscillators[sourceIndex];
        this.modulationMatrix.registerParameter(`${id}.attack-level`, envelope.output.gain, { minimum: 0, maximum: 1 });
        this.modulationMatrix.registerParameter(`${id}.frequency`, oscillator.oscillator.frequency, { minimum: 20, maximum: 20000 });
        this.modulationMatrix.registerParameter(`${id}.level`, oscillator.level.gain, { minimum: 0, maximum: 0.35 });
      });
    });
  }

  registerModulationSource(id: string, node: AudioNode) {
    this.modulationMatrix.registerSource(id, node);
  }

  registerModulationParameter(id: string, parameter: AudioParam, minimum: number, maximum: number) {
    this.modulationMatrix.registerParameter(id, parameter, { minimum, maximum });
  }

  get state() { return this.context.state; }
  get analyserNode() { return this.analyser; }

  async start() {
    this.assertAlive();
    const wasRunning = this.context.state === 'running';
    if (!wasRunning) await this.context.resume();
    if (this.context.state !== 'running') throw new Error('Audio could not start. Check browser audio permissions.');
    if (!wasRunning) this.envelope.gateOn();
  }

  async stop() {
    if (this.disposed) return;
    this.releaseAllNotes(0.01); this.stopFile(); this.envelope.gateOff();
    await this.disconnectMicrophone();
    if (this.context.state === 'running') await this.context.suspend();
  }

  configure(s: EngineSettings) {
    if (this.disposed) return;
    this.keyboardVoices.forEach(voice => voice.envelopes.forEach((envelope, index) => envelope.configure([s.sourceEnvelopes.osc1, s.sourceEnvelopes.osc2, s.sourceEnvelopes.osc3][index])));
    this.inputEnvelope.configure(s.sourceEnvelopes.input);
    this.samplerEnvelope.configure(s.sourceEnvelopes.sampler);
    // Only touch oscillator nodes when oscillator parameters actually changed.
    // ADSR and processor edits therefore cannot restart or disturb active oscillators.
    s.oscillators.forEach((setting, index) => {
      const previous = this.oscillatorSettings[index];
      const changed = !previous || previous.frequency !== setting.frequency
        || previous.waveform !== setting.waveform || previous.phase !== setting.phase
        || previous.level !== setting.level || previous.enabled !== setting.enabled;
      if (!changed) return;
      this.keyboardVoices.forEach(voice => {
        if (voice.noteFrequency > 0) {
          (() => {
            const originalRatio = setting.frequency / 110;
            const sourceMapping = s.sourceMorphogenesis[['osc1','osc2','osc3'][index] as 'osc1'|'osc2'|'osc3'] ?? s.noteMapping;
            const harmonicAmount = sourceMapping.enabled ? Math.max(0, Math.min(1, sourceMapping.harmonicStructure / 100)) : 0;
            const ratio = originalRatio + (([1, 2, 3][index] ?? 1) - originalRatio) * harmonicAmount;
            const shifted = voice.noteFrequency * Math.pow(2, (sourceMapping.enabled ? sourceMapping.spectralShift : 0) / 12);
            voice.oscillators[index]?.configureNote(setting, shifted * ratio);
          })();
        }
      });
      this.oscillatorSettings[index] = { ...setting };
    });
    this.envelope.configure(s.envelope);
    this.filter.configure(s.filter);
    this.temporalFracture.configure(s.temporalFracture);
    this.globalWarp.configure(s.globalWarp);
    (['osc1','osc2','osc3','input','sampler'] as const).forEach(source => this.sourceChains[source].configure(s.sourceProcessing[source]));
    const t = this.context.currentTime;
    this.lfo.type = s.lfo.waveform;
    this.lfo.frequency.setTargetAtTime(Math.max(0.01, s.lfo.rate), t, 0.02);
    this.lfoDepth.gain.setTargetAtTime(s.lfo.enabled ? Math.min(8000, s.lfo.depth * s.filter.frequency * 0.8) : 0, t, 0.03);
    this.master.gain.setTargetAtTime(s.muted ? 0 : Math.min(1, Math.max(0, s.master)), t, 0.025);
  }

  gateOn() { this.envelope.gateOn(); }
  gateOff() { this.envelope.gateOff(); }

  noteOn(key: string, midi: number, settings: EngineSettings, tie = false, tieGlideMs = 80) {
    this.assertAlive();
    let voice = this.keyboardVoices.find(candidate => candidate.key === key && candidate.held);
    if (voice) return;
    if (tie) {
      const legatoVoice = this.keyboardVoices.filter(candidate => candidate.held).sort((a,b) => b.age-a.age)[0];
      if (legatoVoice) {
        legatoVoice.key = key;
        legatoVoice.noteFrequency = 440 * Math.pow(2, (midi - 69) / 12);
        legatoVoice.age = ++this.voiceAge;
        legatoVoice.oscillators.forEach((oscillator, index) => {
          const mapping = settings.sourceMorphogenesis[['osc1','osc2','osc3'][index] as 'osc1'|'osc2'|'osc3'] ?? settings.noteMapping;
          const mappedMidi = mapMidiNote(midi, mapping);
          const base = 440 * Math.pow(2, (mappedMidi - 69) / 12) * Math.pow(2, (mapping.enabled ? mapping.spectralShift : 0) / 12);
          const setting = settings.oscillators[index];
          const harmonic = mapping.enabled ? Math.max(0, Math.min(1, mapping.harmonicStructure / 100)) : 0;
          const ratio = setting.frequency / 110 + ((index + 1) - setting.frequency / 110) * harmonic;
          oscillator.configureNote(setting, base * ratio, Math.max(0, tieGlideMs) / 1000);
        });
        return;
      }
    }
    // Reuse a voice already in its release tail before consuming another free slot.
    // This prevents rapid playing/editing from leaving stale release envelopes occupying the pool.
    voice = this.keyboardVoices.find(candidate => !candidate.held && candidate.key !== null)
      ?? this.keyboardVoices.find(candidate => candidate.key === null)
      ?? this.keyboardVoices.reduce((oldest, candidate) => candidate.age < oldest.age ? candidate : oldest);
    if (voice.releaseTimer) clearTimeout(voice.releaseTimer);
    voice.releaseTimer = null;
    voice.envelopes.forEach(envelope => envelope.resetForNote());
    voice.key = key; voice.held = true; voice.noteFrequency = 440 * Math.pow(2, (midi - 69) / 12); voice.age = ++this.voiceAge;
    const sourceEnvelopeSettings = [settings.sourceEnvelopes.osc1, settings.sourceEnvelopes.osc2, settings.sourceEnvelopes.osc3];
    voice.releaseDuration = Math.max(...sourceEnvelopeSettings.map(envelope => envelope.release));
    voice.envelopes.forEach((envelope, index) => envelope.configure(sourceEnvelopeSettings[index]));
    voice.oscillators.forEach((oscillator, i) => {
      const setting = settings.oscillators[i];
      if (setting) {
        const mapping = settings.sourceMorphogenesis[['osc1','osc2','osc3'][i] as 'osc1'|'osc2'|'osc3'] ?? settings.noteMapping;
        const mappedMidi = mapMidiNote(midi, mapping);
        const shiftedFrequency = 440 * Math.pow(2, (mappedMidi - 69 + (mapping.enabled ? mapping.spectralShift : 0)) / 12);
        const originalRatio = setting.frequency / 110;
        const harmonicAmount = mapping.enabled ? Math.max(0, Math.min(1, mapping.harmonicStructure / 100)) : 0;
        const ratio = originalRatio + (([1, 2, 3][i] ?? 1) - originalRatio) * harmonicAmount;
        oscillator.configureNote(setting, shiftedFrequency * ratio);
      }
    });
    voice.envelopes.forEach(envelope => envelope.gateOn());
  }

  noteOff(key: string, release: number) {
    const voice = this.keyboardVoices.find(candidate => candidate.key === key && candidate.held);
    if (!voice) return;
    voice.held = false;
    voice.envelopes.forEach(envelope => envelope.gateOff());
    voice.releaseTimer = setTimeout(() => {
      if (voice.key === key && !voice.held) {
        voice.oscillators.forEach(oscillator => oscillator.configureNote({ frequency: 0, waveform: 'sine', phase: 0, level: 0, enabled: false }, 0));
        voice.key = null; voice.noteFrequency = 0; voice.releaseTimer = null;
      }
    }, Math.max(5, Math.min(12000, Math.max(release, voice.releaseDuration) * 1000 + 40)));
  }

  releaseAllNotes(release: number) {
    this.keyboardVoices.forEach(voice => { if (voice.key && voice.held) this.noteOff(voice.key, release); });
  }

  async connectMicrophone(deviceId?: string) {
    this.assertAlive(); await this.start(); await this.disconnectMicrophone();
    const stream = await navigator.mediaDevices.getUserMedia({ audio: deviceId ? { deviceId: { exact: deviceId } } : true });
    this.microphone = stream; this.micSource = this.context.createMediaStreamSource(stream); this.micSource.connect(this.inputEnvelope.input);
    this.inputEnvelope.gateOn();
  }

  async disconnectMicrophone() {
    this.inputEnvelope.gateOff();
    this.audioMatrix.unregister('input.microphone');
    this.micSource?.disconnect(); this.micSource = null;
    this.microphone?.getTracks().forEach(track => track.stop()); this.microphone = null;
  }

  async loadFile(file: File) {
    this.assertAlive(); const bytes = await file.arrayBuffer(); this.buffer = await this.context.decodeAudioData(bytes);
  }

  async playFile(onEnded?: () => void) {
    if (!this.buffer) throw new Error('Load an audio file first.');
    await this.start(); this.stopFile();
    const source = this.context.createBufferSource(); source.buffer = this.buffer;
    this.audioMatrix.register('sampler.file', source);
    this.audioMatrix.connect('file-to-sampler-envelope', 'sampler.file', 'source.sampler.in');
    source.onended = () => {
      if (this.fileSource === source) {
        this.fileSource = null; this.audioMatrix.unregister('sampler.file'); this.samplerEnvelope.gateOff(); onEnded?.();
      }
      source.disconnect();
    };
    this.fileSource = source; this.samplerEnvelope.gateOn(); source.start();
  }

  stopFile() {
    if (!this.fileSource) return;
    this.fileSource.onended = null;
    this.audioMatrix.unregister('sampler.file');
    this.samplerEnvelope.gateOff();
    try { this.fileSource.stop(); } catch { /* already ended */ }
    this.fileSource.disconnect(); this.fileSource = null;
  }

  readLevel() {
    const data = new Float32Array(this.analyser.fftSize); this.analyser.getFloatTimeDomainData(data);
    let sum = 0; for (const sample of data) sum += sample * sample;
    return Math.sqrt(sum / data.length);
  }

  async dispose() {
    if (this.disposed) return;
    this.disposed = true; await this.disconnectMicrophone(); this.stopFile();
    this.keyboardVoices.forEach(voice => {
      if (voice.releaseTimer) clearTimeout(voice.releaseTimer);
      voice.oscillators.forEach(oscillator => oscillator.dispose()); voice.envelopes.forEach(envelope => envelope.dispose());
    });
    try { this.lfo.stop(); } catch { /* already stopped */ }
    this.lfo.disconnect(); this.lfoDepth.disconnect(); this.envelope.dispose(); this.inputEnvelope.dispose(); this.samplerEnvelope.dispose(); this.filter.dispose();
    this.temporalFracture.dispose(); this.globalWarp.dispose(); (['osc1','osc2','osc3','input','sampler'] as const).forEach(source => this.sourceChains[source].dispose()); this.audioMatrix.dispose(); this.modulationMatrix.dispose(); this.sourceBus.disconnect(); this.compressor.disconnect();
    this.master.disconnect(); this.analyser.disconnect(); await this.context.close();
  }

  private assertAlive() { if (this.disposed) throw new Error('Audio engine has been disposed.'); }
}
