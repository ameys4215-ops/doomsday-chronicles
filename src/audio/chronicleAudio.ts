/**
 * Procedural Web Audio API sound engine for DOOMSDAY: CHRONICLES OF THE MULTIVERSE.
 * Synthesizes clone lock-in chimes, book-summon bass swell, paper page-turn whooshes,
 * and final metallic book-close lock.
 */
export class ChronicleAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private streamDest: MediaStreamAudioDestinationNode | null = null;
  private muted = true;
  private initialized = false;

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (!muted && !this.initialized) {
      this.init();
    }
    if (this.ctx && this.masterGain) {
      if (!muted && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.38, now, 0.06);
    }
  }

  private init(): void {
    if (this.initialized) return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    this.ctx = ctx;

    const masterGain = ctx.createGain();
    masterGain.gain.value = this.muted ? 0 : 0.38;
    masterGain.connect(ctx.destination);
    this.masterGain = masterGain;

    if (typeof ctx.createMediaStreamDestination === 'function') {
      const dest = ctx.createMediaStreamDestination();
      masterGain.connect(dest);
      this.streamDest = dest;
    }

    this.initialized = true;
  }

  public getAudioStream(): MediaStream | null {
    return this.streamDest?.stream ?? null;
  }

  /** Crisp chime when a 3s clone locks in */
  public playCloneLock(slotIndex: number): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const notes = [261.63, 293.66, 329.63, 392.0, 523.25];
    const freq = notes[slotIndex % notes.length];

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 1.5, now + 0.14);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.28, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.48);
  }

  /** Dramatic 1.8s magical book-summon bass swell */
  public playBookSummon(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const sub = ctx.createOscillator();
    sub.type = 'sawtooth';
    sub.frequency.setValueAtTime(42, now);
    sub.frequency.exponentialRampToValueAtTime(92, now + 1.5);
    sub.frequency.exponentialRampToValueAtTime(55, now + 1.85);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(90, now);
    filter.frequency.exponentialRampToValueAtTime(720, now + 1.45);
    filter.frequency.exponentialRampToValueAtTime(140, now + 1.85);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.5, now + 1.25);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 1.9);

    sub.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    sub.start(now);
    sub.stop(now + 1.95);

    // High shimmer chord
    const shimmer = ctx.createOscillator();
    shimmer.type = 'sine';
    shimmer.frequency.setValueAtTime(440, now + 0.6);
    shimmer.frequency.exponentialRampToValueAtTime(659.25, now + 1.6);
    const sGain = ctx.createGain();
    sGain.gain.setValueAtTime(0.001, now + 0.6);
    sGain.gain.linearRampToValueAtTime(0.22, now + 1.3);
    sGain.gain.exponentialRampToValueAtTime(0.001, now + 1.85);
    shimmer.connect(sGain);
    sGain.connect(this.masterGain);
    shimmer.start(now + 0.6);
    shimmer.stop(now + 1.9);
  }

  /** Realistic paper page-turn whoosh */
  public playPageTurn(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const dur = 0.42;
    const bufSize = Math.floor(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < bufSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buf;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.6;
    bp.frequency.setValueAtTime(450, now);
    bp.frequency.exponentialRampToValueAtTime(2400, now + 0.16);
    bp.frequency.exponentialRampToValueAtTime(600, now + dur);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.36, now + 0.1);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    noise.connect(bp);
    bp.connect(gain);
    gain.connect(this.masterGain);
    noise.start(now);
    noise.stop(now + dur);
  }

  /** Final metallic book-close clasp snap + resonant thud */
  public playBookClose(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    // Heavy tome thud
    const thud = ctx.createOscillator();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(115, now + 0.18);
    thud.frequency.exponentialRampToValueAtTime(34, now + 0.55);
    const thudGain = ctx.createGain();
    thudGain.gain.setValueAtTime(0.55, now + 0.18);
    thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.6);
    thud.connect(thudGain);
    thudGain.connect(this.masterGain);
    thud.start(now + 0.18);
    thud.stop(now + 0.62);

    // Metallic clasp snap
    const snap = ctx.createOscillator();
    snap.type = 'square';
    snap.frequency.setValueAtTime(1480, now + 0.28);
    snap.frequency.exponentialRampToValueAtTime(380, now + 0.4);
    const snapGain = ctx.createGain();
    snapGain.gain.setValueAtTime(0.22, now + 0.28);
    snapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    snap.connect(snapGain);
    snapGain.connect(this.masterGain);
    snap.start(now + 0.28);
    snap.stop(now + 0.44);
  }

  public dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.initialized = false;
  }
}
