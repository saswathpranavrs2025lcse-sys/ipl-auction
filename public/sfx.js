const LEGACY_MUTE_KEY = 'auction_floor_muted';
const SETTINGS_KEY = 'auction_floor_audio_v2';

const DEFAULT_SETTINGS = {
  muted: false,
  bids: 0.85,
  countdown: 0.8,
  announcements: 0.8
};

const clamp01 = (v) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));

function readSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        muted: Boolean(parsed.muted),
        bids: clamp01(parsed.bids ?? DEFAULT_SETTINGS.bids),
        countdown: clamp01(parsed.countdown ?? DEFAULT_SETTINGS.countdown),
        announcements: clamp01(parsed.announcements ?? DEFAULT_SETTINGS.announcements)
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

    for (const ch of ['bids', 'countdown', 'announcements']) {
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
    setGain(this._channels.bids, this.settings.bids);
    setGain(this._channels.countdown, this.settings.countdown);
    setGain(this._channels.announcements, this.settings.announcements);
  }

  // Pre-render transient AudioBuffers into memory (zero continuous loops or network loads).
  _prebuildBuffers() {
    const ctx = this.ctx;
    if (!ctx || typeof ctx.createBuffer !== 'function') return;
    const sr = ctx.sampleRate || 44100;

    // Crisp wooden paddle click (~42ms)
    const clickLen = Math.floor(sr * 0.042);
    const clickBuf = ctx.createBuffer(1, clickLen, sr);
    const clickData = clickBuf.getChannelData(0);
    for (let i = 0; i < clickLen; i++) {
      const t = i / sr;
      const env = Math.exp(-t * 98);
      const tone = Math.sin(2 * Math.PI * 1420 * t) * 0.55 + Math.sin(2 * Math.PI * 610 * t) * 0.45;
      clickData[i] = tone * env * 0.78;
    }
    this._buffers.paddleClick = clickBuf;

    // Heavy mahogany gavel slam (~220ms)
    const gavelLen = Math.floor(sr * 0.22);
    const gavelBuf = ctx.createBuffer(1, gavelLen, sr);
    const gavelData = gavelBuf.getChannelData(0);
    for (let i = 0; i < gavelLen; i++) {
      const t = i / sr;
      const thudEnv = Math.exp(-t * 17);
      const crackEnv = Math.exp(-t * 72);
      const body = Math.sin(2 * Math.PI * (122 * Math.exp(-t * 8) + 48) * t) * thudEnv * 0.85;
      const wood = Math.sin(2 * Math.PI * 490 * t) * crackEnv * 0.42;
      gavelData[i] = Math.tanh(body + wood);
    }
    this._buffers.gavelWood = gavelBuf;

    // PA mic open gate chime transient (~32ms)
    const micLen = Math.floor(sr * 0.032);
    const micBuf = ctx.createBuffer(1, micLen, sr);
    const micData = micBuf.getChannelData(0);
    for (let i = 0; i < micLen; i++) {
      const t = i / sr;
      micData[i] = Math.sin(2 * Math.PI * 260 * t) * Math.exp(-t * 115) * 0.45;
    }
    this._buffers.micPop = micBuf;
  }

  _bindUnlock() {
    if (typeof window === 'undefined') return;
    const unlock = () => {
      const ctx = this._ensureContext();
      if (ctx && ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
    };
    for (const evt of ['pointerdown', 'keydown', 'touchstart']) {
      window.addEventListener(evt, unlock, { passive: true });
    }
  }

  _ready(channel = 'bids') {
    if (this.muted || (this.settings[channel] ?? 0) <= 0.001) return false;
    const ctx = this._ensureContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx.state === 'running';
  }

  _allow(cue, cooldownMs = 50) {
    const now = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    const prev = this._lastPlayed.get(cue) ?? -Infinity;
    if (now - prev < cooldownMs) return false;
    this._lastPlayed.set(cue, now);
    return true;
  }

  _target(channel) {
    return this._channels[channel] || this.ctx?.destination;
  }

  _playBuffer(name, { channel = 'bids', gain = 0.5, rate = 1, delay = 0 } = {}) {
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

  _tone({ freq = 440, endFreq = null, type = 'sine', duration = 0.12, gain = 0.18, delay = 0, channel = 'bids' }) {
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

  preload() {
    this._ensureContext();
  }

  getSettings() {
    return { ...this.settings };
  }

  setChannelVolume(channel, value) {
    if (!['bids', 'countdown', 'announcements'].includes(channel)) return this.getSettings();
    this.settings[channel] = clamp01(value);
    writeSettings(this.settings);
    this._applyVolumes();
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
    return this.muted;
  }

  async unlock() {
    const ctx = this._ensureContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    this._applyVolumes();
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

  // 1. Player introduction sting
  playerIntro(marquee = false) {
    if (!this._allow('intro', 250)) return;
    this._playBuffer('micPop', { channel: 'announcements', gain: 0.34 });
    const notes = marquee ? [392, 493.88, 587.33, 783.99] : [392, 523.25, 659.25];
    notes.forEach((freq, i) => {
      this._tone({
        freq,
        type: marquee ? 'triangle' : 'sine',
        duration: i === notes.length - 1 ? 0.28 : 0.12,
        gain: marquee ? 0.16 : 0.12,
        delay: i * 0.06,
        channel: 'announcements'
      });
    });
  }

  // 2. Immediate bid confirmation sound
  bidConfirm(priceLakh = 200, capLakh = 2500) {
    if (!this._allow('bidConfirm', 40)) return;
    const ratio = Math.min(1, Math.max(0, priceLakh / capLakh));
    const base = 420 + ratio * 320;
    this._playBuffer('paddleClick', { channel: 'bids', gain: 0.48, rate: 1 + ratio * 0.18 });
    this._tone({ freq: base, endFreq: base * 1.25, type: 'triangle', duration: 0.085, gain: 0.22, channel: 'bids' });
    this._tone({ freq: base * 1.5, type: 'sine', duration: 0.12, gain: 0.12, delay: 0.025, channel: 'bids' });
  }

  bid(priceLakh = 200, capLakh = 2500) {
    this.bidConfirm(priceLakh, capLakh);
  }

  // 3. Competing / rival bid sound
  rivalBid(priceLakh = 200, capLakh = 2500) {
    if (!this._allow('rivalBid', 45)) return;
    const ratio = Math.min(1, Math.max(0, priceLakh / capLakh));
    const base = 310 + ratio * 240;
    this._playBuffer('paddleClick', { channel: 'bids', gain: 0.32, rate: 0.84 });
    this._tone({ freq: base, endFreq: base * 0.92, type: 'triangle', duration: 0.08, gain: 0.13, channel: 'bids' });
    this._tone({ freq: base * 1.33, type: 'sine', duration: 0.11, gain: 0.12, delay: 0.022, channel: 'bids' });
  }

  // 4. Auctioneer announcement cue
  micCue() {
    if (!this._allow('micCue', 220)) return;
    this._playBuffer('micPop', { channel: 'announcements', gain: 0.42 });
    this._tone({ freq: 523.25, type: 'sine', duration: 0.12, gain: 0.14, channel: 'announcements', delay: 0.02 });
    this._tone({ freq: 659.25, type: 'sine', duration: 0.18, gain: 0.15, channel: 'announcements', delay: 0.09 });
  }

  // 5. Final countdown ticking sound (5..3s)
  tick(secondsLeft = 3) {
    if (!this._allow('tick', 200)) return;
    const freq = secondsLeft <= 3 ? 760 : 620;
    this._playBuffer('paddleClick', { channel: 'countdown', gain: 0.22, rate: 1.25 });
    this._tone({ freq, endFreq: freq * 0.72, type: 'sine', duration: 0.055, gain: 0.14, channel: 'countdown' });
  }

  // 6. Final warning sound (2..1s)
  finalWarning(secondsLeft = 2) {
    if (!this._allow('finalWarning', 250)) return;
    const urgent = secondsLeft <= 1;
    const f1 = urgent ? 980 : 840;
    this._tone({ freq: f1, endFreq: f1 * 0.82, type: 'triangle', duration: 0.07, gain: urgent ? 0.22 : 0.17, channel: 'countdown' });
    this._tone({ freq: f1 * 1.18, endFreq: f1 * 0.9, type: 'sine', duration: 0.08, gain: urgent ? 0.2 : 0.14, delay: 0.085, channel: 'countdown' });
  }

  // 7. Player SOLD announcement sound
  sold() {
    if (!this._allow('sold', 350)) return;
    this._playBuffer('gavelWood', { channel: 'bids', gain: 0.82 });
    this._playBuffer('gavelWood', { channel: 'bids', gain: 0.44, rate: 1.08, delay: 0.11 });
    this._tone({ freq: 587.33, type: 'triangle', duration: 0.22, gain: 0.16, delay: 0.14, channel: 'announcements' });
    this._tone({ freq: 880, type: 'triangle', duration: 0.34, gain: 0.18, delay: 0.22, channel: 'announcements' });
  }

  gavel() {
    this.sold();
  }

  // 8. Player UNSOLD announcement sound
  unsold() {
    if (!this._allow('unsold', 350)) return;
    this._playBuffer('paddleClick', { channel: 'bids', gain: 0.24, rate: 0.7 });
    this._tone({ freq: 330, endFreq: 277, type: 'sine', duration: 0.18, gain: 0.15, channel: 'announcements' });
    this._tone({ freq: 261.6, endFreq: 215, type: 'sine', duration: 0.26, gain: 0.14, delay: 0.14, channel: 'announcements' });
  }

  // 9. Team winning bid celebration sound
  teamWin() {
    if (!this._allow('teamWin', 400)) return;
    this.sold();
    const chord = [523.25, 659.25, 783.99, 1046.5];
    chord.forEach((freq, i) => {
      this._tone({
        freq,
        type: 'triangle',
        duration: 0.42,
        gain: 0.15,
        delay: 0.28 + i * 0.07,
        channel: 'bids'
      });
    });
  }

  // 10. Auction completion celebration sound
  fanfare() {
    if (!this._allow('fanfare', 450)) return;
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    notes.forEach((freq, i) => {
      this._tone({
        freq,
        type: 'triangle',
        duration: i === notes.length - 1 ? 0.65 : 0.2,
        gain: 0.18,
        delay: i * 0.1,
        channel: 'announcements'
      });
    });
  }

  purseWarning() {
    if (!this._allow('purseWarning', 900)) return;
    this._tone({ freq: 311.13, endFreq: 277.18, type: 'triangle', duration: 0.11, gain: 0.14, channel: 'countdown' });
    this._tone({ freq: 277.18, endFreq: 233.08, type: 'triangle', duration: 0.15, gain: 0.14, delay: 0.12, channel: 'countdown' });
  }

  trade() {
    if (!this._allow('trade', 250)) return;
    this._tone({ freq: 523.25, type: 'sine', duration: 0.12, gain: 0.16, channel: 'announcements' });
    this._tone({ freq: 659.25, type: 'sine', duration: 0.18, gain: 0.18, delay: 0.1, channel: 'announcements' });
  }

  chat() {
    if (!this._allow('chat', 220)) return;
    this._tone({ freq: 600, endFreq: 860, type: 'sine', duration: 0.055, gain: 0.08, channel: 'bids' });
  }
}

export const sfx = new SoundEngine();
