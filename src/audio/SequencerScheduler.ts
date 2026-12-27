import type { AudioEngine, EngineSettings } from './AudioEngine';

/** Audio-clock lookahead scheduler. JavaScript only wakes the scheduler; note
 * on/off automation is placed directly on the Web Audio timeline. */
export class SequencerScheduler {
  constructor(private readonly engine: AudioEngine) {}

  start(
    steps: boolean[],
    bpm: number,
    octave: number,
    settings: EngineSettings,
    onStep: (step: number) => void,
  ) {
    const stepDuration = 60 / Math.max(40, Math.min(240, bpm)) / 4;
    const lookAheadSeconds = 0.05;
    let nextStepTime = this.engine.currentTime + 0.025;
    let stepNumber = 0;
    let previousKey: string | null = null;
    let stopped = false;

    const schedule = () => {
      if (stopped || this.engine.state !== 'running') return;
      const horizon = this.engine.currentTime + lookAheadSeconds;
      while (nextStepTime < horizon) {
        const step = stepNumber % 16;
        if (previousKey) this.engine.noteOff(previousKey, 0.015, nextStepTime);
        onStep(step);
        if (steps[step]) {
          const key = `sequencer-${stepNumber}`;
          const midi = 21 + octave * 12 + (step % 12);
          this.engine.noteOn(key, midi, settings, false, 0, nextStepTime);
          this.engine.noteOff(key, 0.015, nextStepTime + stepDuration * 0.82);
          previousKey = key;
        } else {
          previousKey = null;
        }
        stepNumber += 1;
        nextStepTime += stepDuration;
      }
    };

    schedule();
    const timer = setInterval(schedule, 15);
    return () => {
      stopped = true;
      clearInterval(timer);
      if (previousKey) this.engine.noteOff(previousKey, 0.015);
      onStep(-1);
    };
  }
}
