const LEGACY_MUTE_KEY = 'auction_floor_muted';
const SETTINGS_KEY = 'auction_floor_audio_v1';

const DEFAULT_SETTINGS = {
  muted: false,
  sfx: 0.85,
  ambience: 0.3,
  voice: 0.8
};

const clamp01 = (v) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));

function readSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        muted: Boolean(parsed.muted),
        sfx: clamp01(parsed.sfx ?? DEFAULT_SETTINGS.sfx),
        ambience: clamp01(parsed.ambience ?? DEFAULT_SETTINGS.ambience),
        voice: clamp01(parsed.voice ?? DEFAULT_SETTINGS.voice)
      };
    }
    return {
      ...DEFAULT_SETTINGS,
      muted: localStorage.getItem(LEGACY_MUTE_KEY) === '1'
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function writeSettings(settings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    localStorage.setItem(LEGACY_MUTE_KEY, settings.muted ? '1' : '0');
  } catch {}
}

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.settings = readSettings();
    this.muted = this.settings.muted;
    this._master = null;
    this._compressor = null;
    this._channels = {};
    this._buffers = {};
    this._ambienceSource = null;
    this._hallActive = false;
    this._lastPlayed = new Map();
    this._bindUnlock();
  }

  _ensureContext() {
    if (!this.ctx) {
      const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      this._setupGraph();
      this._prebuildBuffers();
    }
    return this.ctx;
  }

  _setupGraph() {
    const ctx = this.ctx;
    if (!ctx || this._master) return;
    if (typeof ctx.createDynamicsCompressor === 'function') {
      this._compressor = ctx.createDynamicsCompressor();
      this._compressor.threshold.setValueAtTime(-16, ctx.currentTime);
      this._compressor.knee.setValueAtTime(18, ctx.currentTime);
      this._compressor.ratio.setValueAtTime(4, ctx.currentTime);
      this._compressor.attack.setValueAtTime(0.003, ctx.currentTime);
      this._compressor.release.setValueAtTime(0.18, ctx.currentTime);
      this._compressor.connect(ctx.destination);
    }
    const output = this._compressor || ctx.destination;
    this._master = ctx.createGain();
    this._master.connect(output);

    for (const ch of ['sfx', 'ambience', 'voice']) {
      const g = ctx.createGain();
      g.connect(this._master);
      this._channels[ch] = g;
    }
    this._applyVolumes();
  }

  _applyVolumes() {
    if (!this.ctx || !this._master) return;
    const now = this.ctx.currentTime;
    const setGain = (node, val) => {
      if (!node?.gain) return;
      if (typeof node.gain.setTargetAtTime === 'function') {
        node.gain.setTargetAtTime(val, now, 0.02);
      } else {
        node.gain.setValueAtTime(val, now);
      }
    };
    setGain(this._master, this.muted ? 0.0001 : 1);
    setGain(this._channels.sfx, this.settings.sfx);
    setGain(this._channels.ambience, this.settings.ambience);
    setGain(this._channels.voice, this.settings.voice);
  }

  _prebuildBuffers() {
    const ctx = this.ctx;
    if (!ctx || typeof ctx.createBuffer !== 'function') return;
    const sr = ctx.sampleRate || 44100;

    // 1. Crisp wooden paddle click transient (~45ms)
    const clickLen = Math.floor(sr * 0.045);
    const clickBuf = ctx.createBuffer(1, clickLen, sr);
    const clickData = clickBuf.getChannelData(0);
    for (let i = 0; i < clickLen; i++) {
      const t = i / sr;
      const env = Math.exp(-t * 95);
      const snap = Math.sin(2 * Math.PI * 1450 * t) * 0.5 + Math.sin(2 * Math.PI * 620 * t) * 0.5;
      const noise = (Math.random() * 2 - 1) * 0.45;
      clickData[i] = (snap + noise) * env * 0.8;
    }
    this._buffers.paddleClick = clickBuf;

    // 2. Heavy mahogany gavel slam (~240ms)
    const gavelLen = Math.floor(sr * 0.24);
    const gavelBuf = ctx.createBuffer(1, gavelLen, sr);
    const gavelData = gavelBuf.getChannelData(0);
    for (let i = 0; i < gavelLen; i++) {
      const t = i / sr;
      const thudEnv = Math.exp(-t * 16);
      const crackEnv = Math.exp(-t * 68);
      const body = Math.sin(2 * Math.PI * (120 * Math.exp(-t * 8) + 48) * t) * thudEnv * 0.85;
      const wood = (Math.sin(2 * Math.PI * 480 * t) + (Math.random() * 2 - 1) * 0.6) * crackEnv * 0.45;
      gavelData[i] = Math.tanh(body + wood);
    }
    this._buffers.gavelWood = gavelBuf;

    // 3. PA microphone gate pop (~35ms)
    const micLen = Math.floor(sr * 0.035);
    const micBuf = ctx.createBuffer(1, micLen, sr);
    const micData = micBuf.getChannelData(0);
    for (let i = 0; i < micLen; i++) {
      const t = i / sr;
      micData[i] = Math.sin(2 * Math.PI * 240 * t) * Math.exp(-t * 110) * 0.5 + (Math.random() * 2 - 1) * Math.exp(-t * 140) * 0.25;
    }
    this._buffers.micPop = micBuf;

    // 4. Seamless 4-second warm auction hall crowd/room murmur loop
    const ambLen = sr * 4;
    const ambBuf = ctx.createBuffer(1, ambLen, sr);
    const ambData = ambBuf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < ambLen; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.992 * b0 + white * 0.025;
      b1 = 0.96 * b1 + (white - b0) * 0.04;
      b2 = 0.85 * b2 + b1 * 0.15;
      const swell = 0.72 + 0.28 * Math.sin((2 * Math.PI * i) / ambLen);
      ambData[i] = b2 * swell * 0.35;
    }
    // Crossfade edges for click-free looping
    const fade = Math.floor(sr * 0.15);
    for (let i = 0; i < fade; i++) {
      const w = i / fade;
      const tailIdx = ambLen - fade + i;
      ambData[i] = ambData[i] * w + ambData[tailIdx] * (1 - w);
      ambData[tailIdx] = ambData[tailIdx] * w;
    }
    this._buffers.ambienceLoop = ambBuf;
  }

  _bindUnlock() {
    if (typeof window === 'undefined') return;
    const unlock = () => {
      const ctx = this._ensureContext();
      if (ctx && ctx.state === 'suspended') {
        ctx.resume().then(() => {
          this._syncAmbience();
        }).catch(() => {});
      } else {
        this._syncAmbience();
      }
    };
    for (const evt of ['pointerdown', 'keydown', 'touchstart']) {
      window.addEventListener(evt, unlock, { passive: true });
    }
  }

  _ready(channel = 'sfx') {
    if (this.muted || this.settings[channel] <= 0.001) return false;
    const ctx = this._ensureContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx.state === 'running';
  }

  _allow(cue, cooldownMs = 50) {
    const now = performance.now ? performance.now() : Date.now();
    const prev = this._lastPlayed.get(cue) ?? -Infinity;
    if (now - prev < cooldownMs) return false;
    this._lastPlayed.set(cue, now);
    return true;
  }

  _target(channel) {
    return this._channels[channel] || this.ctx?.destination;
  }

  _playBuffer(name, { channel = 'sfx', gain = 0.5, rate = 1, delay = 0 } = {}) {
    if (!this._ready(channel)) return;
    const buffer = this._buffers[name];
    if (!buffer || typeof this.ctx.createBufferSource !== 'function') return;
    const t0 = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    if (src.playbackRate) src.playbackRate.setValueAtTime(rate, t0);
    const amp = this.ctx.createGain();
    amp.gain.setValueAtTime(gain, t0);
    src.connect(amp);
    amp.connect(this._target(channel));
    src.start(t0);
  }

  _tone({ freq = 440, endFreq = null, type = 'sine', duration = 0.12, gain = 0.18, delay = 0, channel = 'sfx' }) {
    if (!this._ready(channel)) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const amp = this.ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (endFreq !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t0 + duration);
    }

    amp.gain.setValueAtTime(0.0001, t0);
    amp.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t0 + 0.01);
    amp.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

    osc.connect(amp);
    amp.connect(this._target(channel));
    osc.start(t0);
    osc.stop(t0 + duration + 0.02);
  }

  _syncAmbience() {
    const shouldPlay = this._hallActive && !this.muted && this.settings.ambience > 0.01;
    if (!shouldPlay) {
      if (this._ambienceSource) {
        try { this._ambienceSource.stop(); } catch {}
        this._ambienceSource = null;
      }
      return;
    }
    if (this._ambienceSource || !this.ctx || this.ctx.state !== 'running') return;
    const buf = this._buffers.ambienceLoop;
    if (!buf || typeof this.ctx.createBufferSource !== 'function') return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.connect(this._target('ambience'));
    src.start(this.ctx.currentTime);
    this._ambienceSource = src;
  }

  setHallActive(active) {
    this._hallActive = Boolean(active);
    if (active) this._ensureContext();
    this._syncAmbience();
  }

  getSettings() {
    return { ...this.settings };
  }

  setChannelVolume(channel, value) {
    if (!['sfx', 'ambience', 'voice'].includes(channel)) return this.getSettings();
    this.settings[channel] = clamp01(value);
    writeSettings(this.settings);
    this._applyVolumes();
    this._syncAmbience();
    return this.getSettings();
  }

  async setMuted(nextMuted) {
    this.muted = Boolean(nextMuted);
    this.settings.muted = this.muted;
    writeSettings(this.settings);
    if (!this.muted) {
      await this.unlock();
    }
    this._applyVolumes();
    this._syncAmbience();
    return this.muted;
  }

  async unlock() {
    const ctx = this._ensureContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    this._applyVolumes();
    this._syncAmbience();
    return ctx.state === 'running';
  }

  async toggleMute() {
    const next = !this.muted;
    try {
      await this.setMuted(next);
      if (!next) this.bidConfirm(200, 2500);
    } catch {
      this.muted = true;
      this.settings.muted = true;
      writeSettings(this.settings);
      this._applyVolumes();
      throw new Error('Audio is unavailable on this device.');
    }
    return this.muted;
  }

  // 1. Your own crisp immediate bid confirmation
  bidConfirm(priceLakh = 200, capLakh = 2500) {
    if (!this._allow('bidConfirm', 40)) return;
    const ratio = Math.min(1, Math.max(0, priceLakh / capLakh));
    const base = 420 + ratio * 320;
    this._playBuffer('paddleClick', { channel: 'sfx', gain: 0.45, rate: 1 + ratio * 0.18 });
    this._tone({ freq: base, endFreq: base * 1.25, type: 'triangle', duration: 0.085, gain: 0.22 });
    this._tone({ freq: base * 1.5, type: 'sine', duration: 0.12, gain: 0.12, delay: 0.025 });
  }

  // Backward-compatible alias
  bid(priceLakh = 200, capLakh = 2500) {
    this.bidConfirm(priceLakh, capLakh);
  }

  // 2. Distinct rival / competing bid sound
  rivalBid(priceLakh = 200, capLakh = 2500) {
    if (!this._allow('rivalBid', 45)) return;
    const ratio = Math.min(1, Math.max(0, priceLakh / capLakh));
    const base = 310 + ratio * 240;
    this._playBuffer('paddleClick', { channel: 'sfx', gain: 0.3, rate: 0.84 });
    this._tone({ freq: base, endFreq: base * 0.92, type: 'sawtooth', duration: 0.075, gain: 0.08 });
    this._tone({ freq: base * 1.33, type: 'triangle', duration: 0.11, gain: 0.14, delay: 0.02 });
  }

  // 3. Auctioneer microphone announcement cue
  micCue() {
    if (!this._allow('micCue', 220)) return;
    this._playBuffer('micPop', { channel: 'voice', gain: 0.42 });
    this._tone({ freq: 523.25, type: 'sine', duration: 0.12, gain: 0.14, channel: 'voice', delay: 0.02 });
    this._tone({ freq: 659.25, type: 'sine', duration: 0.18, gain: 0.15, channel: 'voice', delay: 0.09 });
  }

  // 4. New player introduction sting
  playerIntro(marquee = false) {
    if (!this._allow('intro', 250)) return;
    this._playBuffer('micPop', { channel: 'voice', gain: 0.32 });
    const notes = marquee ? [392, 493.88, 587.33, 783.99] : [392, 523.25, 659.25];
    notes.forEach((freq, i) => {
      this._tone({
        freq,
        type: marquee ? 'triangle' : 'sine',
        duration: i === notes.length - 1 ? 0.28 : 0.12,
        gain: marquee ? 0.16 : 0.12,
        delay: i * 0.06,
        channel: 'voice'
      });
    });
  }

  // 5. Countdown tick (seconds 5..3)
  tick(secondsLeft = 3) {
    if (!this._allow('tick', 200)) return;
    const freq = secondsLeft <= 3 ? 760 : 620;
    this._playBuffer('paddleClick', { channel: 'sfx', gain: 0.2, rate: 1.25 });
    this._tone({ freq, endFreq: freq * 0.72, type: 'sine', duration: 0.055, gain: 0.14 });
  }

  // 6. Final countdown warning (seconds 2..1)
  finalWarning(secondsLeft = 2) {
    if (!this._allow('finalWarning', 250)) return;
    const urgent = secondsLeft <= 1;
    const f1 = urgent ? 980 : 840;
    this._tone({ freq: f1, endFreq: f1 * 0.82, type: 'triangle', duration: 0.07, gain: urgent ? 0.22 : 0.17 });
    this._tone({ freq: f1 * 1.18, endFreq: f1 * 0.9, type: 'sine', duration: 0.08, gain: urgent ? 0.2 : 0.14, delay: 0.085 });
  }

  // 7. Player SOLD gavel slam + announcement chime
  sold() {
    if (!this._allow('sold', 350)) return;
    this._playBuffer('gavelWood', { channel: 'sfx', gain: 0.78 });
    this._playBuffer('gavelWood', { channel: 'sfx', gain: 0.42, rate: 1.08, delay: 0.11 });
    this._tone({ freq: 587.33, type: 'triangle', duration: 0.22, gain: 0.16, delay: 0.14, channel: 'voice' });
    this._tone({ freq: 880, type: 'triangle', duration: 0.34, gain: 0.18, delay: 0.22, channel: 'voice' });
  }

  // Backward-compatible alias
  gavel() {
    this.sold();
  }

  // 8. Your franchise winning bid celebration
  teamWin() {
    if (!this._allow('teamWin', 400)) return;
    this.sold();
    const chord = [523.25, 659.25, 783.99, 1046.5];
    chord.forEach((freq, i) => {
      this._tone({
        freq,
        type: 'triangle',
        duration: 0.42,
        gain: 0.14,
        delay: 0.28 + i * 0.07,
        channel: 'sfx'
      });
    });
  }

  // 9. Player UNSOLD cue
  unsold() {
    if (!this._allow('unsold', 350)) return;
    this._playBuffer('paddleClick', { channel: 'sfx', gain: 0.22, rate: 0.7 });
    this._tone({ freq: 330, endFreq: 277, type: 'sine', duration: 0.18, gain: 0.15 });
    this._tone({ freq: 261.6, endFreq: 215, type: 'sine', duration: 0.26, gain: 0.14, delay: 0.14 });
  }

  // 10. Purse exhaustion / low-budget warning
  purseWarning() {
    if (!this._allow('purseWarning', 900)) return;
    this._tone({ freq: 311.13, endFreq: 277.18, type: 'triangle', duration: 0.11, gain: 0.14 });
    this._tone({ freq: 277.18, endFreq: 233.08, type: 'triangle', duration: 0.15, gain: 0.14, delay: 0.12 });
  }

  trade() {
    if (!this._allow('trade', 250)) return;
    this._tone({ freq: 523.25, type: 'sine', duration: 0.12, gain: 0.16 });
    this._tone({ freq: 659.25, type: 'sine', duration: 0.18, gain: 0.18, delay: 0.1 });
  }

  chat() {
    if (!this._allow('chat', 220)) return;
    this._tone({ freq: 600, endFreq: 860, type: 'sine', duration: 0.055, gain: 0.08 });
  }

  // 11. Auction completion / podium celebration fanfare
  fanfare() {
    if (!this._allow('fanfare', 450)) return;
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    notes.forEach((freq, i) => {
      this._tone({
        freq,
        type: 'triangle',
        duration: i === notes.length - 1 ? 0.65 : 0.2,
        gain: 0.17,
        delay: i * 0.1,
        channel: 'sfx'
      });
    });
    this._tone({ freq: 261.63, type: 'sine', duration: 0.85, gain: 0.16, delay: 0.35, channel: 'ambience' });
  }
}

export const sfx = new SoundEngine();
