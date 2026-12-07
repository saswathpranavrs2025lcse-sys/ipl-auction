const STORAGE_KEY = 'auction_floor_muted';

function readMutedPreference() {
  try {
    return localStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeMutedPreference(muted) {
  try {
    localStorage.setItem(STORAGE_KEY, muted ? '1' : '0');
  } catch {}
}

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = readMutedPreference();
    this._bindUnlock();
  }

  _ensureContext() {
    if (!this.ctx) {
      const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (AudioCtx) this.ctx = new AudioCtx();
    }
    return this.ctx;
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

  _ready() {
    if (this.muted) return false;
    const ctx = this._ensureContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx.state === 'running';
  }

  async unlock() {
    const ctx = this._ensureContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    return ctx.state === 'running';
  }

  async toggleMute() {
    this.muted = !this.muted;
    writeMutedPreference(this.muted);
    if (!this.muted) {
      try {
        await this.unlock();
        this.bid(200, 2500);
      } catch {
        this.muted = true;
        writeMutedPreference(true);
        throw new Error('Audio is unavailable on this device.');
      }
    }
    return this.muted;
  }

  _tone({ freq = 440, endFreq = null, type = 'sine', duration = 0.12, gain = 0.18, delay = 0 }) {
    if (!this._ready()) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const amp = this.ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (endFreq !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t0 + duration);
    }

    amp.gain.setValueAtTime(0.0001, t0);
    amp.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
    amp.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

    osc.connect(amp);
    amp.connect(this.ctx.destination);
    osc.start(t0);
    osc.stop(t0 + duration + 0.02);
  }

  // Escalates pitch smoothly from base price up to 25 Cr+ (prices in lakh).
  bid(priceLakh = 200, capLakh = 2500) {
    const ratio = Math.min(1, Math.max(0, priceLakh / capLakh));
    const base = 360 + ratio * 340;
    this._tone({ freq: base, endFreq: base * 1.25, type: 'triangle', duration: 0.09, gain: 0.2 });
    this._tone({ freq: base * 1.5, type: 'sine', duration: 0.11, gain: 0.1, delay: 0.03 });
  }

  // Final-seconds countdown urgency pulse.
  tick(secondsLeft = 3) {
    const urgent = secondsLeft <= 1;
    this._tone({
      freq: urgent ? 980 : 740,
      endFreq: urgent ? 620 : 500,
      type: 'sine',
      duration: 0.065,
      gain: urgent ? 0.22 : 0.14
    });
  }

  // Heavy auctioneer gavel slam on SOLD.
  gavel() {
    this._tone({ freq: 150, endFreq: 42, type: 'sine', duration: 0.28, gain: 0.38 });
    this._tone({ freq: 520, endFreq: 140, type: 'triangle', duration: 0.1, gain: 0.25 });
    this._tone({ freq: 587.33, type: 'triangle', duration: 0.22, gain: 0.14, delay: 0.12 });
    this._tone({ freq: 880, type: 'triangle', duration: 0.32, gain: 0.16, delay: 0.2 });
  }

  unsold() {
    this._tone({ freq: 330, endFreq: 277, type: 'sine', duration: 0.18, gain: 0.14 });
    this._tone({ freq: 261.6, endFreq: 220, type: 'sine', duration: 0.24, gain: 0.14, delay: 0.14 });
  }

  trade() {
    this._tone({ freq: 523.25, type: 'sine', duration: 0.12, gain: 0.16 });
    this._tone({ freq: 659.25, type: 'sine', duration: 0.18, gain: 0.18, delay: 0.1 });
  }

  chat() {
    this._tone({ freq: 600, endFreq: 860, type: 'sine', duration: 0.055, gain: 0.08 });
  }

  fanfare() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, i) => {
      this._tone({
        freq,
        type: 'triangle',
        duration: i === notes.length - 1 ? 0.55 : 0.18,
        gain: 0.18,
        delay: i * 0.11
      });
    });
  }
}

export const sfx = new SoundEngine();
