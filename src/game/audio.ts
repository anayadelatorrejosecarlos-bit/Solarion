/**
 * Procedural Web Audio sound engine for flight wind, sonic booms,
 * sizzling eye heat-vision lasers, and rooftop prop impacts.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private laserGain: GainNode | null = null;
  private laserOsc: OscillatorNode | null = null;
  private laserSub: OscillatorNode | null = null;
  private sizzleGain: GainNode | null = null;
  private muted = false;
  private ready = false;

  unlock(): void {
    if (this.ready) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      this.ctx = ctx;

      // Shared white noise buffer
      const bufSize = ctx.sampleRate * 2;
      const nb = ctx.createBuffer(1, bufSize, ctx.sampleRate);
      const out = nb.getChannelData(0);
      for (let i = 0; i < bufSize; i++) out[i] = Math.random() * 2 - 1;
      this.noiseBuffer = nb;

      // Continuous wind rush loop
      const windSrc = ctx.createBufferSource();
      windSrc.buffer = nb;
      windSrc.loop = true;
      const wf = ctx.createBiquadFilter();
      wf.type = 'bandpass';
      wf.frequency.value = 320;
      wf.Q.value = 1.1;
      const wg = ctx.createGain();
      wg.gain.value = 0;
      windSrc.connect(wf);
      wf.connect(wg);
      wg.connect(ctx.destination);
      windSrc.start();
      this.windFilter = wf;
      this.windGain = wg;

      // Continuous heat-vision laser hum
      const lo = ctx.createOscillator();
      lo.type = 'sawtooth';
      lo.frequency.value = 148;
      const ls = ctx.createOscillator();
      ls.type = 'triangle';
      ls.frequency.value = 74;
      const lf = ctx.createBiquadFilter();
      lf.type = 'lowpass';
      lf.frequency.value = 920;
      const lg = ctx.createGain();
      lg.gain.value = 0;
      lo.connect(lf);
      ls.connect(lf);
      lf.connect(lg);
      lg.connect(ctx.destination);
      lo.start();
      ls.start();
      this.laserOsc = lo;
      this.laserSub = ls;
      this.laserGain = lg;

      // Laser impact sizzle noise
      const sizSrc = ctx.createBufferSource();
      sizSrc.buffer = nb;
      sizSrc.loop = true;
      const sf = ctx.createBiquadFilter();
      sf.type = 'highpass';
      sf.frequency.value = 1600;
      const sg = ctx.createGain();
      sg.gain.value = 0;
      sizSrc.connect(sf);
      sf.connect(sg);
      sg.connect(ctx.destination);
      sizSrc.start();
      this.sizzleGain = sg;

      this.ready = true;
    } catch {
      // AudioContext unavailable in restricted environment
    }
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (m && this.ctx) {
      const now = this.ctx.currentTime;
      this.windGain?.gain.setTargetAtTime(0, now, 0.04);
      this.laserGain?.gain.setTargetAtTime(0, now, 0.04);
      this.sizzleGain?.gain.setTargetAtTime(0, now, 0.04);
    }
  }

  updateContinuous(speedNorm: number, isFiring: boolean, isHitting: boolean, windStrength: number): void {
    if (!this.ready || !this.ctx || this.muted) return;
    const now = this.ctx.currentTime;

    const windVol = Math.min(0.11, (speedNorm * 0.075 + windStrength * 0.00025));
    const windFreq = 260 + speedNorm * 680 + windStrength * 2.5;
    this.windGain?.gain.setTargetAtTime(windVol, now, 0.08);
    this.windFilter?.frequency.setTargetAtTime(windFreq, now, 0.08);

    this.laserGain?.gain.setTargetAtTime(isFiring ? 0.085 : 0, now, 0.03);
    if (isFiring) {
      const pitchJitter = (Math.random() - 0.5) * 6;
      this.laserOsc?.frequency.setTargetAtTime(isHitting ? 168 + pitchJitter : 142 + pitchJitter, now, 0.04);
      this.laserSub?.frequency.setTargetAtTime(isHitting ? 84 : 71, now, 0.04);
    }
    this.sizzleGain?.gain.setTargetAtTime(isFiring && isHitting ? 0.05 : 0, now, 0.03);
  }

  playSonicBoom(): void {
    if (!this.ready || !this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(145, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.28);
    g.gain.setValueAtTime(0.18, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
    osc.connect(g);
    g.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.32);

    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const f = this.ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.setValueAtTime(900, now);
      f.frequency.exponentialRampToValueAtTime(220, now + 0.22);
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.09, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
      src.connect(f);
      f.connect(ng);
      ng.connect(this.ctx.destination);
      src.start(now);
      src.stop(now + 0.25);
    }
  }

  playPropBreak(): void {
    if (!this.ready || !this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(240 + Math.random() * 80, now);
    osc.frequency.exponentialRampToValueAtTime(65, now + 0.14);
    g.gain.setValueAtTime(0.08, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(g);
    g.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.18);
  }

  playExplosion(): void {
    if (!this.ready || !this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(118, now);
    osc.frequency.exponentialRampToValueAtTime(24, now + 0.38);
    g.gain.setValueAtTime(0.2, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(420, now);
    lp.frequency.exponentialRampToValueAtTime(90, now + 0.36);
    osc.connect(lp);
    lp.connect(g);
    g.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.42);

    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const f = this.ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.setValueAtTime(1400, now);
      f.frequency.exponentialRampToValueAtTime(180, now + 0.36);
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.14, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
      src.connect(f);
      f.connect(ng);
      ng.connect(this.ctx.destination);
      src.start(now);
      src.stop(now + 0.4);
    }
  }

  playRingChime(): void {
    if (!this.ready || !this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99];
    notes.forEach((freq, i) => {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      const t = now + i * 0.045;
      osc.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.09, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
      osc.connect(g);
      g.connect(this.ctx.destination);
      osc.start(t);
      osc.stop(t + 0.3);
    });
  }

  dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
      this.ready = false;
    }
  }
}
