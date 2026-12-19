/**
 * 怒下头骨 (Skull Dice) — 纯原生 WebAudio 程序化音效引擎
 * Zero external audio assets. Dark occult tabletop foley + formant voice + Balatro-grade pitch escalation.
 */

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const rand = (min, max) => min + Math.random() * (max - min);

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.sfxGain = null;
    this.ambienceGain = null;
    this.reverbSend = null;
    this.convolver = null;
    this.compressor = null;

    this._muted = false;
    this._masterVolume = 0.82;
    this._unlocked = false;

    this._whiteBuf = null;
    this._pinkBuf = null;
    this._brownBuf = null;

    this._ambienceNodes = null;
    this._ambienceWanted = false;

    this._lastMumbleAt = 0;
    this._lastImpactAt = { felt: 0, wood: 0, dice: 0 };
    this._lastHoverAt = 0;

    this._bindAutoUnlock();
  }

  get muted() {
    return this._muted;
  }

  isMuted() {
    return this._muted;
  }

  _bindAutoUnlock() {
    if (typeof window === 'undefined') return;
    const handler = () => {
      this.unlock();
      if (this._unlocked) {
        window.removeEventListener('pointerdown', handler, true);
        window.removeEventListener('keydown', handler, true);
        window.removeEventListener('touchstart', handler, true);
      }
    };
    window.addEventListener('pointerdown', handler, true);
    window.addEventListener('keydown', handler, true);
    window.addEventListener('touchstart', handler, true);
  }

  _ensureContext() {
    if (this.ctx) return this.ctx;
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;

    try {
      const ctx = new AudioCtx();
      this.ctx = ctx;

      // Dynamics safety limiter to keep dense dice rolls & Balatro combos clean
      this.compressor = ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -13;
      this.compressor.knee.value = 14;
      this.compressor.ratio.value = 4.5;
      this.compressor.attack.value = 0.004;
      this.compressor.release.value = 0.14;

      this.masterGain = ctx.createGain();
      this.masterGain.gain.value = this._muted ? 0 : this._masterVolume;

      this.sfxGain = ctx.createGain();
      this.sfxGain.gain.value = 0.92;

      this.ambienceGain = ctx.createGain();
      this.ambienceGain.gain.value = 0.32;

      // Dark stone-cellar short reverb bus
      this.reverbSend = ctx.createGain();
      this.reverbSend.gain.value = 0.24;

      this.convolver = ctx.createConvolver();
      this.convolver.buffer = this._createCellarIR(ctx, 0.72, 2.9);

      const reverbFilter = ctx.createBiquadFilter();
      reverbFilter.type = 'lowpass';
      reverbFilter.frequency.value = 1650;

      this.sfxGain.connect(this.masterGain);
      this.ambienceGain.connect(this.masterGain);
      this.reverbSend.connect(this.convolver);
      this.convolver.connect(reverbFilter);
      reverbFilter.connect(this.masterGain);

      this.masterGain.connect(this.compressor);
      this.compressor.connect(ctx.destination);

      this._buildNoiseBuffers(ctx);
      return ctx;
    } catch {
      return null;
    }
  }

  _buildNoiseBuffers(ctx) {
    const rate = ctx.sampleRate;
    const length = Math.floor(rate * 2.0);

    // White noise
    const white = ctx.createBuffer(2, length, rate);
    // Pink noise (Paul Kellet)
    const pink = ctx.createBuffer(2, length, rate);
    // Brown noise
    const brown = ctx.createBuffer(2, length, rate);

    for (let ch = 0; ch < 2; ch++) {
      const wData = white.getChannelData(ch);
      const pData = pink.getChannelData(ch);
      const bData = brown.getChannelData(ch);

      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      let lastOut = 0;

      for (let i = 0; i < length; i++) {
        const w = Math.random() * 2 - 1;
        wData[i] = w;

        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.96900 * b2 + w * 0.1538520;
        b3 = 0.86650 * b3 + w * 0.3104856;
        b4 = 0.55000 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.0168980;
        pData[i] = clamp((b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11, -1, 1);
        b6 = w * 0.115926;

        lastOut = (lastOut + 0.02 * w) / 1.02;
        bData[i] = clamp(lastOut * 3.4, -1, 1);
      }
    }

    this._whiteBuf = white;
    this._pinkBuf = pink;
    this._brownBuf = brown;
  }

  _createCellarIR(ctx, durationSec, decayPow) {
    const rate = ctx.sampleRate;
    const length = Math.floor(rate * durationSec);
    const ir = ctx.createBuffer(2, length, rate);

    for (let ch = 0; ch < 2; ch++) {
      const data = ir.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < length; i++) {
        const t = i / length;
        const env = Math.pow(1 - t, decayPow);
        const raw = (Math.random() * 2 - 1) * env;
        // One-pole darkening so late tail sounds like stone & felt
        const alpha = 0.35 * (1 - t * 0.65);
        lp += alpha * (raw - lp);
        data[i] = lp;
      }
    }
    return ir;
  }

  unlock() {
    const ctx = this._ensureContext();
    if (!ctx) return;

    if (ctx.state === 'suspended') {
      ctx.resume().then(() => {
        this._unlocked = true;
        if (this._ambienceWanted && !this._ambienceNodes) {
          this._spawnAmbience();
        }
      }).catch(() => {});
    } else {
      this._unlocked = true;
      if (this._ambienceWanted && !this._ambienceNodes) {
        this._spawnAmbience();
      }
    }
  }

  setMuted(muted) {
    this._muted = Boolean(muted);
    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(
        this._muted ? 0.0001 : this._masterVolume,
        now,
        0.025
      );
      if (this._muted) {
        this.masterGain.gain.setValueAtTime(0, now + 0.12);
      }
    }
    return this._muted;
  }

  toggleMute() {
    return this.setMuted(!this._muted);
  }

  _ready() {
    if (this._muted) return null;
    const ctx = this._ensureContext();
    if (!ctx) return null;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  _connectSfx(node, wetAmount = 0) {
    node.connect(this.sfxGain);
    if (wetAmount > 0 && this.reverbSend) {
      const send = this.ctx.createGain();
      send.gain.value = wetAmount;
      node.connect(send);
      send.connect(this.reverbSend);
    }
  }

  // =========================================================================
  // 1. 暗室环境底噪 (Tungsten Lamp 60Hz+120Hz Hum + Enclosed Cellar Air)
  // =========================================================================

  startAmbience() {
    this._ambienceWanted = true;
    const ctx = this._ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx.resume().then(() => {
        if (this._ambienceWanted && !this._ambienceNodes) {
          this._spawnAmbience();
        }
      }).catch(() => {});
      return;
    }
    if (!this._ambienceNodes) {
      this._spawnAmbience();
    }
  }

  _spawnAmbience() {
    const ctx = this.ctx;
    if (!ctx || this._ambienceNodes) return;

    const now = ctx.currentTime;
    const bus = ctx.createGain();
    bus.gain.setValueAtTime(0.0001, now);
    bus.gain.linearRampToValueAtTime(1.0, now + 1.4);
    bus.connect(this.ambienceGain);

    // 60Hz + 120Hz + faint 180Hz tungsten filament hum
    const humBus = ctx.createGain();
    humBus.gain.value = 0.048;

    const humFilter = ctx.createBiquadFilter();
    humFilter.type = 'lowpass';
    humFilter.frequency.value = 215;
    humFilter.Q.value = 1.1;

    const osc60 = ctx.createOscillator();
    osc60.type = 'sine';
    osc60.frequency.value = 60;
    const g60 = ctx.createGain();
    g60.gain.value = 0.68;

    const osc120 = ctx.createOscillator();
    osc120.type = 'triangle';
    osc120.frequency.value = 120;
    const g120 = ctx.createGain();
    g120.gain.value = 0.24;

    const osc180 = ctx.createOscillator();
    osc180.type = 'sine';
    osc180.frequency.value = 180;
    const g180 = ctx.createGain();
    g180.gain.value = 0.07;

    // Subtle filament power drift LFO
    const humLfo = ctx.createOscillator();
    humLfo.type = 'sine';
    humLfo.frequency.value = 0.14;
    const humLfoGain = ctx.createGain();
    humLfoGain.gain.value = 0.008;
    humLfo.connect(humLfoGain);
    humLfoGain.connect(humBus.gain);

    osc60.connect(g60); g60.connect(humFilter);
    osc120.connect(g120); g120.connect(humFilter);
    osc180.connect(g180); g180.connect(humFilter);
    humFilter.connect(humBus);
    humBus.connect(bus);

    // Deep enclosed room air (filtered brown noise)
    const airSrc = ctx.createBufferSource();
    airSrc.buffer = this._brownBuf;
    airSrc.loop = true;

    const airHp = ctx.createBiquadFilter();
    airHp.type = 'highpass';
    airHp.frequency.value = 34;

    const airLp = ctx.createBiquadFilter();
    airLp.type = 'lowpass';
    airLp.frequency.value = 175;
    airLp.Q.value = 0.7;

    const airLfo = ctx.createOscillator();
    airLfo.type = 'sine';
    airLfo.frequency.value = 0.07;
    const airLfoGain = ctx.createGain();
    airLfoGain.gain.value = 38;
    airLfo.connect(airLfoGain);
    airLfoGain.connect(airLp.frequency);

    const airGain = ctx.createGain();
    airGain.gain.value = 0.11;

    airSrc.connect(airHp);
    airHp.connect(airLp);
    airLp.connect(airGain);
    airGain.connect(bus);

    osc60.start(now);
    osc120.start(now);
    osc180.start(now);
    humLfo.start(now);
    airSrc.start(now);
    airLfo.start(now);

    this._ambienceNodes = {
      bus,
      sources: [osc60, osc120, osc180, humLfo, airSrc, airLfo],
    };
  }

  stopAmbience() {
    this._ambienceWanted = false;
    if (!this._ambienceNodes || !this.ctx) return;

    const { bus, sources } = this._ambienceNodes;
    this._ambienceNodes = null;

    const now = this.ctx.currentTime;
    try {
      bus.gain.cancelScheduledValues(now);
      bus.gain.setValueAtTime(bus.gain.value, now);
      bus.gain.linearRampToValueAtTime(0.0001, now + 0.55);
      for (const s of sources) {
        try { s.stop(now + 0.6); } catch {}
      }
    } catch {}
  }

  // =========================================================================
  // 2. 👀 含混低语拟声 (Formant Mumble — Inscryption / Buckshot Roulette)
  // =========================================================================

  playVoiceMumble(intensity = 0.6) {
    const ctx = this._ready();
    if (!ctx) return;

    const nowMs = performance.now();
    if (nowMs - this._lastMumbleAt < 36) return;
    this._lastMumbleAt = nowMs;

    const lvl = clamp(intensity, 0.15, 1.0);
    const now = ctx.currentTime;
    const dur = rand(0.068, 0.105);

    // Deep raspy guttural fundamental
    const f0 = rand(104, 152) + lvl * 22;

    const oscSaw = ctx.createOscillator();
    oscSaw.type = 'sawtooth';
    oscSaw.frequency.setValueAtTime(f0 * rand(1.02, 1.08), now);
    oscSaw.frequency.exponentialRampToValueAtTime(f0 * rand(0.84, 0.94), now + dur);

    const oscTri = ctx.createOscillator();
    oscTri.type = 'triangle';
    oscTri.frequency.setValueAtTime(f0 * 0.995, now);
    oscTri.frequency.exponentialRampToValueAtTime(f0 * 0.87, now + dur);

    const oscSub = ctx.createOscillator();
    oscSub.type = 'sine';
    oscSub.frequency.setValueAtTime(f0 * 0.5, now);
    oscSub.frequency.exponentialRampToValueAtTime(f0 * 0.44, now + dur);

    const mix = ctx.createGain();
    const gSaw = ctx.createGain(); gSaw.gain.value = 0.42;
    const gTri = ctx.createGain(); gTri.gain.value = 0.62;
    const gSub = ctx.createGain(); gSub.gain.value = 0.28;

    oscSaw.connect(gSaw); gSaw.connect(mix);
    oscTri.connect(gTri); gTri.connect(mix);
    oscSub.connect(gSub); gSub.connect(mix);

    // Primary muffled vocal formant (120Hz ~ 220Hz bandpass)
    const f1 = ctx.createBiquadFilter();
    f1.type = 'bandpass';
    f1.frequency.setValueAtTime(rand(125, 215), now);
    f1.Q.value = rand(2.6, 4.2);

    // Secondary soft chest-mouth formant for indistinct speech cadence
    const f2 = ctx.createBiquadFilter();
    f2.type = 'bandpass';
    f2.frequency.setValueAtTime(rand(320, 520), now);
    f2.Q.value = 3.8;
    const f2Gain = ctx.createGain();
    f2Gain.gain.value = 0.24;

    // Protective dark cap so it is never piercing
    const darkCap = ctx.createBiquadFilter();
    darkCap.type = 'lowpass';
    darkCap.frequency.value = 820;

    const env = ctx.createGain();
    const peak = 0.14 + lvl * 0.11;
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(peak, now + 0.009);
    env.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    mix.connect(f1);
    mix.connect(f2);
    f1.connect(darkCap);
    f2.connect(f2Gain);
    f2Gain.connect(darkCap);
    darkCap.connect(env);

    this._connectSfx(env, 0.2);

    oscSaw.start(now);
    oscTri.start(now);
    oscSub.start(now);
    oscSaw.stop(now + dur + 0.02);
    oscTri.stop(now + dur + 0.02);
    oscSub.stop(now + dur + 0.02);
  }

  // =========================================================================
  // 3. 骨骰与头骨物理拟音
  // =========================================================================

  playSkullShake() {
    const ctx = this._ready();
    if (!ctx) return;

    const now = ctx.currentTime;
    const hits = 6;

    // Hollow cranium low body thump
    const thump = ctx.createOscillator();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(165, now);
    thump.frequency.exponentialRampToValueAtTime(86, now + 0.085);
    const thumpEnv = ctx.createGain();
    thumpEnv.gain.setValueAtTime(0.0001, now);
    thumpEnv.gain.linearRampToValueAtTime(0.16, now + 0.008);
    thumpEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.095);
    thump.connect(thumpEnv);
    this._connectSfx(thumpEnv, 0.18);
    thump.start(now);
    thump.stop(now + 0.11);

    // Cluster of bone dice rattling inside hollow skull cavity
    let cursor = 0.01;
    for (let i = 0; i < hits; i++) {
      const t = now + cursor;
      cursor += rand(0.026, 0.052);
      const energy = i === 0 || i === hits - 1 ? 0.65 : rand(0.75, 1.0);

      // High ivory rattle burst
      const src = ctx.createBufferSource();
      src.buffer = this._whiteBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = rand(1850, 3550);
      bp.Q.value = rand(3.5, 5.5);

      const nEnv = ctx.createGain();
      nEnv.gain.setValueAtTime(0.0001, t);
      nEnv.gain.linearRampToValueAtTime(0.18 * energy, t + 0.003);
      nEnv.gain.exponentialRampToValueAtTime(0.0001, t + rand(0.018, 0.032));

      src.connect(bp);
      bp.connect(nEnv);
      this._connectSfx(nEnv, 0.16);
      src.start(t, rand(0, 1.4), 0.045);

      // Hollow bone cavity knock resonance
      const res = ctx.createOscillator();
      res.type = 'triangle';
      const rf = rand(430, 720);
      res.frequency.setValueAtTime(rf, t);
      res.frequency.exponentialRampToValueAtTime(rf * 0.78, t + 0.035);

      const rEnv = ctx.createGain();
      rEnv.gain.setValueAtTime(0.0001, t);
      rEnv.gain.linearRampToValueAtTime(0.11 * energy, t + 0.002);
      rEnv.gain.exponentialRampToValueAtTime(0.0001, t + 0.042);

      res.connect(rEnv);
      this._connectSfx(rEnv, 0.22);
      res.start(t);
      res.stop(t + 0.05);
    }
  }

  playDiceImpact(speed = 0.6, surface = 'felt') {
    const ctx = this._ready();
    if (!ctx) return;

    const kind = surface === 'wood' || surface === 'dice' ? surface : 'felt';
    const nowMs = performance.now();
    const minGap = kind === 'dice' ? 16 : 20;
    if (nowMs - this._lastImpactAt[kind] < minGap) return;
    this._lastImpactAt[kind] = nowMs;

    const s = clamp(speed, 0.05, 1.0);
    const vol = 0.06 + Math.pow(s, 1.3) * 0.36;
    const now = ctx.currentTime;

    if (kind === 'felt') {
      // Muffled heavy baize landing
      const body = ctx.createOscillator();
      body.type = 'sine';
      body.frequency.setValueAtTime(118 + s * 42, now);
      body.frequency.exponentialRampToValueAtTime(46, now + 0.046);
      const bodyEnv = ctx.createGain();
      bodyEnv.gain.setValueAtTime(0.0001, now);
      bodyEnv.gain.linearRampToValueAtTime(vol * 0.72, now + 0.003);
      bodyEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.052);
      body.connect(bodyEnv);
      this._connectSfx(bodyEnv, 0.08);
      body.start(now);
      body.stop(now + 0.06);

      // Soft felt puff
      const puff = ctx.createBufferSource();
      puff.buffer = this._pinkBuf;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 340 + s * 640;
      const pEnv = ctx.createGain();
      pEnv.gain.setValueAtTime(0.0001, now);
      pEnv.gain.linearRampToValueAtTime(vol * 0.58, now + 0.004);
      pEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.042);
      puff.connect(lp);
      lp.connect(pEnv);
      this._connectSfx(pEnv, 0.06);
      puff.start(now, rand(0, 1.5), 0.055);

      // Faint bone-weight click
      const click = ctx.createBufferSource();
      click.buffer = this._whiteBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = rand(1200, 1650) + s * 450;
      bp.Q.value = 3.0;
      const cEnv = ctx.createGain();
      cEnv.gain.setValueAtTime(0.0001, now);
      cEnv.gain.linearRampToValueAtTime(vol * 0.22, now + 0.0015);
      cEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.016);
      click.connect(bp);
      bp.connect(cEnv);
      this._connectSfx(cEnv, 0.08);
      click.start(now, rand(0, 1.5), 0.025);
      return;
    }

    if (kind === 'wood') {
      // Thick mahogany rail knock
      const fA = rand(265, 325);
      const fB = fA * rand(2.15, 2.45);
      [
        { f: fA, g: 0.62, d: 0.052 },
        { f: fB, g: 0.34, d: 0.032 },
      ].forEach(({ f, g, d }) => {
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(f * 1.12, now);
        osc.frequency.exponentialRampToValueAtTime(f * 0.85, now + d);
        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0001, now);
        env.gain.linearRampToValueAtTime(vol * g, now + 0.002);
        env.gain.exponentialRampToValueAtTime(0.0001, now + d);
        osc.connect(env);
        this._connectSfx(env, 0.16);
        osc.start(now);
        osc.stop(now + d + 0.015);
      });

      const snap = ctx.createBufferSource();
      snap.buffer = this._whiteBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1050 + s * 1450;
      bp.Q.value = 2.4;
      const sEnv = ctx.createGain();
      sEnv.gain.setValueAtTime(0.0001, now);
      sEnv.gain.linearRampToValueAtTime(vol * 0.52, now + 0.0015);
      sEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.022);
      snap.connect(bp);
      bp.connect(sEnv);
      this._connectSfx(sEnv, 0.12);
      snap.start(now, rand(0, 1.5), 0.03);
      return;
    }

    // kind === 'dice' — crisp dense bone-on-bone clack
    const base = rand(1850, 2450) + s * 420;
    const freqs = [base, base * rand(1.62, 1.78)];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now);
      osc.frequency.exponentialRampToValueAtTime(f * 0.92, now + 0.024);
      const env = ctx.createGain();
      const g = idx === 0 ? vol * 0.45 : vol * 0.28;
      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(g, now + 0.0012);
      env.gain.exponentialRampToValueAtTime(0.0001, now + (idx === 0 ? 0.026 : 0.018));
      osc.connect(env);
      this._connectSfx(env, 0.18);
      osc.start(now);
      osc.stop(now + 0.032);
    });

    const clack = ctx.createBufferSource();
    clack.buffer = this._whiteBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 2700 + s * 1700;
    bp.Q.value = 3.6;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(vol * 0.55, now + 0.001);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 0.015);
    clack.connect(bp);
    bp.connect(env);
    this._connectSfx(env, 0.14);
    clack.start(now, rand(0, 1.5), 0.022);
  }

  playDiceLock(locked = true) {
    const ctx = this._ready();
    if (!ctx) return;
    const now = ctx.currentTime;

    const notes = locked ? [587.33, 880.0] : [659.25, 493.88];
    const spacing = locked ? 0.038 : 0.032;

    notes.forEach((freq, i) => {
      const t = now + i * spacing;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);

      // Subtle antique bronze overtone
      const ov = ctx.createOscillator();
      ov.type = 'sine';
      ov.frequency.setValueAtTime(freq * 2.756, t);

      const env = ctx.createGain();
      const dur = locked ? 0.16 : 0.10;
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(i === 0 ? 0.11 : 0.14, t + 0.003);
      env.gain.exponentialRampToValueAtTime(0.0001, t + dur);

      const ovGain = ctx.createGain();
      ovGain.gain.value = 0.24;

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = locked ? 3400 : 2100;

      osc.connect(lp);
      ov.connect(ovGain);
      ovGain.connect(lp);
      lp.connect(env);
      this._connectSfx(env, 0.24);

      osc.start(t);
      ov.start(t);
      osc.stop(t + dur + 0.02);
      ov.stop(t + dur + 0.02);
    });
  }

  // =========================================================================
  // 4. 卡牌拟音 (Tarot Parchment on Felt)
  // =========================================================================

  playCardSlide() {
    const ctx = this._ready();
    if (!ctx) return;
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this._pinkBuf;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(680, now);
    bp.frequency.exponentialRampToValueAtTime(1750, now + 0.07);
    bp.frequency.exponentialRampToValueAtTime(860, now + 0.16);
    bp.Q.value = 1.8;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.19, now + 0.026);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 0.17);

    src.connect(bp);
    bp.connect(env);
    this._connectSfx(env, 0.1);
    src.start(now, rand(0, 1.2), 0.19);
  }

  playCardFlip() {
    const ctx = this._ready();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Crisp stiff card snap
    const snap = ctx.createBufferSource();
    snap.buffer = this._whiteBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(2900, now);
    bp.frequency.exponentialRampToValueAtTime(1500, now + 0.036);
    bp.Q.value = 2.0;

    const sEnv = ctx.createGain();
    sEnv.gain.setValueAtTime(0.0001, now);
    sEnv.gain.linearRampToValueAtTime(0.24, now + 0.0025);
    sEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.042);

    snap.connect(bp);
    bp.connect(sEnv);
    this._connectSfx(sEnv, 0.14);
    snap.start(now, rand(0, 1.4), 0.055);

    // Subtle paper-body whoosh
    const body = ctx.createBufferSource();
    body.buffer = this._pinkBuf;
    const bp2 = ctx.createBiquadFilter();
    bp2.type = 'bandpass';
    bp2.frequency.value = 620;
    bp2.Q.value = 1.4;
    const bEnv = ctx.createGain();
    bEnv.gain.setValueAtTime(0.0001, now);
    bEnv.gain.linearRampToValueAtTime(0.14, now + 0.012);
    bEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.068);
    body.connect(bp2);
    bp2.connect(bEnv);
    this._connectSfx(bEnv, 0.08);
    body.start(now, rand(0, 1.4), 0.08);
  }

  playCardShuffle() {
    const ctx = this._ready();
    if (!ctx) return;
    const now = ctx.currentTime;

    const flicks = 8;
    for (let i = 0; i < flicks; i++) {
      const t = now + i * 0.042 + rand(-0.006, 0.006);
      const src = ctx.createBufferSource();
      src.buffer = this._whiteBuf;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1650 + i * 115 + rand(-120, 120);
      bp.Q.value = 2.4;

      const env = ctx.createGain();
      const peak = 0.11 + (i / flicks) * 0.06;
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(peak, t + 0.003);
      env.gain.exponentialRampToValueAtTime(0.0001, t + 0.026);

      src.connect(bp);
      bp.connect(env);
      this._connectSfx(env, 0.1);
      src.start(t, rand(0, 1.4), 0.035);
    }
  }

  // =========================================================================
  // 5. Balatro 级爽感正反馈音效 (Pitch Escalation + Metallic Mult + Boom)
  // =========================================================================

  playScoreTick(stepIndex = 0, isMult = false) {
    const ctx = this._ready();
    if (!ctx) return;
    const now = ctx.currentTime;

    const step = clamp(Math.floor(stepIndex), 0, 24);
    // Semitone + slight tension climb (Balatro dopamine pitch escalation)
    const semiRatio = Math.pow(2, (step * (isMult ? 1.5 : 1.0)) / 12);
    const root = (isMult ? 392.0 : 293.66) * semiRatio;

    const osc = ctx.createOscillator();
    osc.type = isMult ? 'sawtooth' : 'triangle';
    osc.frequency.setValueAtTime(root * 0.98, now);
    osc.frequency.exponentialRampToValueAtTime(root, now + 0.015);

    const osc2 = ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(root * (isMult ? 2.008 : 1.5), now);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(isMult ? 4200 : 2400, now);
    filter.frequency.exponentialRampToValueAtTime(isMult ? 1500 : 900, now + 0.19);

    const env = ctx.createGain();
    const dur = isMult ? 0.24 : 0.15;
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(isMult ? 0.22 : 0.19, now + 0.006);
    env.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    // Metallic overtone shimmer/tremolo for Multiplier triggers
    if (isMult) {
      const bell = ctx.createOscillator();
      bell.type = 'sine';
      bell.frequency.setValueAtTime(root * 3.01, now);

      const trem = ctx.createOscillator();
      trem.type = 'sine';
      trem.frequency.value = 32;
      const tremDepth = ctx.createGain();
      tremDepth.gain.value = 0.09;

      const bellGain = ctx.createGain();
      bellGain.gain.setValueAtTime(0.12, now);
      bellGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);

      trem.connect(tremDepth);
      tremDepth.connect(bellGain.gain);
      bell.connect(bellGain);
      this._connectSfx(bellGain, 0.3);

      bell.start(now);
      trem.start(now);
      bell.stop(now + 0.28);
      trem.stop(now + 0.28);
    }

    // Crisp punchy click transient
    const tick = ctx.createOscillator();
    tick.type = 'sine';
    tick.frequency.setValueAtTime(root * 4, now);
    tick.frequency.exponentialRampToValueAtTime(root * 1.5, now + 0.012);
    const tEnv = ctx.createGain();
    tEnv.gain.setValueAtTime(0.11, now);
    tEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.016);
    tick.connect(tEnv);
    this._connectSfx(tEnv, 0.08);
    tick.start(now);
    tick.stop(now + 0.02);

    const g2 = ctx.createGain();
    g2.gain.value = isMult ? 0.42 : 0.26;
    osc.connect(filter);
    osc2.connect(g2);
    g2.connect(filter);
    filter.connect(env);
    this._connectSfx(env, isMult ? 0.28 : 0.18);

    osc.start(now);
    osc2.start(now);
    osc.stop(now + dur + 0.02);
    osc2.stop(now + dur + 0.02);
  }

  playBuffTrigger() {
    const ctx = this._ready();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Occult emerald ascending chord (D minor add9 shimmer -> bright lift)
    const freqs = [329.63, 440.0, 587.33, 739.99];
    freqs.forEach((f, idx) => {
      const t = now + idx * 0.042;
      const osc = ctx.createOscillator();
      osc.type = idx % 2 === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(f, t);

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(0.12, t + 0.012);
      env.gain.exponentialRampToValueAtTime(0.0001, t + 0.34);

      osc.connect(env);
      this._connectSfx(env, 0.36);
      osc.start(t);
      osc.stop(t + 0.38);
    });
  }

  playDebuffTrigger() {
    const ctx = this._ready();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Low dissonant tritone (A2 + Eb3)
    const notes = [110.0, 155.56];
    notes.forEach((f) => {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f * 1.03, now);
      osc.frequency.exponentialRampToValueAtTime(f * 0.9, now + 0.32);

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(640, now);
      bp.frequency.exponentialRampToValueAtTime(190, now + 0.3);
      bp.Q.value = 3.8;

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(0.15, now + 0.015);
      env.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);

      osc.connect(bp);
      bp.connect(env);
      this._connectSfx(env, 0.25);
      osc.start(now);
      osc.stop(now + 0.36);
    });

    // Thorn scrape noise
    const scrape = ctx.createBufferSource();
    scrape.buffer = this._whiteBuf;
    const sbp = ctx.createBiquadFilter();
    sbp.type = 'bandpass';
    sbp.frequency.setValueAtTime(1650, now);
    sbp.frequency.exponentialRampToValueAtTime(480, now + 0.24);
    sbp.Q.value = 5.5;
    const sEnv = ctx.createGain();
    sEnv.gain.setValueAtTime(0.0001, now);
    sEnv.gain.linearRampToValueAtTime(0.14, now + 0.012);
    sEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);
    scrape.connect(sbp);
    sbp.connect(sEnv);
    this._connectSfx(sEnv, 0.22);
    scrape.start(now, rand(0, 1.0), 0.28);
  }

  playScoreBoom(tier = 2) {
    const ctx = this._ready();
    if (!ctx) return;
    const now = ctx.currentTime;
    const t = clamp(Math.round(tier), 1, 5);

    // 1. Sub-bass seismic drop
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    const startHz = 92 + t * 8;
    const endHz = Math.max(26, 44 - t * 3.5);
    const subDur = 0.26 + t * 0.13;
    sub.frequency.setValueAtTime(startHz, now);
    sub.frequency.exponentialRampToValueAtTime(endHz, now + subDur);

    const subEnv = ctx.createGain();
    const subPeak = 0.22 + t * 0.075;
    subEnv.gain.setValueAtTime(0.0001, now);
    subEnv.gain.linearRampToValueAtTime(subPeak, now + 0.008);
    subEnv.gain.exponentialRampToValueAtTime(0.0001, now + subDur);

    sub.connect(subEnv);
    this._connectSfx(subEnv, 0.14);
    sub.start(now);
    sub.stop(now + subDur + 0.04);

    // 2. Impact chest punch noise
    const punch = ctx.createBufferSource();
    punch.buffer = this._pinkBuf;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(420 + t * 240, now);
    lp.frequency.exponentialRampToValueAtTime(120, now + 0.18);
    const pEnv = ctx.createGain();
    pEnv.gain.setValueAtTime(0.0001, now);
    pEnv.gain.linearRampToValueAtTime(0.14 + t * 0.04, now + 0.004);
    pEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);
    punch.connect(lp);
    lp.connect(pEnv);
    this._connectSfx(pEnv, 0.2);
    punch.start(now, rand(0, 1.0), 0.22);

    // 3. Ritual Bronze Bell resonance (richer & longer at higher tiers)
    const bellRoot = t >= 4 ? 146.83 : 164.81; // D3 for epic Zhuangyuan, E3 otherwise
    const partials =
      t >= 5
        ? [1, 1.5, 2.0, 2.756, 3.0, 4.01, 5.4]
        : t === 4
        ? [1, 1.5, 2.0, 2.756, 3.98]
        : t === 3
        ? [1, 2.0, 2.756, 3.5]
        : [1, 2.0, 2.756];

    const bellDur = 0.55 + t * 0.28;
    partials.forEach((ratio, idx) => {
      const osc = ctx.createOscillator();
      osc.type = idx < 2 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(bellRoot * ratio, now);

      const env = ctx.createGain();
      const amp = (0.11 + t * 0.022) / (1 + idx * 0.65);
      const pDur = bellDur / (1 + idx * 0.22);
      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(amp, now + 0.006);
      env.gain.exponentialRampToValueAtTime(0.0001, now + pDur);

      osc.connect(env);
      this._connectSfx(env, 0.34 + t * 0.05);
      osc.start(now);
      osc.stop(now + pDur + 0.05);
    });

    // 4. Grand Tier 4-5 golden chime flourish
    if (t >= 4) {
      const sparkle = t === 5 ? [587.33, 880.0, 1174.66, 1760.0] : [587.33, 880.0, 1174.66];
      sparkle.forEach((f, idx) => {
        const st = now + 0.045 + idx * 0.055;
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(f, st);
        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0001, st);
        env.gain.linearRampToValueAtTime(0.11, st + 0.006);
        env.gain.exponentialRampToValueAtTime(0.0001, st + 0.55);
        osc.connect(env);
        this._connectSfx(env, 0.42);
        osc.start(st);
        osc.stop(st + 0.6);
      });
    }
  }

  // =========================================================================
  // 6. 界面与商店拟音
  // =========================================================================

  playHover() {
    const ctx = this._ready();
    if (!ctx) return;
    const nowMs = performance.now();
    if (nowMs - this._lastHoverAt < 45) return;
    this._lastHoverAt = nowMs;

    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this._whiteBuf;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = rand(1450, 1850);
    bp.Q.value = 4.2;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.042, now + 0.002);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 0.016);

    src.connect(bp);
    bp.connect(env);
    this._connectSfx(env, 0.05);
    src.start(now, rand(0, 1.5), 0.024);
  }

  playClick() {
    const ctx = this._ready();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Mechanical antique brass detent
    const body = ctx.createOscillator();
    body.type = 'triangle';
    body.frequency.setValueAtTime(340, now);
    body.frequency.exponentialRampToValueAtTime(145, now + 0.024);
    const bEnv = ctx.createGain();
    bEnv.gain.setValueAtTime(0.0001, now);
    bEnv.gain.linearRampToValueAtTime(0.15, now + 0.002);
    bEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.028);
    body.connect(bEnv);
    this._connectSfx(bEnv, 0.1);
    body.start(now);
    body.stop(now + 0.035);

    const ping = ctx.createOscillator();
    ping.type = 'sine';
    ping.frequency.setValueAtTime(2150, now);
    const pEnv = ctx.createGain();
    pEnv.gain.setValueAtTime(0.0001, now);
    pEnv.gain.linearRampToValueAtTime(0.075, now + 0.001);
    pEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.018);
    ping.connect(pEnv);
    this._connectSfx(pEnv, 0.12);
    ping.start(now);
    ping.stop(now + 0.024);
  }

  playLampSwitch() {
    const ctx = this._ready();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Two-stage heavy brass pull-chain / toggle snap
    [0, 0.042].forEach((offset, idx) => {
      const t = now + offset;
      const src = ctx.createBufferSource();
      src.buffer = this._whiteBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = idx === 0 ? 1800 : 2750;
      bp.Q.value = 3.2;

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(idx === 0 ? 0.14 : 0.25, t + 0.0015);
      env.gain.exponentialRampToValueAtTime(0.0001, t + 0.024);

      src.connect(bp);
      bp.connect(env);
      this._connectSfx(env, 0.15);
      src.start(t, rand(0, 1.3), 0.03);
    });

    // Brief electrical tungsten filament buzz surge
    const buzz = ctx.createOscillator();
    buzz.type = 'sawtooth';
    buzz.frequency.value = 120;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 380;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now + 0.04);
    env.gain.linearRampToValueAtTime(0.07, now + 0.055);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
    buzz.connect(lp);
    lp.connect(env);
    this._connectSfx(env, 0.1);
    buzz.start(now + 0.04);
    buzz.stop(now + 0.24);
  }

  playCoin() {
    const ctx = this._ready();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Double bronze chip clink
    const clinks = [
      { offset: 0, freqs: [2420, 3690, 5120], gain: 0.11 },
      { offset: 0.055, freqs: [2680, 4050, 5580], gain: 0.13 },
    ];

    clinks.forEach(({ offset, freqs, gain }) => {
      const t = now + offset;
      freqs.forEach((f, idx) => {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(f + rand(-30, 30), t);
        const env = ctx.createGain();
        const dur = 0.26 - idx * 0.05;
        env.gain.setValueAtTime(0.0001, t);
        env.gain.linearRampToValueAtTime(gain / (1 + idx * 0.55), t + 0.002);
        env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        osc.connect(env);
        this._connectSfx(env, 0.24);
        osc.start(t);
        osc.stop(t + dur + 0.02);
      });
    });
  }

  playItemUse() {
    const ctx = this._ready();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Mystical reverse-like relic swell
    const air = ctx.createBufferSource();
    air.buffer = this._pinkBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(320, now);
    bp.frequency.exponentialRampToValueAtTime(2200, now + 0.17);
    bp.Q.value = 3.2;

    const aEnv = ctx.createGain();
    aEnv.gain.setValueAtTime(0.0001, now);
    aEnv.gain.linearRampToValueAtTime(0.16, now + 0.15);
    aEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
    air.connect(bp);
    bp.connect(aEnv);
    this._connectSfx(aEnv, 0.28);
    air.start(now, rand(0, 1.0), 0.26);

    // Brass ritual seal chord
    [440.0, 659.25, 880.0].forEach((f, idx) => {
      const t = now + 0.11 + idx * 0.025;
      const osc = ctx.createOscillator();
      osc.type = idx === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(f, t);
      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(0.13, t + 0.008);
      env.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);
      osc.connect(env);
      this._connectSfx(env, 0.34);
      osc.start(t);
      osc.stop(t + 0.46);
    });
  }

  playBurnCard() {
    const ctx = this._ready();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Flame ignition low whoosh
    const whoosh = ctx.createBufferSource();
    whoosh.buffer = this._pinkBuf;
    const wBp = ctx.createBiquadFilter();
    wBp.type = 'bandpass';
    wBp.frequency.setValueAtTime(240, now);
    wBp.frequency.exponentialRampToValueAtTime(880, now + 0.14);
    wBp.frequency.exponentialRampToValueAtTime(310, now + 0.56);
    wBp.Q.value = 1.4;

    const wEnv = ctx.createGain();
    wEnv.gain.setValueAtTime(0.0001, now);
    wEnv.gain.linearRampToValueAtTime(0.28, now + 0.07);
    wEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.62);
    whoosh.connect(wBp);
    wBp.connect(wEnv);
    this._connectSfx(wEnv, 0.22);
    whoosh.start(now, rand(0, 0.8), 0.66);

    // Sizzling parchment flame hiss
    const hiss = ctx.createBufferSource();
    hiss.buffer = this._whiteBuf;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 2400;
    const hEnv = ctx.createGain();
    hEnv.gain.setValueAtTime(0.0001, now + 0.04);
    hEnv.gain.linearRampToValueAtTime(0.11, now + 0.14);
    hEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.65);
    hiss.connect(hp);
    hp.connect(hEnv);
    this._connectSfx(hEnv, 0.16);
    hiss.start(now + 0.04, rand(0, 0.8), 0.66);

    // Random ember crackles
    const pops = 7;
    for (let i = 0; i < pops; i++) {
      const t = now + 0.08 + rand(0, 0.46);
      const pop = ctx.createBufferSource();
      pop.buffer = this._whiteBuf;
      const pBp = ctx.createBiquadFilter();
      pBp.type = 'bandpass';
      pBp.frequency.value = rand(3200, 6200);
      pBp.Q.value = 4.5;
      const pEnv = ctx.createGain();
      pEnv.gain.setValueAtTime(0.0001, t);
      pEnv.gain.linearRampToValueAtTime(rand(0.07, 0.16), t + 0.0015);
      pEnv.gain.exponentialRampToValueAtTime(0.0001, t + rand(0.009, 0.02));
      pop.connect(pBp);
      pBp.connect(pEnv);
      this._connectSfx(pEnv, 0.1);
      pop.start(t, rand(0, 1.5), 0.025);
    }
  }
}

export const audio = new AudioEngine();
export default audio;
