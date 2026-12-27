// audio.js — DEEP DIMENSIONS procedural audio (GLOWWORM through R45). Web Audio API only: zero assets, zero deps.
// Safe to import in Node (headless tests): no AudioContext => every method no-ops.

export class GameAudio {
  constructor() {
    const w = (typeof window !== 'undefined') ? window : null;
    const AC = (w && (w.AudioContext || w.webkitAudioContext)) || null;
    this._ok = !!AC;
    this._AC = AC;
    this._ctx = null;
    this._master = null;
    this._noiseBuf = null;
    this._volume = 0.6; // conservative master level
    this._muted = false;
    this._intensity = 0; // 0..1, host sets it as the run deepens
    this._musicOn = false;
    this._musicWanted = false;
    this._pad = null;
    this._musicGain = null;
    this._pulseTimer = 0;
    this._pluckTimer = 0;
    this._lastShoot = -1; // throttle: 'shoot' fires many times/sec, must not buzz
    this._shootLive = 0; // cap concurrent shoot voices
    this._lastPick = -1;  // throttle: a burst of motes mustn't stack into a buzz
    this._pickLive = 0;
    this._lastKill = -1;  // throttle: pierce/seeker/aoe/flare burst-kill in dense fields
    this._killLive = 0;
    this._dimmed = false; // the dim state darkens the whole music bed
    this._boss = false;   // a Warden is alive: slow heartbeat, plucks held
    this._lastShockTel = -1; // shockwave telegraph: one per state entry, guarded anyway
    this._lastRumble = -1;  // Warden pre-warning rumble: once per window, guarded anyway
    this._lastShock = -1;    // shockwave boom: one per ring
  }

  // Call from the first user gesture; creates/resumes the context lazily. Repeat-safe.
  unlock() {
    if (!this._ok) return;
    try {
      if (!this._ctx) this._initGraph();
      const c = this._ctx;
      if (c.state === 'suspended') {
        const p = c.resume();
        if (p && p.then) p.then(() => { if (this._musicWanted) this._startBed(); }).catch(() => {});
      }
      if (c.state === 'running' && this._musicWanted) this._startBed();
    } catch (e) { /* a failed unlock must never break the game */ }
  }

  play(name) {
    if (!this._ok) return;
    if (!this._ctx) { this.unlock(); if (!this._ctx) return; } // auto-unlock
    if (this._ctx.state !== 'running') return; // don't queue events on a frozen clock
    const t = this._ctx.currentTime;
    try {
      switch (name) {
        case 'shoot': {
          if (t - this._lastShoot < 0.04 || this._shootLive >= 3) return; // throttled + capped: rapid fire mustn't stack
          this._lastShoot = t;
          this._shootLive++;
          setTimeout(() => { this._shootLive--; }, 100);
          this._tone({ t, type: 'triangle', f0: 2100, f1: 1500, dur: 0.07, gain: 0.05, attack: 0.002 });
          break;
        }
        case 'pick': {
          if (t - this._lastPick < 0.03 || this._pickLive >= 5) return; // throttled: a motes-burst mustn't stack
          this._lastPick = t;
          this._pickLive++;
          setTimeout(() => { this._pickLive--; }, 80);
          // Tiny bright sparkle: fast rising ping + a quiet high ghost.
          this._tone({ t, type: 'sine', f0: 1567, f1: 2093, dur: 0.12, gain: 0.11, attack: 0.003 });
          this._tone({ t: t + 0.05, type: 'sine', f0: 3136, dur: 0.16, gain: 0.04, attack: 0.004 });
          break;
        }
        case 'kill': {
          // Satisfying pop/thock: fast pitch drop + a little noise crack.
          // Throttled + capped like shoot/pick: burst kills (pierce, seeker,
          // aoe chains, the flare) must not stack identical thocks into a buzz.
          if (t - this._lastKill < 0.05 || this._killLive >= 4) return;
          this._lastKill = t;
          this._killLive++;
          setTimeout(() => { this._killLive--; }, 100);
          this._tone({ t, type: 'sine', f0: 190, f1: 70, dur: 0.14, gain: 0.3, attack: 0.002 });
          this._noiseHit({ t, dur: 0.06, gain: 0.11, type: 'highpass', f0: 900, q: 0.7 });
          break;
        }
        case 'bossdown':
          // Big warm boom, then an upward chime (A–E–A) for the payoff.
          this._tone({ t, type: 'sine', f0: 110, f1: 32, dur: 1.1, gain: 0.55, attack: 0.01, filterFreq: 420, filterQ: 0.5 });
          this._noiseHit({ t, dur: 0.5, gain: 0.18, type: 'lowpass', f0: 320, f1: 110 });
          [220, 329.63, 440].forEach((f, i) =>
            this._tone({ t: t + 0.18 + i * 0.09, type: 'triangle', f0: f, dur: 0.8, gain: 0.12, attack: 0.01 }));
          break;
        case 'hurt':
          // Low thud with a detuned double hit + short dark noise.
          this._tone({ t, type: 'sine', f0: 130, f1: 46, dur: 0.28, gain: 0.38, attack: 0.003 });
          this._tone({ t, type: 'sine', f0: 126, f1: 44, dur: 0.3, gain: 0.18, attack: 0.003 });
          this._noiseHit({ t, dur: 0.16, gain: 0.16, type: 'lowpass', f0: 420, f1: 140 });
          break;
        case 'dash':
          // Airy whoosh: bandpass noise sweeping up.
          this._noiseHit({ t, dur: 0.3, gain: 0.2, type: 'bandpass', f0: 600, f1: 5200, q: 1.1 });
          this._tone({ t, type: 'sine', f0: 900, f1: 2400, dur: 0.25, gain: 0.04, attack: 0.06 });
          break;
        case 'levelup':
          // Rising 3-note arpeggio in A minor pentatonic (A3–D4–E4).
          [220, 277.18, 329.63].forEach((f, i) =>
            this._tone({ t: t + i * 0.09, type: 'triangle', f0: f, dur: 0.35, gain: 0.15, attack: 0.008 }));
          break;
        case 'dim':
          // The dark takes you: a slow smooth sink + the floor falling away.
          // Must never read as 'hurt' (sharp 0.003s onset, detuned double, noise):
          // slow 0.09s onset, single voice, no noise, longer, lower floor (26Hz
          // vs hurt's 44Hz). It is the one sound the player must not misread.
          this._tone({ t, type: 'sine', f0: 120, f1: 26, dur: 1.15, gain: 0.24, attack: 0.09 });
          this._tone({ t: t + 0.18, type: 'sine', f0: 65, f1: 22, dur: 1.0, gain: 0.12, attack: 0.1 });
          break;
        case 'flare':
          // Re-lit: a loud pop + high shimmering cascade. Occupies 660-3136Hz so
          // it owns its frame against same-frame 'kill' thocks (70-190Hz) and the
          // 'levelup' arpeggio (220-329Hz) the re-lighting feed often triggers.
          this._tone({ t, type: 'triangle', f0: 660, f1: 1320, dur: 0.35, gain: 0.22, attack: 0.004 });
          this._tone({ t: t + 0.08, type: 'sine', f0: 2093, dur: 0.45, gain: 0.09, attack: 0.004 });
          this._tone({ t: t + 0.16, type: 'sine', f0: 3136, dur: 0.5, gain: 0.04, attack: 0.01 });
          break;
        case 'deep':
          // The deep speaks (R37's moment): a ~55Hz swell + one low bell — the
          // gift comes from the dark. Slower attack and lower gain than the
          // 'dim' sink (120→26) or the boss boom (110→32): it is an OFFER,
          // not a state change.
          this._tone({ t, type: 'sine', f0: 55, f1: 41, dur: 1.6, gain: 0.2, attack: 0.5 });
          this._tone({ t: t + 0.4, type: 'sine', f0: 110, f1: 108, dur: 2.2, gain: 0.07, attack: 0.15 });
          break;
        case 'descent':
          // Portal acts (R39): stepping through — the floor drops away
          // (fast sink, brighter than 'dim') and the new world blooms in.
          // The arrival chime sits at 880-1760Hz so it can't muddy a
          // same-frame 'levelup' arpeggio (220-330Hz) — the mote-to-XP
          // conversion on descent can feed a level-up.
          this._tone({ t, type: 'sine', f0: 220, f1: 44, dur: 0.5, gain: 0.2, attack: 0.05 });
          this._noiseHit({ t, dur: 0.4, gain: 0.08, type: 'lowpass', f0: 900, f1: 160 });
          this._tone({ t: t + 0.45, type: 'triangle', f0: 880, dur: 0.6, gain: 0.1, attack: 0.01 });
          this._tone({ t: t + 0.58, type: 'triangle', f0: 1760, dur: 0.7, gain: 0.05, attack: 0.01 });
          break;
        case 'shatter':
          // Remembered: you break, not die — a high glass burst over the flare
          // pop. Owns the 2.5-5kHz band so it rides the same-frame 'flare'
          // (660-3136Hz) without muddying it.
          this._noiseHit({ t, dur: 0.5, gain: 0.2, type: 'highpass', f0: 2500, q: 0.8 });
          this._tone({ t, type: 'sine', f0: 2400, f1: 420, dur: 0.7, gain: 0.08, attack: 0.004 });
          break;
        case 'search':
          // The blind Warden sweeping far away: a soft, half-buried groan —
          // "the dark is present." Fires every 2.5s for minutes; must stay quiet.
          this._tone({ t, type: 'sine', f0: 74, f1: 55, dur: 1.4, gain: 0.05, attack: 0.3 });
          break;
        case 'searchNear':
          // The blind Warden's next spore ring can REACH you: a double low pulse
          // that punches through the bed (150Hz start clears the pad's 110Hz
          // ceiling). The double hit is the mix's "threat" language (hurt, boss).
          this._tone({ t, type: 'sine', f0: 150, f1: 60, dur: 0.9, gain: 0.14, attack: 0.05 });
          this._tone({ t: t + 0.45, type: 'sine', f0: 150, f1: 60, dur: 0.7, gain: 0.08, attack: 0.05 });
          break;
        case 'upgrade':
          // Warm two-note chime (G4–D5) with a faint octave shimmer.
          this._tone({ t, type: 'sine', f0: 392, dur: 0.4, gain: 0.14, attack: 0.01 });
          this._tone({ t: t + 0.12, type: 'sine', f0: 587.33, dur: 0.55, gain: 0.14, attack: 0.01 });
          this._tone({ t: t + 0.12, type: 'sine', f0: 1174.66, dur: 0.4, gain: 0.035, attack: 0.01 });
          break;
        // (R39 removed the old 'depth' riser with the 90s-tick depth advance;
        // the descent now plays its own 'descent' voice.)
        case 'wardenRumble': {
          // R47 pre-warning (4s before the Warden's mark): the cave itself
          // starts to hum — a slow rising sub-bed under low gravel. Builds
          // INTO the 'boss' boom that lands at the end of the window.
          if (t - this._lastRumble < 1.0) return;
          this._lastRumble = t;
          this._tone({ t, type: 'sine', f0: 28, f1: 52, dur: 3.6, gain: 0.26, attack: 0.9 });
          this._tone({ t: t + 0.3, type: 'triangle', f0: 31, f1: 58, dur: 3.3, gain: 0.05, attack: 0.9 });
          this._noiseHit({ t, dur: 3.6, gain: 0.03, type: 'lowpass', f0: 60, f1: 240 });
          break;
        }
        case 'boss': {
          const ctx = this._ctx; // deep boom + detuned low growl with slow tremolo
          this._tone({ t, type: 'sine', f0: 60, f1: 26, dur: 0.9, gain: 0.5, attack: 0.01 });
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.0001, t);
          g.gain.linearRampToValueAtTime(0.15, t + 0.18);
          g.gain.linearRampToValueAtTime(0.0001, t + 1.0);
          const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 190; lp.Q.value = 2.5;
          const o1 = ctx.createOscillator(); o1.type = 'sawtooth'; o1.frequency.value = 55;
          const o2 = ctx.createOscillator(); o2.type = 'sawtooth'; o2.frequency.value = 55.9;
          const lfo = ctx.createOscillator(); lfo.type = 'sine'; lfo.frequency.value = 6.5;
          const lg = ctx.createGain(); // tremolo amplitude, faded in and out
          lg.gain.setValueAtTime(0.0001, t);
          lg.gain.linearRampToValueAtTime(0.08, t + 0.18);
          lg.gain.linearRampToValueAtTime(0.0001, t + 1.0);
          lfo.connect(lg); lg.connect(g.gain);
          o1.connect(lp); o2.connect(lp); lp.connect(g); g.connect(this._master);
          [o1, o2, lfo].forEach((o) => { o.start(t); o.stop(t + 1.1); });
          break;
        }
        case 'shockwaveTelegraph': {
          // A2+ ground-ring wind-up: ~0.7s of chest pressure, NOT an attack.
          // One call per state entry; the interval guard stops same-frame
          // double-calls from stacking a second rumble.
          if (t - this._lastShockTel < 0.6) return;
          this._lastShockTel = t;
          // Slow 40→90Hz rise with a 0.2s onset: pressure building under you
          this._tone({ t, type: 'sine', f0: 40, f1: 90, dur: 0.7, gain: 0.34, attack: 0.2 });
          // Faint detuned triangle thickens the rumble; the low noise bed that
          // opens from 90→260Hz is the "gravel in the floor"
          this._tone({ t: t + 0.06, type: 'triangle', f0: 44, f1: 88, dur: 0.64, gain: 0.07, attack: 0.25 });
          this._noiseHit({ t, dur: 0.7, gain: 0.045, type: 'lowpass', f0: 90, f1: 260 });
          break;
        }
        case 'shockwave': {
          // The ring detonates: sub-thump, louder than 'boss' but ~0.4s — the
          // short decay is what keeps the 'hurt' audible when the ring
          // crosses you moments after the boom.
          if (t - this._lastShock < 0.5) return; // one boom per ring
          this._lastShock = t;
          this._tone({ t, type: 'sine', f0: 120, f1: 30, dur: 0.4, gain: 0.6, attack: 0.003 });
          // low-band gravel crash, fast decay + a brief high-band crackle
          this._noiseHit({ t, dur: 0.28, gain: 0.26, type: 'lowpass', f0: 700, f1: 110 });
          this._noiseHit({ t, dur: 0.1, gain: 0.09, type: 'highpass', f0: 1500, q: 0.7 });
          break;
        }
        case 'phase': {
          // A3 void flicker: a "reversed" whoosh — bandpass sweeps up while the
          // gain snaps OFF instead of fading — plus a tiny detuned high-sine
          // pair. Subtle: a reality glitch, not a jumpscare.
          const ctx = this._ctx;
          const src = ctx.createBufferSource(); src.buffer = this._noise();
          const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.2;
          f.frequency.setValueAtTime(500, t);
          f.frequency.exponentialRampToValueAtTime(4200, t + 0.22);
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.0001, t);
          g.gain.linearRampToValueAtTime(0.15, t + 0.2);
          g.gain.setValueAtTime(0.0001, t + 0.24); // hard cut = the reversed snap
          src.connect(f); f.connect(g); g.connect(this._master);
          src.start(t); src.stop(t + 0.3);
          this._tone({ t, type: 'sine', f0: 2489, dur: 0.3, gain: 0.05, attack: 0.05 });
          this._tone({ t, type: 'sine', f0: 2520, dur: 0.3, gain: 0.05, attack: 0.05 });
          break;
        }
        case 'gameover':
          // slow power-down: falling tones through a closing lowpass + final thud
          this._tone({ t, type: 'sine', f0: 330, f1: 41.2, dur: 1.8, gain: 0.2, attack: 0.01, filterFreq: 3000, filterF1: 160 });
          this._tone({ t, type: 'sine', f0: 220, f1: 27.5, dur: 1.8, gain: 0.1, attack: 0.01, filterFreq: 2500, filterF1: 140 });
          this._tone({ t: t + 1.35, type: 'sine', f0: 50, f1: 30, dur: 0.55, gain: 0.22, attack: 0.01 });
          break;
      }
    } catch (e) { /* one bad voice must never break the game */ }
  }

  // Begin the looping ambient bed. Idempotent; remembers intent until unlocked.
  startMusic() {
    if (!this._ok) return;
    this._musicWanted = true;
    try {
      if (!this._ctx) this.unlock();
      else if (this._ctx.state === 'running') this._startBed();
    } catch (e) {}
  }

  stopMusic() {
    this._musicWanted = false;
    if (!this._ok || !this._musicOn || !this._ctx) return;
    this._musicOn = false;
    clearInterval(this._pulseTimer);
    clearInterval(this._pluckTimer);
    const t = this._ctx.currentTime;
    const pad = this._pad, mg = this._musicGain;
    try {
      mg.gain.cancelScheduledValues(t);
      mg.gain.setTargetAtTime(0.0001, t, 0.3); // short fade-out
    } catch (e) {}
    setTimeout(() => { // after the fade, tear the pad down
      try {
        pad.oscs.concat(pad.lfo, pad.lfo2).forEach((o) => o.stop());
        mg.disconnect();
      } catch (e) {}
      // Identity guard: a one-tap retry inside these 1500 ms may have started a
      // NEW bed — tear down this old one, but only null the fields if they still
      // point at it (or the fresh run's pad would go silent).
      if (this._pad === pad) this._pad = null;
      if (this._musicGain === mg) this._musicGain = null;
    }, 1500);
  }

  // x in [0,1]: faster pulse, brighter timbre, off-beat layer + denser plucks as it climbs.
  setIntensity(x) {
    const v = Math.max(0, Math.min(1, Number(x) || 0));
    this._intensity = v;
    if (!this._ok || !this._musicOn || !this._ctx) return;
    const t = this._ctx.currentTime;
    try {
      // State-aware: while unlit (dim) or while a Warden lives (boss) the bed
      // stays darkened — 'boss' and 'descend' can fire on the same frame, so
      // this must not undo what setBoss/setDim just scheduled (proven clobber, R7).
      const target = this._dimmed ? 140 : this._boss ? 300 : 400 + 900 * v;
      const level = this._musicLevel() * (this._dimmed ? 0.5 : 1) * (this._boss ? 0.75 : 1);
      this._pad.padFilter.frequency.setTargetAtTime(target, t, 1.2);
      this._musicGain.gain.setTargetAtTime(level, t, 1.0);
    } catch (e) {}
    clearInterval(this._pulseTimer); // restart the clocks at the new tempo
    this._pulseTimer = setInterval(() => this._beat(), this._pulseMs());
    clearInterval(this._pluckTimer);
    if (!this._boss)
      this._pluckTimer = setInterval(() => { if (Math.random() < this._pluckP()) this._pluck(); }, this._pluckMs());
  }

  // The dim state darkens the whole bed: 140Hz lowpass = the light going out,
  // and the slow 1.2s release on re-light is the flare's musical swell. Fast in, slow out.
  setDim(on) {
    this._dimmed = !!on;
    if (!this._ok || !this._musicOn || !this._ctx) return;
    const t = this._ctx.currentTime;
    try {
      // Respect the boss cap: a mid-boss re-light swells to the boss's darkened
      // bed, not to full brightness.
      const bright = this._boss ? 300 : 400 + 900 * this._intensity;
      this._pad.padFilter.frequency.setTargetAtTime(on ? 140 : bright, t, on ? 0.35 : 1.2);
      this._musicGain.gain.setTargetAtTime(this._musicLevel() * (this._dimmed ? 0.5 : 1) * (this._boss ? 0.75 : 1), t, on ? 0.4 : 1.2);
    } catch (e) {}
  }

  // Boss phase: a slow 73 BPM heartbeat, plucks held, pad darkened — the room
  // holds its breath while the Warden lives. Gives late runs (which are Warden
  // fight after Warden fight) a musical phase of their own.
  setBoss(on) {
    this._boss = !!on;
    if (!this._ok || !this._musicOn || !this._ctx) return;
    const t = this._ctx.currentTime;
    try {
      const bright = this._dimmed ? 140 : 400 + 900 * this._intensity;
      this._pad.padFilter.frequency.setTargetAtTime(on ? Math.min(bright, 300) : bright, t, 0.8);
      this._musicGain.gain.setTargetAtTime(this._musicLevel() * (this._dimmed ? 0.5 : 1) * (on ? 0.75 : 1), t, 0.8);
    } catch (e) {}
    clearInterval(this._pluckTimer);
    if (!on) this._pluckTimer = setInterval(() => { if (Math.random() < this._pluckP()) this._pluck(); }, this._pluckMs());
    clearInterval(this._pulseTimer);
    this._pulseTimer = setInterval(() => this._beat(), this._pulseMs());
  }

  toggleMute() {
    this._muted = !this._muted;
    if (this._ok && this._master && this._ctx) {
      try {
        this._master.gain.setTargetAtTime(this._muted ? 0 : this._volume, this._ctx.currentTime, 0.04);
      } catch (e) {}
    }
  }

  get muted() { return this._muted; }

  _initGraph() {
    const ctx = (this._ctx = new this._AC());
    this._master = ctx.createGain();
    this._master.gain.value = this._muted ? 0 : this._volume;
    const comp = ctx.createDynamicsCompressor(); // keeps stacked voices from clipping
    comp.threshold.value = -18; comp.knee.value = 24; comp.ratio.value = 4;
    comp.attack.value = 0.004; comp.release.value = 0.18;
    this._master.connect(comp);
    comp.connect(ctx.destination);
  }

  _noise() {
    if (this._noiseBuf) return this._noiseBuf;
    const ctx = this._ctx;
    const len = Math.floor(ctx.sampleRate); // 1 s of white noise, reused everywhere
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return (this._noiseBuf = buf);
  }

  // Oscillator voice (freq ramp + gain envelope). o: { t, type, f0, f1?, dur, gain, attack, filterFreq?, filterF1?, filterQ? }
  _tone(o, dest) {
    const ctx = this._ctx;
    const t = o.t;
    const osc = ctx.createOscillator();
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(o.f0, t);
    if (o.f1 != null) osc.frequency.exponentialRampToValueAtTime(Math.max(1, o.f1), t + o.dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(o.gain != null ? o.gain : 0.2, t + (o.attack != null ? o.attack : 0.005));
    g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
    let head = osc;
    if (o.filterFreq) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass'; f.Q.value = o.filterQ != null ? o.filterQ : 0.8;
      f.frequency.setValueAtTime(o.filterFreq, t);
      if (o.filterF1 != null) f.frequency.exponentialRampToValueAtTime(Math.max(20, o.filterF1), t + o.dur);
      head.connect(f);
      head = f;
    }
    head.connect(g);
    g.connect(dest || this._master);
    osc.start(t);
    osc.stop(t + o.dur + 0.08);
  }

  // One filtered noise burst. o: { t, dur, gain, type, f0, f1?, q? }
  _noiseHit(o, dest) {
    const ctx = this._ctx;
    const t = o.t;
    const src = ctx.createBufferSource();
    src.buffer = this._noise();
    const f = ctx.createBiquadFilter();
    f.type = o.type || 'lowpass'; f.Q.value = o.q != null ? o.q : 0.8;
    f.frequency.setValueAtTime(o.f0, t);
    if (o.f1 != null) f.frequency.exponentialRampToValueAtTime(Math.max(20, o.f1), t + o.dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(o.gain != null ? o.gain : 0.2, t + Math.min(0.02, o.dur * 0.3));
    g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
    src.connect(f); f.connect(g); g.connect(dest || this._master);
    src.start(t);
    src.stop(t + o.dur + 0.05);
  }

  // Dark bed: detuned A1-A2 chord, lowpassed with slow shimmer/breathing LFOs,
  // a gentle low pulse, sparse pentatonic plucks.
  _startBed() {
    if (this._musicOn || !this._ctx || this._ctx.state !== 'running') return;
    const ctx = this._ctx, t = ctx.currentTime;
    this._musicOn = true;

    this._musicGain = ctx.createGain();
    this._musicGain.gain.setValueAtTime(0.0001, t);
    this._musicGain.gain.exponentialRampToValueAtTime(this._musicLevel(), t + 2); // slow fade-in
    this._musicGain.connect(this._master);

    const padGain = ctx.createGain(); padGain.gain.value = 0.14;
    const padFilter = ctx.createBiquadFilter();
    padFilter.type = 'lowpass'; padFilter.Q.value = 0.6;
    padFilter.frequency.value = 400 + 900 * this._intensity;

    const notes = [
      [55, 'sine', 0.5],
      [55 * 1.0045, 'sine', 0.4],  // detuned copy: slow beating, warm thickness
      [65.41, 'sine', 0.34],       // C2
      [82.41, 'triangle', 0.26],   // E2
      [110, 'sine', 0.16],         // A2, air up top
    ];
    const oscs = notes.map(([f, ty, gv]) => {
      const o = ctx.createOscillator(); o.type = ty; o.frequency.value = f;
      const g = ctx.createGain(); g.gain.value = gv;
      o.connect(g); g.connect(padGain); o.start(t);
      return o;
    });

    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.06;
    const lfoG = ctx.createGain(); lfoG.gain.value = 180;
    lfo.connect(lfoG); lfoG.connect(padFilter.frequency); lfo.start(t); // shimmer
    const lfo2 = ctx.createOscillator(); lfo2.frequency.value = 0.09;
    const lfo2G = ctx.createGain(); lfo2G.gain.value = 0.035;
    lfo2.connect(lfo2G); lfo2G.connect(padGain.gain); lfo2.start(t); // breathing

    padGain.connect(padFilter);
    padFilter.connect(this._musicGain);
    this._pad = { oscs, lfo, lfo2, padGain, padFilter };

    this._pulseTimer = setInterval(() => this._beat(), this._pulseMs());
    this._pluckTimer = setInterval(() => { if (Math.random() < this._pluckP()) this._pluck(); }, this._pluckMs());
  }

  _musicLevel() { return 0.3 + 0.25 * this._intensity; }
  _pulseMs() { return this._boss ? 820 : Math.round(1400 - 950 * this._intensity); } // ~43 -> ~133 BPM; 73 BPM while the Warden lives
  _pluckMs() { return Math.round(900 - 450 * this._intensity); }
  _pluckP() { return 0.15 + 0.4 * this._intensity; }

  // Gentle low heartbeat; past ~0.55 intensity an off-beat layer joins.
  _beat() {
    if (!this._musicOn || !this._ctx) return;
    const t = this._ctx.currentTime;
    try {
      this._tone({ t, type: 'sine', f0: 58, f1: 36, dur: 0.32, gain: 0.4, attack: 0.004 }, this._musicGain);
      if (this._intensity > 0.55)
        this._tone({ t: t + this._pulseMs() / 2000, type: 'sine', f0: 50, f1: 34, dur: 0.22, gain: 0.2, attack: 0.004 }, this._musicGain);
    } catch (e) {}
  }

  // Sparse A-minor-pentatonic plucks; half are echoed for cavern space.
  _pluck() {
    if (!this._musicOn || !this._ctx) return;
    const t = this._ctx.currentTime;
    const SCALE = [220, 261.63, 293.66, 329.63, 392, 440, 523.25];
    try {
      const f = SCALE[(Math.random() * SCALE.length) | 0];
      this._tone({ t, type: 'triangle', f0: f, dur: 0.7, gain: 0.12, attack: 0.004, filterFreq: 2400, filterQ: 0.5 }, this._musicGain);
      if (Math.random() < 0.5)
        this._tone({ t: t + 0.3, type: 'triangle', f0: f, dur: 0.5, gain: 0.04, attack: 0.01, filterFreq: 1800, filterQ: 0.5 }, this._musicGain);
    } catch (e) {}
  }
}

export function createAudio() { return new GameAudio(); }
export default createAudio;
