/**
 * 怒下头骨 — 近场桌面拟音、远场对手、暗室底声与分场景配乐。
 * foley.wav 的索引以毫秒表示 [起点, 长度]，相邻片段留有 35ms 保护间隔。
 */
export const CLIPS = {
  shake: [[0, 515], [550, 655]],
  clack: [[1240, 92], [1367, 77], [1479, 96], [1610, 117]],
  wood: [[1762, 203], [2000, 186], [2221, 186]],
  felt: [[2442, 170], [2647, 189]],
  snap: [[2871, 90], [2996, 112], [3143, 130], [3308, 114]],
  coin: [[3457, 235]],
  purse: [[3727, 870]],
  riffle: [[4632, 316], [4983, 289], [5307, 297]],
  slide: [[5639, 273], [5947, 277]],
  flip: [[6259, 194], [6488, 292]],
  rustle: [[6815, 433]],
  grit: [[7283, 240], [7558, 260], [7853, 249], [8137, 227]],
  breath: [[8399, 3300]],
  boon: [[11734, 2250]],
  curse: [[14019, 1380]],
  fire: [[15434, 1590]],
  slam: [[17059, 1700]],
  bell: [[18794, 3350]],
  scatter: [[22179, 569], [22783, 614]],
};

// 音量、低通截止频率。桌边的音乐连续播放，镜头移动只改变听感。
const MIX = {
  intro:    [0.34, 1450],
  draft:    [0.42, 5800],
  blind:    [0.28, 1100],
  opponent: [0.38, 3300],
  player:   [0.46, 11000],
  last:     [0.32, 2400],
  won:      [0.37, 8500],
  lost:     [0.09, 480],
  shop:     [0.43, 11500],
};

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const MIX_KEY = 'skull-dice.mix.v1';
const DEFAULT_LEVEL = 80;

function approach(param, value, now, time) {
  param.cancelScheduledValues(now);
  param.setTargetAtTime(value, now, time);
}

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this._muted = false;
    this.scene = null;
    this.buffers = new Map();
    this.loading = new Map();
    this.loops = new Map();
    this.last = new Map();
    this.variants = new Map();
    this.voices = new Set();
    this.levels = { music: DEFAULT_LEVEL, room: DEFAULT_LEVEL, effects: DEFAULT_LEVEL };
    if (typeof window === 'undefined') return;
    try {
      const saved = JSON.parse(localStorage.getItem(MIX_KEY));
      for (const key of Object.keys(this.levels)) {
        if (Number.isFinite(saved?.[key])) this.levels[key] = clamp(saved[key], 0, 100);
      }
    } catch { /* 隐私模式下使用默认混音 */ }

    // template 内的音频路径也会被离线打包器内联，浏览器不会再单独加载媒体标签。
    this.assets = document.getElementById('sound-bank')?.content;
    this.foleyRequest = this._fetch('foley');
    const unlock = () => {
      this.unlock();
      if (this.ctx?.state === 'running') {
        window.removeEventListener('pointerdown', unlock, true);
        window.removeEventListener('keydown', unlock, true);
        window.removeEventListener('touchend', unlock, true);
      }
    };
    window.addEventListener('pointerdown', unlock, true);
    window.addEventListener('keydown', unlock, true);
    window.addEventListener('touchend', unlock, true);
    document.addEventListener('visibilitychange', () => {
      if (!this.ctx) return;
      if (document.hidden) {
        this._silenceShots(0);
        this.ctx.suspend().catch(() => {});
      } else {
        this.unlock();
      }
    });
  }

  async _fetch(name) {
    const src = this.assets?.querySelector('[data-sound="' + name + '"]')?.getAttribute('src');
    if (!src) return null;
    try {
      const response = await fetch(src);
      if (response.ok) return await response.arrayBuffer();
    } catch { /* 资源不可用时其他声部与游戏继续运行 */ }
    return null;
  }

  _load(name) {
    if (this.loading.has(name)) return this.loading.get(name);
    const data = name === 'foley' ? this.foleyRequest : this._fetch(name);
    const ready = data.then(bytes => bytes && this.ctx.decodeAudioData(bytes))
      .then(buffer => {
        if (buffer) this.buffers.set(name, buffer);
        return buffer;
      }).catch(() => null);
    this.loading.set(name, ready);
    return ready;
  }

  unlock() {
    if (typeof window === 'undefined' || document.hidden) return;
    if (!this.ctx) {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) return;
      try {
        this.ctx = new Context({ latencyHint: 'interactive' });
      } catch { return; }
      this._buildMix();
      this._load('foley');
      if (this.scene) this._mixScene();
    }
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
  }

  _buildMix() {
    const ctx = this.ctx;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -8;
    limiter.knee.value = 8;
    limiter.ratio.value = 10;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.16;
    this.master = ctx.createGain();
    this.master.gain.value = this._muted ? 0 : 0.84;
    limiter.connect(this.master).connect(ctx.destination);

    this.near = ctx.createGain();
    this.channels = { music: ctx.createGain(), effects: ctx.createGain(), room: ctx.createGain() };
    for (const [key, node] of Object.entries(this.channels)) {
      node.gain.value = this.levels[key] / DEFAULT_LEVEL;
      node.connect(limiter);
    }
    this.near.connect(this.channels.effects);
    this.far = ctx.createBiquadFilter();
    this.far.type = 'lowpass';
    this.far.frequency.value = 3900;
    this.far.Q.value = -3;
    const distance = ctx.createGain();
    distance.gain.value = 0.71;
    this.far.connect(distance).connect(this.near);

    // 暗室的两次短反射。共用发送通道，保留骰子原本的瞬态和声像。
    const wall = ctx.createBiquadFilter();
    wall.type = 'lowpass';
    wall.frequency.value = 2100;
    this.near.connect(wall);
    for (const [seconds, volume] of [[0.031, 0.13], [0.069, 0.07]]) {
      const delay = ctx.createDelay(0.1);
      const gain = ctx.createGain();
      delay.delayTime.value = seconds;
      gain.gain.value = volume;
      wall.connect(delay).connect(gain).connect(this.channels.effects);
    }
    this.music = ctx.createBiquadFilter();
    this.music.type = 'lowpass';
    this.music.Q.value = -4;
    this.duck = ctx.createGain();
    this.music.connect(this.duck).connect(this.channels.music);
  }

  setLevel(key, value) {
    if (!Object.hasOwn(this.levels, key) || !Number.isFinite(value)) return;
    const level = clamp(value, 0, 100);
    this.levels[key] = level;
    if (this.ctx) approach(this.channels[key].gain, level / DEFAULT_LEVEL, this.ctx.currentTime, 0.016);
    try { localStorage.setItem(MIX_KEY, JSON.stringify(this.levels)); } catch { /* 本局仍生效 */ }
  }

  get muted() { return this._muted; }
  isMuted() { return this._muted; }
  toggleMute() { return this.setMuted(!this._muted); }

  setMuted(muted) {
    this._muted = Boolean(muted);
    if (this.ctx) {
      approach(this.master.gain, this._muted ? 0 : 0.84, this.ctx.currentTime, 0.009);
      if (this._muted) this._silenceShots();
      else this.unlock();
    }
    return this._muted;
  }

  _silenceShots(delay = 0.04) {
    this.scatterPending = false;
    for (const source of this.voices) source.stop(this.ctx.currentTime + delay);
    this.voices.clear();
  }

  setScene(scene) {
    if (this.scene === scene) return;
    this.scene = scene;
    if (this.ctx) this._mixScene();
  }

  _mixScene() {
    const ctx = this.ctx;
    const [, cutoff] = MIX[this.scene];
    const track = this.scene === 'shop' ? 'market' : 'wager';
    approach(this.music.frequency, cutoff, ctx.currentTime, 0.26);
    for (const name of ['cellar', track]) {
      this._load(name).then(buffer => {
        if (!buffer || this.loops.has(name)) return;
        const source = ctx.createBufferSource();
        const gain = ctx.createGain();
        source.buffer = buffer;
        source.loop = true;
        gain.gain.value = 0;
        source.connect(gain).connect(name === 'cellar' ? this.channels.room : this.music);
        source.start();
        this.loops.set(name, gain);
        this._balance();
      });
    }
    this._balance();
  }

  _balance() {
    // 加载完成时读取当前场景，避免慢请求将音乐切回过期场景。
    const shop = this.scene === 'shop';
    const level = MIX[this.scene][0];
    for (const [name, node] of this.loops) {
      const room = name === 'cellar';
      const target = room ? (this.scene === 'lost' ? 0.23 : 0.13)
        : (name === 'market') === shop ? level : 0;
      approach(node.gain, target, this.ctx.currentTime, room ? 0.39 : 0.29);
    }
  }

  _duck(level, hold) {
    if (!this.ctx || this._muted) return;
    const now = this.ctx.currentTime;
    approach(this.duck.gain, level, now, 0.022);
    this.duck.gain.setTargetAtTime(1, now + hold, 0.25);
  }

  _allow(key, gap) {
    if (!this.ctx || this._muted || document.hidden) return false;
    const now = this.ctx.currentTime;
    if (now - (this.last.get(key) ?? -Infinity) < gap) return false;
    this.last.set(key, now);
    return true;
  }

  _play(name, volume, { rate = 1, pan = 0, far = false, delay = 0, limit = Infinity, offset = 0 } = {}) {
    const ctx = this.ctx;
    const buffer = this.buffers.get('foley');
    if (!ctx || !buffer || this._muted || document.hidden || this.voices.size >= 28) return;
    const takes = CLIPS[name];
    // 同类采样不连续重复。避免音效消耗掷骰、洗牌使用的随机数序列。
    const index = ((this.variants.get(name) ?? -1) + 1) % takes.length;
    this.variants.set(name, index);
    const [start, ms] = takes[index];
    const duration = Math.min(limit, (ms / 1000 - offset) / rate);
    const at = ctx.currentTime + delay;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = rate;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(volume, at + 0.002);
    env.gain.setValueAtTime(volume, at + duration - Math.min(duration * 0.34, 0.12));
    env.gain.linearRampToValueAtTime(0, at + duration);
    source.connect(env);
    const bus = far ? this.far : this.near;
    if (pan && ctx.createStereoPanner) {
      const panner = ctx.createStereoPanner();
      panner.pan.value = clamp(pan, -0.78, 0.78);
      env.connect(panner).connect(bus);
    } else env.connect(bus);
    this.voices.add(source);
    source.onended = () => this.voices.delete(source);
    source.start(at, start / 1000 + offset);
    source.stop(at + duration);
  }

  playLampSwitch() {
    if (!this.ctx || this._muted) return;
    // 开场第一下可能早于解码完成，过时的提示不追播。
    const at = this.ctx.currentTime;
    this._load('foley').then(() => {
      if (this.ctx.currentTime - at > 0.45) return;
      this._play('snap', 0.46, { rate: 0.74 });
      this._play('wood', 0.31, { rate: 0.79, delay: 0.045 });
    });
  }

  playEyes() {
    this._play('breath', 0.195, { rate: 1.27, far: true });
  }

  playVoiceMumble(mood) {
    if (!this._allow('eyes', mood === 'angry' ? 0.24 : 0.38)) return;
    const rate = mood === 'shocked' ? 1.22 : mood === 'smug' ? 0.78 : 0.94;
    this._play('grit', 0.105, { rate, limit: 0.16, far: true });
    this._play('breath', 0.044, { offset: 1.37, limit: 0.19, rate, far: true });
  }

  playSkullShake(count = 6, far = false, speed = 1) {
    this._duck(0.59, 0.67 / speed);
    const pan = far ? 0 : 0.39;
    this._play('wood', 0.31, { pan, far, rate: 0.74 });
    this._play(count === 1 ? 'clack' : 'shake', 0.31 + 0.038 * Math.min(count, 6),
      { far, pan, rate: speed > 1 ? 1.22 : 0.95, limit: 0.58 / speed });
    if (count === 1) this._play('clack', 0.29, { pan, far, delay: 0.29 / speed });
  }

  playPour(pan, far, count) {
    this.scatterPending = count >= 3;
    this._play('clack', 0.4, { rate: 0.82, pan, far });
  }

  playDiceImpact(speed, surface, pan = 0, far = false) {
    if (!this._allow(surface, surface === 'dice' ? 0.026 : 0.036)) return;
    const strength = clamp(speed, 0, 1);
    const volume = 0.035 + 0.54 * strength ** 1.25;
    const rate = 0.85 + 0.26 * strength;
    const kind = surface === 'dice' ? 'clack' : surface === 'wood' ? 'wood' : 'felt';
    this._play(kind, volume, { rate, pan, far });
    if (kind === 'felt' && this.scatterPending && strength > 0.36) {
      this.scatterPending = false;
      this._play('scatter', 0.34, { rate: 0.89, pan, far });
    } else if (kind === 'felt' && strength > 0.33) {
      this._play('clack', volume * 0.42, { rate: 0.83, pan, far, limit: 0.057 });
    }
  }

  playDiceLock(locked, pan = 0) {
    this._play(locked ? 'clack' : 'wood', 0.39, { rate: locked ? 1.14 : 1.28, pan });
  }

  playCardSlide(pan = 0, speed = 1) {
    if (this._allow('deal', 0.026)) this._play('slide', 0.31, { pan, rate: speed > 1 ? 1.48 : 1.1 });
  }
  playCardFlip() { this._play('flip', 0.46); }
  playCardShuffle() {
    if (!this._allow('shuffle', 0.095)) return;
    this._play('riffle', 0.24, { rate: 1.15, limit: 0.21 });
    this._play('rustle', 0.14, { rate: 1.56 });
  }

  playScoreTick(step, mult, pan = 0) {
    const far = this.scene === 'opponent';
    const energy = clamp(step / 10, 0, 1);
    this._play('clack', 0.29 + energy * 0.12, { pan, far, rate: 0.78 + energy * 0.55, limit: 0.08 });
    this._play('coin', mult ? 0.29 : 0.10 + energy * 0.06,
      { pan, far, rate: 0.66 + energy * 0.37, limit: mult ? 0.23 : 0.076 });
    if (mult) this._play('boon', 0.19, { far, limit: 0.48 });
  }

  playScoreBoom(tier) {
    const far = this.scene === 'opponent';
    this._duck(tier >= 4 ? 0.32 : 0.61, 0.2 + tier * 0.07);
    this._play('slam', 0.32 + tier * 0.095, { far, limit: 0.26 + tier * 0.22 });
    this._play('wood', 0.34, { far, rate: 0.85 });
    if (tier >= 3) this._play('bell', 0.12 + (tier - 3) * 0.075, { far, rate: 0.75, limit: tier * 0.46 });
    if (tier >= 4) this._play('purse', 0.36, { delay: 0.095 });
  }

  playOutcome(won) {
    this.setScene(won ? 'won' : 'lost');
    this._duck(0.26, 0.8);
    if (won) {
      this._play('bell', 0.36);
      this._play('boon', 0.24, { delay: 0.14 });
    } else {
      this._play('snap', 0.44, { rate: 0.69 });
      this._play('curse', 0.41, { rate: 0.72, delay: 0.06 });
    }
  }

  playBuffTrigger() { this._play('boon', 0.31, { limit: 1.42 }); }
  playDebuffTrigger() {
    if (this._allow('curse', 0.2)) this._play('curse', 0.36, { limit: 0.87 });
  }
  playItemUse() {
    this._play('rustle', 0.24, { rate: 0.79 });
    this._play('coin', 0.28, { rate: 0.57, delay: 0.075 });
  }
  playBurnCard() { this._play('fire', 0.42); }
  playCoin() { this._play('purse', 0.4); }
  playHover() {
    if (this._allow('hover', 0.095)) this._play('clack', 0.085, { limit: 0.048, rate: 1.26 });
  }
  playClick() {
    if (this._allow('click', 0.045)) this._play('snap', 0.34, { rate: 0.92 });
  }
}

export const audio = new AudioEngine();
export default audio;
