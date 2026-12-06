// Procedural Spatial Web Audio API Synthesizer + MediaStream Export + Mobile Haptics

class SoundEngine {
  private ctx: AudioContext | null = null;
  private muted = false;
  private humOsc: OscillatorNode | null = null;
  private humSub: OscillatorNode | null = null;
  private humGain: GainNode | null = null;
  private streamDest: MediaStreamAudioDestinationNode | null = null;
  private lastCrackAt = 0;
  private lastShieldAt = 0;

  private ensureContext(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.streamDest = this.ctx.createMediaStreamDestination();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private connectOutput(node: AudioNode): void {
    if (!this.ctx) return;
    node.connect(this.ctx.destination);
    if (this.streamDest) {
      node.connect(this.streamDest);
    }
  }

  public getMediaStream(): MediaStream | null {
    this.ensureContext();
    return this.streamDest ? this.streamDest.stream : null;
  }

  public unlock(): void {
    const ctx = this.ensureContext();
    if (ctx && !this.humOsc && !this.muted) {
      this.startHum();
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) {
      this.stopHum();
    } else {
      this.ensureContext();
      this.startHum();
    }
  }

  public vibrate(pattern: number | number[]): void {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(pattern);
      } catch {
        // Ignore on unsupported devices
      }
    }
  }

  public startHum(): void {
    if (this.muted || this.humOsc) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const sub = ctx.createOscillator();
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    const masterGain = ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(48, now);

    sub.type = 'sine';
    sub.frequency.setValueAtTime(96, now);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(110, now);
    filter.Q.setValueAtTime(3.2, now);

    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(0.35, now);
    lfoGain.gain.setValueAtTime(28, now);

    masterGain.gain.setValueAtTime(0.0001, now);
    masterGain.gain.linearRampToValueAtTime(0.032, now + 0.75);

    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);
    osc.connect(filter);
    sub.connect(filter);
    filter.connect(masterGain);
    this.connectOutput(masterGain);

    osc.start(now);
    sub.start(now);
    lfo.start(now);

    this.humOsc = osc;
    this.humSub = sub;
    this.humGain = masterGain;
  }

  public setOverdrivePitch(strength: number): void {
    if (!this.ctx || !this.humOsc || !this.humSub) return;
    const now = this.ctx.currentTime;
    const base = 48 + strength * 16;
    this.humOsc.frequency.setTargetAtTime(base, now, 0.08);
    this.humSub.frequency.setTargetAtTime(base * 2, now, 0.08);
  }

  public stopHum(): void {
    if (!this.humOsc || !this.ctx || !this.humGain) {
      this.humOsc = null;
      this.humSub = null;
      this.humGain = null;
      return;
    }
    try {
      const now = this.ctx.currentTime;
      this.humGain.gain.cancelScheduledValues(now);
      this.humGain.gain.setValueAtTime(this.humGain.gain.value || 0.025, now);
      this.humGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
      this.humOsc.stop(now + 0.2);
      this.humSub?.stop(now + 0.2);
    } catch {
      // Ignore already stopped oscillators
    }
    this.humOsc = null;
    this.humSub = null;
    this.humGain = null;
  }

  public playFaceLock(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const servo = ctx.createOscillator();
    const servoGain = ctx.createGain();
    servo.type = 'sawtooth';
    servo.frequency.setValueAtTime(180, now);
    servo.frequency.exponentialRampToValueAtTime(520, now + 0.16);

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(620, now);
    filter.Q.setValueAtTime(4, now);

    servoGain.gain.setValueAtTime(0.001, now);
    servoGain.gain.linearRampToValueAtTime(0.075, now + 0.03);
    servoGain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);

    servo.connect(filter);
    filter.connect(servoGain);
    this.connectOutput(servoGain);
    servo.start(now);
    servo.stop(now + 0.24);

    const lock = ctx.createOscillator();
    const lockGain = ctx.createGain();
    lock.type = 'triangle';
    lock.frequency.setValueAtTime(1180, now + 0.15);
    lock.frequency.exponentialRampToValueAtTime(420, now + 0.24);

    lockGain.gain.setValueAtTime(0.001, now + 0.15);
    lockGain.gain.linearRampToValueAtTime(0.085, now + 0.165);
    lockGain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);

    lock.connect(lockGain);
    this.connectOutput(lockGain);
    lock.start(now + 0.15);
    lock.stop(now + 0.28);
  }

  public playLightningCrack(intensity = 1, pan = 0): void {
    const nowMs = performance.now();
    if (nowMs - this.lastCrackAt < 120) return;
    this.lastCrackAt = nowMs;

    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const bufferSize = Math.floor(ctx.sampleRate * 0.12);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i += 1) {
      const env = Math.pow(1 - i / bufferSize, 1.8);
      data[i] = (Math.random() * 2 - 1) * env;
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buffer;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1800 + Math.random() * 1400, now);
    bp.Q.setValueAtTime(2.2, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.09 * Math.min(1.6, intensity), now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);

    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(Math.max(-0.92, Math.min(0.92, pan)), now);

    noise.connect(bp);
    bp.connect(gain);
    gain.connect(panner);
    this.connectOutput(panner);
    noise.start(now);

    const zap = ctx.createOscillator();
    const zapGain = ctx.createGain();
    zap.type = 'sawtooth';
    zap.frequency.setValueAtTime(240 + Math.random() * 90, now);
    zap.frequency.exponentialRampToValueAtTime(55, now + 0.09);

    zapGain.gain.setValueAtTime(0.045 * Math.min(1.5, intensity), now);
    zapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);

    zap.connect(zapGain);
    zapGain.connect(panner);
    zap.start(now);
    zap.stop(now + 0.11);
  }

  public playShieldHum(pan = 0): void {
    const nowMs = performance.now();
    if (nowMs - this.lastShieldAt < 500) return;
    this.lastShieldAt = nowMs;

    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const panner = ctx.createStereoPanner();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(320, now);
    osc.frequency.exponentialRampToValueAtTime(480, now + 0.22);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.045, now + 0.05);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);

    panner.pan.setValueAtTime(Math.max(-0.9, Math.min(0.9, pan)), now);
    osc.connect(gain);
    gain.connect(panner);
    this.connectOutput(panner);
    osc.start(now);
    osc.stop(now + 0.3);
  }

  public playOverdrivePulse(): void {
    this.vibrate([35, 30, 50]);
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(72, now);
    osc.frequency.exponentialRampToValueAtTime(144, now + 0.35);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(200, now);
    filter.frequency.exponentialRampToValueAtTime(1100, now + 0.35);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.085, now + 0.07);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);

    osc.connect(filter);
    filter.connect(gain);
    this.connectOutput(gain);
    osc.start(now);
    osc.stop(now + 0.48);
  }
}

export const soundEngine = new SoundEngine();
