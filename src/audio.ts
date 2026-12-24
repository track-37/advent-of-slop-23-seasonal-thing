// All-synth WebAudio: the fluorescent hum-buzz, carpet footsteps, and
// occasional distant mechanical clanks (the building is alive, nobody is).
// No music, ever.
// The Shepard stack: five octaves under a sliding gaussian window (sigma 0.75
// octaves - narrow enough that one or two voices dominate at a time, so the
// pitch reads as a single falling tone instead of a broad chord). The static
// profile is a GENTLE tilt only: an asymmetric profile pins the perceived
// centroid mid-stack and the descent stalls (see shepard-diagnosis.png).
const SHEP_FREQS = [30, 60, 120, 240, 480];
const SHEP_PROFILE = [0.95, 1, 0.95, 0.85, 0.75];
const SHEP_SIGMA = 0.75;
const SHEP_PEAK = 0.9;

export class Sound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private nextClank = 0;
  private started = false;
  private shepardGains: GainNode[] = [];
  private shepardOscs: OscillatorNode[] = [];
  muted = false;

  /** Must be called from a user gesture. */
  start(): void {
    if (this.started) return;
    this.started = true;
    const Ctor = window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (Ctor === undefined) return;
    const ctx = new Ctor();
    this.ctx = ctx;
    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : 0.75;
    master.connect(ctx.destination);
    this.master = master;

    // 2 s of noise, reused by buzz/steps/clanks.
    const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;

    // --- Fluorescent hum: 120 Hz saw through a lowpass + harmonics + tube buzz.
    const hum = ctx.createGain();
    hum.gain.value = 0.055;
    hum.connect(master);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 420;
    lp.Q.value = 0.7;
    lp.connect(hum);

    const o1 = ctx.createOscillator();
    o1.type = 'sawtooth';
    o1.frequency.value = 120;
    const g1 = ctx.createGain();
    // Ballast deliberately quiet: the descending stack must stay the loudest
    // tonal element, or the ear anchors on the constant buzz and the glide
    // reads as monotone.
    g1.gain.value = 0.15;
    o1.connect(g1).connect(lp);
    o1.start();

    for (const [f, g] of [[240, 0.05], [360, 0.025], [480, 0.012]] as const) {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = f;
      const gn = ctx.createGain();
      gn.gain.value = g;
      o.connect(gn).connect(hum);
      o.start();
    }

    // Tube buzz: bandpassed noise.
    if (this.noiseBuf !== null) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      src.loop = true;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 2400;
      bp.Q.value = 9;
      const bg = ctx.createGain();
      bg.gain.value = 0.045;
      src.connect(bp).connect(bg).connect(hum);
      src.start();
    }

    // Slow amplitude wobble, like the whole floor's wiring breathing.
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 0.37;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.008;
    lfo.connect(lfoGain).connect(hum.gain);
    lfo.start();

    // --- Shepard hum: a real stack. Five static octaves (30-480 Hz) whose
    // amplitudes follow a gaussian window sliding down one octave per 5 s,
    // wrapped over the stack's own range so the descent never ends. A static
    // profile keeps it low: loudest at 60 Hz, slight dip at 30, slow steady
    // fall-off upward. Every frame the gains are normalised to a constant
    // total, so the tone can never pulse, and the frequencies never change,
    // so the wrap cannot click. Folded into the hum bus for its character.
    const shepardLP = ctx.createBiquadFilter();
    shepardLP.type = 'lowpass';
    shepardLP.frequency.value = 400;
    shepardLP.Q.value = 0.7;
    shepardLP.connect(hum);
    for (const freq of SHEP_FREQS) {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = freq;
      const g = ctx.createGain();
      g.gain.value = 0;
      o.connect(g).connect(shepardLP);
      o.start();
      this.shepardOscs.push(o);
      this.shepardGains.push(g);
    }

    this.nextClank = ctx.currentTime + 10 + Math.random() * 15;
  }

  /** Call every frame; schedules the random distant clanks and slides the
   *  Shepard envelope down one octave per five seconds. */
  update(t: number): void {
    const ctx = this.ctx;
    if (ctx === null) return;
    if (t >= this.nextClank) {
      this.clank();
      this.nextClank = t + 18 + Math.random() * 35;
    }
    // Shepard stack: window centre slides down one octave per 5 s (starting
    // at the top of the stack so the dominant always falls); gains are
    // normalised to a constant total so the level never pulses.
    const c = 4 - t / 5;
    const amps: number[] = [];
    let sum = 0;
    for (let k = 0; k < SHEP_FREQS.length; k++) {
      let d = k - c;
      d -= SHEP_FREQS.length * Math.round(d / SHEP_FREQS.length);
      const a = SHEP_PROFILE[k]! * Math.exp(-(d * d) / (2 * SHEP_SIGMA * SHEP_SIGMA));
      amps.push(a);
      sum += a;
    }
    for (let k = 0; k < this.shepardGains.length; k++) {
      const g = this.shepardGains[k];
      const a = amps[k];
      if (g !== undefined && a !== undefined && sum > 0) {
        g.gain.value = SHEP_PEAK * (a / sum);
      }
    }
  }

  /** Distant mechanical thud + rattle, quiet, randomly panned. */
  private clank(): void {
    const ctx = this.ctx;
    const master = this.master;
    if (ctx === null || master === null || this.noiseBuf === null) return;
    const t0 = ctx.currentTime;
    const pan = ctx.createStereoPanner();
    pan.pan.value = Math.random() * 1.6 - 0.8;
    pan.connect(master);

    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.value = 55 + Math.random() * 60;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 320;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.05 + Math.random() * 0.03, t0 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.55);
    o.connect(lp).connect(g).connect(pan);
    o.start(t0);
    o.stop(t0 + 0.6);

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 700 + Math.random() * 900;
    bp.Q.value = 2;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, t0);
    ng.gain.exponentialRampToValueAtTime(0.02, t0 + 0.015);
    ng.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.18);
    src.connect(bp).connect(ng).connect(pan);
    src.start(t0, Math.random());
    src.stop(t0 + 0.25);
  }

  /** Carpet footstep: soft noise thump + low body thud. */
  step(): void {
    const ctx = this.ctx;
    const master = this.master;
    if (ctx === null || master === null || this.noiseBuf === null) return;
    const t0 = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 380 + Math.random() * 260;
    bp.Q.value = 0.8;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.07 + Math.random() * 0.02, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.09);
    src.connect(bp).connect(g).connect(master);
    src.start(t0, Math.random());
    src.stop(t0 + 0.12);

    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.value = 62 + Math.random() * 14;
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.0001, t0);
    og.gain.exponentialRampToValueAtTime(0.045, t0 + 0.01);
    og.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.07);
    o.connect(og).connect(master);
    o.start(t0);
    o.stop(t0 + 0.09);
  }

  /** Electrical blip when a nearby fixture flickers. */
  flickerBuzz(near: boolean): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!near || ctx === null || master === null) return;
    const t0 = ctx.currentTime;
    for (let i = 0; i < 3; i++) {
      const o = ctx.createOscillator();
      o.type = 'square';
      o.frequency.value = 120;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 900;
      const g = ctx.createGain();
      const ts = t0 + i * 0.05;
      g.gain.setValueAtTime(0.0001, ts);
      g.gain.exponentialRampToValueAtTime(0.028, ts + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, ts + 0.04);
      o.connect(lp).connect(g).connect(master);
      o.start(ts);
      o.stop(ts + 0.05);
    }
  }

  /** Debug: current glide frequencies/gains (headless probes only). */
  shepardDebug(): Array<{ f: number; g: number }> {
    return this.shepardOscs.map((o, i) => ({
      f: o.frequency.value,
      g: this.shepardGains[i]?.gain.value ?? 0,
    }));
  }

  setMuted(m: boolean): void {
    this.muted = m;
    const ctx = this.ctx;
    const master = this.master;
    if (ctx === null || master === null) return;
    master.gain.cancelScheduledValues(ctx.currentTime);
    master.gain.setValueAtTime(master.gain.value, ctx.currentTime);
    master.gain.linearRampToValueAtTime(m ? 0 : 0.75, ctx.currentTime + 0.15);
  }
}