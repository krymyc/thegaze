import { useCallback, useEffect, useRef, useState } from 'react';
import { AudioEngine } from './audio/AudioEngine';
import type { EngineSettings } from './audio/AudioEngine';
import type { FilterKind, Waveform } from './audio/types';
import { defaultSettings } from './state/defaults';

const waveforms: Waveform[] = ['sine', 'triangle', 'sawtooth', 'square'];
const filterTypes: FilterKind[] = ['lowpass', 'highpass', 'bandpass', 'notch'];
const keyboardKeys = ['a', 'w', 's', 'e', 'd', 'f', 't', 'g', 'y', 'h', 'u', 'j'];
const blackKeyIndexes = new Set([1, 4, 6, 9, 11]);
const midiLabel = (midi: number) => `${['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B'][((Math.round(midi) % 12) + 12) % 12]}${Math.floor(Math.round(midi) / 12) - 1}`;
type SectionTitleProps = { index: string; title: string; note: string };
function SectionTitle({ index, title, note }: SectionTitleProps) {
  return <div className="section-title"><span>{index}</span><div><h2>{title}</h2><small>{note}</small></div></div>;
}

export default function App() {
  const [settings, setSettings] = useState<EngineSettings>(() => structuredClone(defaultSettings));
  const [engine, setEngine] = useState<AudioEngine | null>(null);
  const [running, setRunning] = useState(false);
  const [micOn, setMicOn] = useState(false);
  const [fileName, setFileName] = useState('NO FILE LOADED');
  const [fileLoaded, setFileLoaded] = useState(false);
  const [filePlaying, setFilePlaying] = useState(false);
  const [gate, setGate] = useState(false);
  const [tie, setTie] = useState(false);
  const [tieGlideMs, setTieGlideMs] = useState(80);
  const [level, setLevel] = useState(0);
  const [error, setError] = useState('');
  const [octave, setOctave] = useState(4);
  const [selectedControlSource, setSelectedControlSource] = useState<'osc1' | 'osc2' | 'osc3' | 'input' | 'sampler' | 'global'>('global');
  const [selectedWarpSource, setSelectedWarpSource] = useState<'osc1' | 'osc2' | 'osc3' | 'input' | 'sampler' | 'global'>('global');
  const [selectedProcessingSource, setSelectedProcessingSource] = useState<'osc1' | 'osc2' | 'osc3' | 'input' | 'sampler' | 'global'>('global');
  const [selectedProcessor, setSelectedProcessor] = useState<'temporal' | 'spectral' | 'nonEuclidean' | 'attractor' | 'oracle' | 'mutation'>('temporal');
  const [selectedEnvelope, setSelectedEnvelope] = useState<'osc1' | 'osc2' | 'osc3' | 'input' | 'sampler' | 'global'>('global');
  const [pressedKeys, setPressedKeys] = useState<string[]>([]);
  const [sequenceSteps, setSequenceSteps] = useState<boolean[]>(Array(16).fill(false));
  const [sequencePlaying, setSequencePlaying] = useState(false);
  const [sequenceBpm, setSequenceBpm] = useState(120);
  const [sequenceStep, setSequenceStep] = useState(-1);
  const heldKeys = useRef(new Set<string>());
  const engineRef = useRef<AudioEngine | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const patch = <K extends keyof EngineSettings>(key: K, value: EngineSettings[K]) => setSettings(s => ({ ...s, [key]: value }));
  const patchOsc = (index: number, patchValue: Partial<EngineSettings['oscillators'][number]>) =>
    patch('oscillators', settings.oscillators.map((o, i) => i === index ? { ...o, ...patchValue } : o));
  const activeEnvelope = selectedEnvelope === 'global' ? settings.envelope : settings.sourceEnvelopes[selectedEnvelope];
  const activeWarp = selectedWarpSource === 'global' ? settings.globalWarp : settings.sourceProcessing[selectedWarpSource].warp;
  const patchWarp = (value: Partial<EngineSettings['globalWarp']>) => {
    if (selectedWarpSource === 'global') patch('globalWarp', { ...settings.globalWarp, ...value });
    else patch('sourceProcessing', { ...settings.sourceProcessing, [selectedWarpSource]: { ...settings.sourceProcessing[selectedWarpSource], warp: { ...settings.sourceProcessing[selectedWarpSource].warp, ...value } } });
  };

  const activeLfo = selectedControlSource === 'global' ? settings.lfo : settings.sourceProcessing[selectedControlSource].lfo;
  const activeFilter = selectedControlSource === 'global' ? settings.filter : settings.sourceProcessing[selectedControlSource].filter;
  const patchLfo = (value: Partial<EngineSettings['lfo']>) => selectedControlSource === 'global'
    ? patch('lfo', { ...settings.lfo, ...value })
    : patch('sourceProcessing', { ...settings.sourceProcessing, [selectedControlSource]: { ...settings.sourceProcessing[selectedControlSource], lfo: { ...settings.sourceProcessing[selectedControlSource].lfo, ...value } } });
  const patchFilter = (value: Partial<EngineSettings['filter']>) => selectedControlSource === 'global'
    ? patch('filter', { ...settings.filter, ...value })
    : patch('sourceProcessing', { ...settings.sourceProcessing, [selectedControlSource]: { ...settings.sourceProcessing[selectedControlSource], filter: { ...settings.sourceProcessing[selectedControlSource].filter, ...value } } });

  const activeTemporal = selectedProcessingSource === 'global' ? settings.temporalFracture : settings.sourceProcessing[selectedProcessingSource].temporalFracture;
  const patchTemporal = (value: Partial<EngineSettings['temporalFracture']>) => {
    if (selectedProcessingSource === 'global') patch('temporalFracture', { ...settings.temporalFracture, ...value });
    else patch('sourceProcessing', { ...settings.sourceProcessing, [selectedProcessingSource]: { ...settings.sourceProcessing[selectedProcessingSource], temporalFracture: { ...settings.sourceProcessing[selectedProcessingSource].temporalFracture, ...value } } });
  };
  const patchEnvelope = (value: Partial<EngineSettings['envelope']>) => {
    if (selectedEnvelope === 'global') patch('envelope', { ...settings.envelope, ...value });
    else patch('sourceEnvelopes', { ...settings.sourceEnvelopes, [selectedEnvelope]: { ...settings.sourceEnvelopes[selectedEnvelope], ...value } });
  };

  const ensureEngine = useCallback(async () => {
    let next = engineRef.current;
    if (!next) {
      next = new AudioEngine(); next.configure(settings); engineRef.current = next; setEngine(next);
    }
    if (next.state !== 'running') await next.start();
    setRunning(true); setError(''); return next;
  }, [settings]);

  useEffect(() => { engine?.configure(settings); }, [engine, settings]);
  useEffect(() => {
    if (!engine) return;
    const syncState = () => setRunning(engine.state === 'running');
    engine.onStateChange = syncState;
    syncState();
    return () => { engine.onStateChange = null; };
  }, [engine]);
  useEffect(() => {
    if (!engine || !running) return;
    let frame = 0;
    const tick = () => { setLevel(engine.readLevel()); frame = requestAnimationFrame(tick); };
    tick(); return () => cancelAnimationFrame(frame);
  }, [engine, running]);
  useEffect(() => {
    engineRef.current = engine;
    return () => { if (engineRef.current === engine) engineRef.current = null; void engine?.dispose(); };
  }, [engine]);

  const triggerNote = useCallback(async (key: string, index: number) => {
    if (heldKeys.current.has(key)) return;
    heldKeys.current.add(key);
    setPressedKeys([...heldKeys.current]);
    const midi = 21 + octave * 12 + index;
    const mappedMidi = midi;
    const play = (audio: AudioEngine) => {
      if (heldKeys.current.has(key)) audio.noteOn(key, mappedMidi, settings, tie, tieGlideMs);
    };
    try {
      const current = engineRef.current;
      if (current?.state === 'running') {
        // Keep the hot path synchronous: no Promise/resume round-trip per note.
        play(current);
      } else {
        void ensureEngine().then(play).catch(e => {
          heldKeys.current.delete(key);
          setPressedKeys([...heldKeys.current]);
          setError(e instanceof Error ? e.message : 'Could not play keyboard note.');
        });
      }
    } catch (e) {
      heldKeys.current.delete(key);
      setPressedKeys([...heldKeys.current]);
      setError(e instanceof Error ? e.message : 'Could not play keyboard note.');
    }
  }, [ensureEngine, octave, settings, tie, tieGlideMs]);

  const releaseNote = useCallback((key: string) => {
    if (!heldKeys.current.delete(key)) return;
    engineRef.current?.noteOff(key, settings.envelope.release);
    setPressedKeys([...heldKeys.current]);
  }, [settings.envelope.release]);

  useEffect(() => {
    const isEditable = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      if (target.isContentEditable || target.closest('[contenteditable="true"]')) return true;
      if (target instanceof HTMLInputElement) return target.type !== 'range';
      return target.tagName === 'TEXTAREA';
    };
    const keyIndex = (code: string, key: string) => {
      const physicalKey = code.startsWith('Key') ? code.slice(3).toLowerCase() : key.toLowerCase();
      return keyboardKeys.indexOf(physicalKey);
    };
    const keydown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || isEditable(event.target)) return;
      const index = keyIndex(event.code, event.key);
      if (index < 0 || event.repeat) return;
      event.preventDefault();
      void triggerNote(keyboardKeys[index], index);
    };
    const keyup = (event: KeyboardEvent) => {
      const index = keyIndex(event.code, event.key);
      if (index >= 0) releaseNote(keyboardKeys[index]);
    };
    const clearHeld = () => {
      heldKeys.current.forEach(key => engineRef.current?.noteOff(key, settings.envelope.release));
      heldKeys.current.clear();
      setPressedKeys([]);
    };
    window.addEventListener('keydown', keydown);
    window.addEventListener('keyup', keyup);
    window.addEventListener('blur', clearHeld);
    document.addEventListener('visibilitychange', clearHeld);
    return () => {
      window.removeEventListener('keydown', keydown);
      window.removeEventListener('keyup', keyup);
      window.removeEventListener('blur', clearHeld);
      document.removeEventListener('visibilitychange', clearHeld);
    };
  }, [releaseNote, settings.envelope.release, triggerNote]);

  useEffect(() => {
    if (!sequencePlaying) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let releaseTimer: ReturnType<typeof setTimeout> | undefined;
    let step = 0;
    const stepDuration = 60000 / sequenceBpm / 4;
    const sequenceKey = 'sequence-voice';
    const tick = async () => {
      if (cancelled) return;
      engineRef.current?.noteOff(sequenceKey, 0.015);
      if (releaseTimer) clearTimeout(releaseTimer);
      const current = step % 16;
      setSequenceStep(current);
      if (sequenceSteps[current]) {
        const audio = engineRef.current;
        if (audio?.state === 'running') {
          const midi = 21 + octave * 12 + (current % 12);
          audio.noteOn(sequenceKey, midi, settings, false);
          releaseTimer = setTimeout(() => engineRef.current?.noteOff(sequenceKey, 0.015), stepDuration * 0.82);
        }
      }
      step += 1;
      timer = setTimeout(tick, stepDuration);
    };
    void tick();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      if (releaseTimer) clearTimeout(releaseTimer);
      engineRef.current?.noteOff(sequenceKey, 0.015);
      setSequenceStep(-1);
    };
  }, [sequencePlaying, sequenceBpm, sequenceSteps, ensureEngine, octave, settings]);

  const toggleRun = async () => {
    try {
      const currentEngine = engineRef.current;
      if (currentEngine?.state === 'running') {
        await currentEngine.stop(); heldKeys.current.clear(); setPressedKeys([]);
        setRunning(false); setGate(false); setFilePlaying(false); setMicOn(false);
      }
      else await ensureEngine();
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not start audio.'); }
  };
  const toggleGate = async () => {
    try {
      const audio = await ensureEngine();
      if (gate) { audio.gateOff(); setGate(false); } else { audio.gateOn(); setGate(true); }
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not trigger envelope.'); }
  };
  const toggleMic = async () => {
    try {
      const audio = await ensureEngine();
      if (micOn) { await audio.disconnectMicrophone(); setMicOn(false); }
      else { await audio.connectMicrophone(); audio.gateOn(); setGate(true); setMicOn(true); }
      setError('');
    } catch (e) { setError(e instanceof Error ? e.message : 'Microphone access failed.'); }
  };
  const loadFile = async (file?: File) => {
    if (!file) return;
    try { const audio = await ensureEngine(); await audio.loadFile(file); setFileName(file.name); setFileLoaded(true); setFilePlaying(false); setError(''); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not decode this audio file.'); }
  };
  const toggleFile = async () => {
    if (!engine || !fileLoaded) return;
    try {
      if (filePlaying) { engine.stopFile(); engine.gateOff(); setGate(false); setFilePlaying(false); }
      else { await engine.playFile(() => { setFilePlaying(false); setGate(false); }); engine.gateOn(); setGate(true); setFilePlaying(true); }
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not play this file.'); }
  };
  const range = (label: string, value: number, min: number, max: number, step: number, update: (v: number) => void, display: string) =>
    <label className="range-control"><span>{label}</span><input type="range" min={min} max={max} step={step} value={value} onChange={e => update(Number(e.target.value))}/><b>{display}</b></label>;

  return <main className="lab">
    <header className="topbar"><a className="wordmark" href="#top">THE <b>GAZE</b><span> / AUDIO LAB 01</span></a><div className="engine-state"><i className={running ? 'lit' : ''}/>{running ? 'ENGINE RUNNING' : 'ENGINE SUSPENDED'}</div><button className={'transport ' + (running ? 'active' : '')} onClick={() => void toggleRun()}>{running ? 'STOP ENGINE' : 'START ENGINE'}<span>↗</span></button></header>
    <section className="hero" id="top"><div className="eyebrow">EXPERIMENTAL MATHEMATICAL AUDIO LABORATORY <span>BUILD 001 / PHASE 01</span></div><h1>THE <em>GAZE</em></h1><p>Shape matter in motion.</p><div className="hero-mark" aria-hidden="true"><i/><i/><i/><i/><i/><i/><i/><i/><i/></div></section>

    <section className="panel source-panel"><SectionTitle index="01" title="SOURCE" note="GENERATORS / INPUT / SAMPLE"/><div className="osc-grid">{settings.oscillators.map((osc, i) => <article className={'osc-card ' + (osc.enabled ? 'enabled' : '')} key={i}>
      <div className="osc-head"><span>OSCILLATOR 0{i + 1}</span><button className={'power ' + (osc.enabled ? 'on' : '')} aria-label={`Toggle oscillator ${i + 1}`} onClick={() => patchOsc(i, { enabled: !osc.enabled })}><i/></button></div>
      <div className="osc-wave"><span>{osc.waveform.toUpperCase()}</span><svg viewBox="0 0 220 54" preserveAspectRatio="none" aria-hidden="true"><path d={osc.waveform === 'square' ? 'M0 43V11H55V43H110V11H165V43H220' : osc.waveform === 'sawtooth' ? 'M0 44L54 10V44L109 10V44L164 10V44L220 10' : osc.waveform === 'triangle' ? 'M0 43L27 10L55 43L82 10L110 43L137 10L165 43L192 10L220 43' : 'M0 27C18 0 37 0 55 27S92 54 110 27S147 0 165 27S202 54 220 27'}/></svg></div>
      <div className="wave-pills">{waveforms.map(w => <button key={w} className={osc.waveform === w ? 'selected' : ''} onClick={() => patchOsc(i, { waveform: w })}>{w === 'sawtooth' ? 'SAW' : w.toUpperCase()}</button>)}</div>
      <div className="frequency-control"><label className="range-control"><span>BASE FREQUENCY</span><input aria-label={`Oscillator ${i + 1} base frequency`} type="range" min="0" max="1000" step="1" value={Math.round(1000 * Math.log(osc.frequency / 20) / Math.log((i === 0 ? 600 : 20000) / 20))} onChange={e => patchOsc(i, { frequency: Math.round(100 * 20 * Math.pow((i === 0 ? 600 : 20000) / 20, Number(e.target.value) / 1000)) / 100 })}/><b>{osc.frequency.toFixed(1)} Hz</b></label><div className="frequency-precision"><input aria-label={`Oscillator ${i + 1} exact base frequency in hertz`} type="number" min="20" max={i === 0 ? 600 : 20000} step="0.01" value={osc.frequency} onChange={e => { const v = Number(e.target.value); if (Number.isFinite(v) && v >= 20 && v <= (i === 0 ? 600 : 20000)) patchOsc(i, { frequency: v }); }}/><span>{midiLabel(69 + 12 * Math.log2(osc.frequency / 440))}</span></div></div>
      {range('PHASE', osc.phase, 0, 360, 1, v => patchOsc(i, { phase: v }), `${osc.phase}°`)}
      {range('LEVEL', osc.level, 0, 1, 0.01, v => patchOsc(i, { level: v }), `${Math.round(osc.level * 100)}%`)}
    </article>)}</div>
      <div className="input-grid"><article className={'input-card ' + (micOn ? 'active-input' : '')}><div className="input-symbol">◉</div><div className="input-copy"><b>EXTERNAL INPUT</b><span>MICROPHONE / LINE IN</span></div><button className="small-action" onClick={() => void toggleMic()}>{micOn ? 'DISCONNECT' : 'CONNECT INPUT'}</button></article>
      <article className={'input-card ' + (fileLoaded ? 'active-input' : '')}><div className="input-symbol">▤</div><div className="input-copy"><b>AUDIO FILE</b><span title={fileName}>{fileName}</span></div><input ref={fileInput} hidden type="file" accept="audio/*,.wav,.mp3,.ogg,.flac,.m4a" onChange={e => void loadFile(e.target.files?.[0])}/><button className="small-action" onClick={() => fileInput.current?.click()}>{fileLoaded ? 'CHANGE FILE' : 'LOAD FILE'}</button><button className="file-play" disabled={!fileLoaded} onClick={() => void toggleFile()}>{filePlaying ? 'STOP' : 'PLAY'}</button></article></div>
    </section>

    <section className="panel keyboard-panel"><SectionTitle index="KEYBOARD" title="KEYBOARD" note="COMPUTER INPUT / POLYPHONIC NOTE TRIGGER"/><div className="keyboard-top"><p>Chromatic keys: A W S E D F T G Y H U J · release to stop</p><button type="button" className={"tie-switch " + (tie ? "active" : "")} aria-pressed={tie} onClick={() => setTie(value => !value)} title="Legato: enlaza notas sin reiniciar el ADSR" >TIE {tie ? "ON" : "OFF"}</button>{range('TIE GLIDE', tieGlideMs, 0, 1000, 5, setTieGlideMs, tieGlideMs === 0 ? 'INSTANT' : `${tieGlideMs} ms`)}<label>OCTAVE <select aria-label="Keyboard octave" value={octave} onChange={event => setOctave(Number(event.target.value))}>{Array.from({ length: 7 }, (_, i) => i + 1).map(value => <option key={value} value={value}>{value}</option>)}</select></label></div><div className="keybed" aria-label={`Keyboard octave ${octave}`}>{keyboardKeys.map((key, index) => <button type="button" key={key} className={'computer-key ' + (blackKeyIndexes.has(index) ? 'black-key' : 'white-key') + (pressedKeys.includes(key) ? ' pressed' : '')} aria-label={`Play ${midiLabel(21 + octave * 12 + index)}`} onPointerDown={event => { event.preventDefault(); void triggerNote(key, index); }} onPointerUp={() => releaseNote(key)} onPointerLeave={() => releaseNote(key)} onPointerCancel={() => releaseNote(key)}><b>{key.toUpperCase()}</b><span>{midiLabel(21 + octave * 12 + index)}</span></button>)}</div><div className="step-sequencer"><div className="sequencer-heading"><div><b>16-STEP SEQUENCER</b><span>CHROMATIC NOTE TRIGGER · ONE OCTAVE</span></div><div className="sequencer-transport"><label>BPM <input aria-label="Sequencer tempo BPM" type="number" min="40" max="240" value={sequenceBpm} onChange={event => setSequenceBpm(Math.max(40, Math.min(240, Number(event.target.value) || 120)))}/></label><button type="button" className={sequencePlaying ? 'sequencer-stop' : 'sequencer-play'} onClick={() => {
        if (sequencePlaying) { setSequencePlaying(false); setSequenceStep(-1); return; }
        void ensureEngine().then(() => { setSequenceStep(-1); setSequencePlaying(true); }).catch(e => setError(e instanceof Error ? e.message : 'Sequencer could not start.'));
      }}>{sequencePlaying ? 'STOP' : 'PLAY'}</button><button type="button" className="sequencer-clear" onClick={() => setSequenceSteps(Array(16).fill(false))}>CLEAR</button></div></div><div className="sequencer-steps" aria-label="16 step sequencer">{sequenceSteps.map((active, index) => <button type="button" key={index} aria-label={`Step ${index + 1} ${active ? 'active' : 'inactive'}`} aria-pressed={active} className={'sequencer-step ' + (active ? 'active' : '') + (sequenceStep === index ? ' current' : '')} onClick={() => setSequenceSteps(steps => steps.map((step, stepIndex) => stepIndex === index ? !step : step))}><small>{String(index + 1).padStart(2, '0')}</small><i/></button>)}</div></div></section>

    <section className="panel control-panel"><SectionTitle index="02" title="CONTROL" note="AMPLITUDE / MODULATION / RESPONSE"/><div className="control-source-picker"><span>EDIT SOURCE CHAIN</span>{([{id:'osc1',label:'OSC 1'},{id:'osc2',label:'OSC 2'},{id:'osc3',label:'OSC 3'},{id:'input',label:'INPUT'},{id:'sampler',label:'SAMPLE'},{id:'global',label:'GLOBAL'}] as const).map(source => <button key={source.id} className={selectedControlSource === source.id ? 'selected' : ''} onClick={() => { setSelectedControlSource(source.id); setSelectedEnvelope(source.id); setSelectedProcessingSource(source.id); }}>{source.label}</button>)}</div><div className="control-grid"><article className="submodule"><div className="sub-head"><h3>ADSR ENVELOPE · {selectedEnvelope.toUpperCase()}</h3><button className={'text-switch ' + (activeEnvelope.enabled ? 'switch-on' : '')} onClick={() => patchEnvelope({ enabled: !activeEnvelope.enabled })}>{activeEnvelope.enabled ? 'ACTIVE' : 'BYPASSED'}</button></div><div className="wave-pills envelope-pills" aria-label="Select ADSR source">{(['osc1', 'osc2', 'osc3', 'input', 'sampler', 'global'] as const).map(source => <button type="button" title={source === 'osc1' ? 'Oscillator 1' : source === 'osc2' ? 'Oscillator 2' : source === 'osc3' ? 'Oscillator 3' : source === 'input' ? 'External input' : source === 'sampler' ? 'Audio file' : 'Global envelope'} key={source} className={selectedEnvelope === source ? 'selected' : ''} onClick={() => setSelectedEnvelope(source)}>{source === 'osc1' ? 'OSC 1' : source === 'osc2' ? 'OSC 2' : source === 'osc3' ? 'OSC 3' : source === 'input' ? 'INPUT' : source === 'sampler' ? 'FILE' : 'GLOBAL'}</button>)}</div><div className="envelope-shape"><svg viewBox="0 0 500 110" preserveAspectRatio="none"><path className="shape-grid" d="M0 90H500M0 55H500M0 20H500M100 0V110M200 0V110M300 0V110M400 0V110"/><path className="shape-line" d={`M0 90L${Math.max(28, activeEnvelope.attack * 80 + 20)} 12L${Math.max(28, activeEnvelope.attack * 80 + 20) + activeEnvelope.decay * 50} ${90 - activeEnvelope.sustain * 68}H390L500 90`}/></svg></div><div className="four-ranges">{range('ATTACK', activeEnvelope.attack, 0.005, 3, 0.005, v => patchEnvelope({ attack: v }), `${activeEnvelope.attack.toFixed(2)} s`)}{range('DECAY', activeEnvelope.decay, 0.005, 4, 0.005, v => patchEnvelope({ decay: v }), `${activeEnvelope.decay.toFixed(2)} s`)}{range('SUSTAIN', activeEnvelope.sustain, 0, 1, 0.01, v => patchEnvelope({ sustain: v }), `${Math.round(activeEnvelope.sustain * 100)}%`)}{range('RELEASE', activeEnvelope.release, 0.005, 8, 0.005, v => patchEnvelope({ release: v }), `${activeEnvelope.release.toFixed(2)} s`)}</div></article>
      <article className="submodule"><div className="sub-head"><h3>LFO</h3><button className={'text-switch ' + (activeLfo.enabled ? 'switch-on' : '')} onClick={() => patchLfo({ enabled: !activeLfo.enabled })}>{activeLfo.enabled ? 'ACTIVE' : 'BYPASSED'}</button></div><p className="sub-description">LOW FREQUENCY OSCILLATOR → FILTER CUTOFF</p><div className="lfo-select">{waveforms.map(w => <button key={w} className={activeLfo.waveform === w ? 'selected' : ''} onClick={() => patchLfo({ waveform: w })}>{w === 'sawtooth' ? 'SAW' : w.toUpperCase()}</button>)}</div>{range('RATE', activeLfo.rate, 0.05, 20, 0.05, v => patchLfo({ rate: v }), `${activeLfo.rate.toFixed(2)} Hz`)}{range('DEPTH', activeLfo.depth, 0, 1, 0.01, v => patchLfo({ depth: v }), `${Math.round(activeLfo.depth * 100)}%`)}</article></div>
      <article className="submodule filter-module"><div className="sub-head"><h3>DYNAMIC FILTER · {selectedControlSource.toUpperCase()}</h3><span>BIQUAD / REAL TIME</span></div><div className="filter-types">{filterTypes.map(t => <button key={t} className={activeFilter.type === t ? 'selected' : ''} onClick={() => patchFilter({ type: t })}>{t.toUpperCase()}</button>)}</div><div className="filter-ranges">{range('CUTOFF', activeFilter.frequency, 20, 20000, 1, v => patchFilter({ frequency: v }), `${Math.round(activeFilter.frequency)} Hz`)}{range('RESONANCE', activeFilter.resonance, 0.1, 18, 0.1, v => patchFilter({ resonance: v }), activeFilter.resonance.toFixed(1))}</div><div className="filter-response"><span>20 Hz</span><svg viewBox="0 0 420 55" preserveAspectRatio="none"><path d="M0 12H130Q164 12 184 25T226 45H420"/><line x1="190" y1="3" x2="190" y2="52"/></svg><span>20 kHz</span></div></article>
    </section>

    <section className="panel process-panel"><SectionTitle index="03" title="PROCESS" note="ALIEN PROCESSING ENGINE / CLASSIC EFFECTS"/><p className="section-note">SELECT ONE PROCESSOR · CONFIGURE ITS PARAMETERS · SWITCH BETWEEN MODULES</p>
    {selectedProcessor === 'temporal' && <article className="submodule temporal-module processor-workspace"><div className="sub-head"><h3>AE / 01 · TEMPORAL FRACTURE</h3><button className={'text-switch ' + (activeTemporal.enabled ? 'switch-on' : '')} onClick={() => patchTemporal({ enabled: !activeTemporal.enabled })}>{activeTemporal.enabled ? 'ACTIVE' : 'BYPASSED'}</button></div><p className="sub-description">MODULATED MICRO-DELAY · TEMPORAL SCATTER · REGENERATIVE FEEDBACK</p><div className="processor-source-picker"><span>PROCESSING ROUTE</span>{([{id:'osc1',label:'OSC 1'},{id:'osc2',label:'OSC 2'},{id:'osc3',label:'OSC 3'},{id:'input',label:'INPUT'},{id:'sampler',label:'SAMPLE'},{id:'global',label:'GLOBAL'}] as const).map(source => <button key={source.id} className={selectedProcessingSource === source.id ? 'selected' : ''} onClick={() => { setSelectedProcessingSource(source.id); setSelectedControlSource(source.id); setSelectedEnvelope(source.id); }}>{source.label}</button>)}</div><div className="temporal-controls">{range('RATE', activeTemporal.rate, 0.1, 18, 0.1, v => patchTemporal({ rate: v }), activeTemporal.rate.toFixed(1) + ' Hz')}{range('FRAGMENT', activeTemporal.fragment, 0.015, 0.75, 0.005, v => patchTemporal({ fragment: v }), Math.round(activeTemporal.fragment * 1000) + ' ms')}{range('SCATTER', activeTemporal.scatter, 0, 0.22, 0.001, v => patchTemporal({ scatter: v }), Math.round(activeTemporal.scatter * 1000) + ' ms')}{range('FEEDBACK', activeTemporal.feedback, 0, 0.72, 0.01, v => patchTemporal({ feedback: v }), Math.round(activeTemporal.feedback * 100) + '%')}{range('MIX', activeTemporal.mix, 0, 1, 0.01, v => patchTemporal({ mix: v }), Math.round(activeTemporal.mix * 100) + '%')}</div></article>}
    {selectedProcessor === 'spectral' && <article className="submodule spectral-module processor-workspace warp-workspace"><div className="sub-head"><h3>AE / 02 · WARP ENGINE</h3><button className={'text-switch ' + (activeWarp.enabled ? 'switch-on' : '')} onClick={() => patchWarp({ enabled: !activeWarp.enabled })}>{activeWarp.enabled ? 'ACTIVE' : 'BYPASSED'}</button></div><p className="sub-description">EXTREME PITCH TRANSFORMATION · EQUATION-DRIVEN GRANULAR RESYNTHESIS</p><div className="processor-source-picker"><span>WARP ROUTE</span>{([{id:'osc1',label:'OSC 1'},{id:'osc2',label:'OSC 2'},{id:'osc3',label:'OSC 3'},{id:'input',label:'INPUT'},{id:'sampler',label:'SAMPLE'},{id:'global',label:'GLOBAL'}] as const).map(source => <button key={source.id} className={selectedWarpSource === source.id ? 'selected' : ''} onClick={() => setSelectedWarpSource(source.id)}>{source.label}</button>)}</div><div className="processor-select-row"><label>EQUATION FAMILY<select aria-label="Warp equation family" value={activeWarp.equation} onChange={e => patchWarp({ equation: e.target.value as EngineSettings['globalWarp']['equation'] })}>{[['linear','LINEAR'],['exponential','EXPONENTIAL'],['logarithmic','LOGARITHMIC'],['power','POWER LAW'],['sine-fold','SINE FOLD'],['frequency-fold','FREQUENCY FOLD'],['chaos','LOGISTIC CHAOS']].map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></label></div><div className="temporal-controls">{range('WARP AMOUNT', activeWarp.amount, -1, 1, 0.01, v => patchWarp({ amount: v }), activeWarp.amount.toFixed(2))}{range('PITCH RANGE', activeWarp.range, 1, 48, 1, v => patchWarp({ range: v }), '±' + activeWarp.range + ' st')}{range('WET / DRY', activeWarp.mix, 0, 1, 0.01, v => patchWarp({ mix: v }), Math.round(activeWarp.mix * 100) + '%')}{activeWarp.equation === 'power' && range('POWER EXPONENT', activeWarp.power, 0.25, 5, 0.05, v => patchWarp({ power: v }), activeWarp.power.toFixed(2))}{activeWarp.equation === 'chaos' && <>{range('ITERATIONS', activeWarp.iterations, 1, 12, 1, v => patchWarp({ iterations: v }), String(activeWarp.iterations))}{range('CHAOS FACTOR', activeWarp.chaos, 0.5, 4, 0.01, v => patchWarp({ chaos: v }), activeWarp.chaos.toFixed(2))}</>}</div><p className="sub-description">GRAIN-BASED PITCH SHIFT · APPROXIMATELY TIME-PRESERVING · EQUATION SELECTS THE PITCH-RATIO CURVE.</p></article>}{selectedProcessor !== 'temporal' && selectedProcessor !== 'spectral' && <article className="submodule processor-workspace processor-placeholder"><div className="sub-head"><h3>{({nonEuclidean:'AE / 03 · NON-EUCLIDEAN SPACE',attractor:'AE / 04 · ATTRACTOR ENGINE',oracle:'AE / 05 · ORACLE ENGINE',mutation:'AE / 06 · MUTATION MATRIX'} as const)[selectedProcessor]}</h3><span>NOT IMPLEMENTED</span></div><p className="sub-description">THIS PROCESSOR IS RESERVED IN THE ALIEN PROCESSING ENGINE ARCHITECTURE.</p></article>}
    <div className="processor-selector" role="tablist" aria-label="Alien processing modules">{([{id:'temporal',code:'AE / 01',name:'TEMPORAL FRACTURE',status:'IMPLEMENTED'},{id:'spectral',code:'AE / 02',name:'WARP ENGINE',status:'IMPLEMENTED'},{id:'nonEuclidean',code:'AE / 03',name:'NON-EUCLIDEAN SPACE',status:'PLANNED'},{id:'attractor',code:'AE / 04',name:'ATTRACTOR ENGINE',status:'PLANNED'},{id:'oracle',code:'AE / 05',name:'ORACLE ENGINE',status:'PLANNED'},{id:'mutation',code:'AE / 06',name:'MUTATION MATRIX',status:'PLANNED'}] as const).map(item => <button key={item.id} role="tab" aria-selected={selectedProcessor === item.id} className={'processor-tab ' + (selectedProcessor === item.id ? 'selected' : '') + (item.status === 'IMPLEMENTED' ? ' implemented' : '')} onClick={() => setSelectedProcessor(item.id)}><span>{item.code}</span><b>{item.name}</b><small>{item.status}</small></button>)}</div>
    <div className="effects-row"><b>CLASSIC EFFECTS</b><span>SIGNATURE REVERB</span><span>SIGNATURE DISTORTION</span><span>SIGNATURE DELAY</span><i>PLANNED</i></div></section>

    <section className="panel routing-panel"><SectionTitle index="04" title="ROUTING" note="SIGNAL PATH / PHASE 01"/><div className="parallel-routing"><div className="parallel-sources">{(['OSC 1','OSC 2','OSC 3','INPUT','SAMPLE'] as const).map((source,i)=><div className="parallel-route" key={source}><b>{source}</b><span>ADSR</span><i>→</i><span>LFO</span><i>→</i><span>FILTER</span><i>→</i><span>AE / FX</span><i>→</i><strong>BUS</strong></div>)}</div><div className="global-route"><b>GLOBAL BUS</b><i>→</i><span>GLOBAL ADSR</span><i>→</i><span>GLOBAL LFO</span><i>→</i><span>GLOBAL FILTER</span><i>→</i><span>GLOBAL AE / FX</span><i>→</i><strong>STEREO OUT</strong></div></div><p className="route-caption">FIVE INDEPENDENT SOURCE CHAINS SUM INTO A SEPARATE GLOBAL PROCESSING CHAIN.</p></section>

    <section className="panel output-panel"><SectionTitle index="05" title="OUTPUT" note="STEREO MONITOR / MASTER"/><div className="output-controls">{range('MASTER LEVEL', settings.master, 0, 1, 0.01, v => patch('master', v), `${Math.round(settings.master * 100)}%`)}<button className={'mute-button ' + (settings.muted ? 'muted' : '')} onClick={() => patch('muted', !settings.muted)}>{settings.muted ? 'MUTED' : 'MUTE'}</button><button className={'gate-trigger ' + (gate ? 'triggered' : '')} onClick={() => void toggleGate()}>{gate ? 'GATE OFF' : 'GATE ON'}<span>ADSR TRIGGER</span></button><div className="level-monitor"><span>OUTPUT RMS</span><div className="meter-track"><i style={{ width: `${Math.min(100, level * 420)}%` }}/></div><b>{(20 * Math.log10(Math.max(level, 0.00001))).toFixed(1)} dBFS</b></div></div></section>
    {error && <div className="error-message" role="status">{error}<button onClick={() => setError('')}>DISMISS</button></div>}
    <footer><span>THE GAZE / EXPERIMENTAL AUDIO SYSTEMS</span><span>WEB AUDIO API · DSP GRAPH 001</span></footer>
  </main>;
}
