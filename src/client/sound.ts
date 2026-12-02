// Zero-asset Web Audio API synthesizer for tactile railway sound design
class RailAudio {
  private ctx: AudioContext | null = null;
  public muted = false;

  private ensure(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private tone(freq: number, dur: number, type: OscillatorType, gainVal: number, delay = 0) {
    const ctx = this.ensure();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(gainVal, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  public clickTrack() {
    this.tone(440, 0.045, 'triangle', 0.11);
    this.tone(660, 0.035, 'sine', 0.06, 0.015);
  }

  public eraseTrack() {
    this.tone(240, 0.05, 'sine', 0.08);
  }

  public dispatchWhistle() {
    this.tone(523.25, 0.12, 'triangle', 0.11, 0);
    this.tone(659.25, 0.16, 'triangle', 0.1, 0.05);
  }

  public tickStep(step: number) {
    this.tone(170 + (step % 2) * 28, 0.028, 'square', 0.025);
  }

  public nearMissSpark() {
    this.tone(880, 0.09, 'sine', 0.12, 0);
    this.tone(1318.5, 0.14, 'triangle', 0.1, 0.04);
  }

  public crashBang() {
    this.tone(150, 0.24, 'sawtooth', 0.16, 0);
    this.tone(92, 0.32, 'square', 0.14, 0.03);
    this.tone(118, 0.22, 'sawtooth', 0.12, 0.09);
  }

  public victoryChord() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, idx) => this.tone(n, 0.28, 'triangle', 0.11, idx * 0.07));
  }
}

export const railAudio = new RailAudio();
