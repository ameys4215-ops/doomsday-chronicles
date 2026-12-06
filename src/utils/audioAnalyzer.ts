// Client-side Web Audio Analyser for Music Beat-Sync & Mic Reactivity

export class AudioReactiveEngine {
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private dataArray: Uint8Array | null = null;
  private audioEl: HTMLAudioElement | null = null;
  private mediaSource: MediaElementAudioSourceNode | null = null;
  private micStream: MediaStream | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private streamDest: MediaStreamAudioDestinationNode | null = null;
  private objectUrl: string | null = null;

  private prevBass = 0;
  private trackName = '';
  private micActive = false;

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 256;
      this.analyser.smoothingTimeConstant = 0.72;
      this.dataArray = new Uint8Array(this.analyser.frequencyBinCount);
      this.streamDest = this.ctx.createMediaStreamDestination();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public loadAudioFile(file: File): string {
    const ctx = this.ensureContext();
    if (!ctx || !this.analyser) return '';

    this.stopMic();
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
    }

    if (!this.audioEl) {
      this.audioEl = new Audio();
      this.audioEl.loop = true;
      this.audioEl.crossOrigin = 'anonymous';
      this.mediaSource = ctx.createMediaElementSource(this.audioEl);
      this.mediaSource.connect(this.analyser);
      this.analyser.connect(ctx.destination);
      if (this.streamDest) {
        this.analyser.connect(this.streamDest);
      }
    }

    this.objectUrl = URL.createObjectURL(file);
    this.audioEl.src = this.objectUrl;
    this.audioEl.play().catch(() => {});
    this.trackName = file.name.replace(/\.[^/.]+$/, '').slice(0, 18);
    return this.trackName;
  }

  public togglePlayPause(): boolean {
    if (!this.audioEl || !this.audioEl.src) return false;
    if (this.audioEl.paused) {
      this.ensureContext();
      this.audioEl.play().catch(() => {});
      return true;
    }
    this.audioEl.pause();
    return false;
  }

  public async toggleMic(): Promise<boolean> {
    if (this.micActive) {
      this.stopMic();
      return false;
    }
    const ctx = this.ensureContext();
    if (!ctx || !this.analyser || !navigator.mediaDevices?.getUserMedia) return false;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      this.micStream = stream;
      this.micSource = ctx.createMediaStreamSource(stream);
      this.micSource.connect(this.analyser);
      this.micActive = true;
      return true;
    } catch {
      return false;
    }
  }

  public stopMic(): void {
    this.micActive = false;
    if (this.micSource) {
      try {
        this.micSource.disconnect();
      } catch {}
      this.micSource = null;
    }
    if (this.micStream) {
      this.micStream.getTracks().forEach((t) => t.stop());
      this.micStream = null;
    }
  }

  public getTrackStream(): MediaStream | null {
    return this.streamDest ? this.streamDest.stream : null;
  }

  public sample(): { bass: number; beatHit: boolean; active: boolean } {
    if (!this.analyser || !this.dataArray) {
      return { bass: 0, beatHit: false, active: false };
    }
    const playingMusic = !!this.audioEl && !this.audioEl.paused;
    if (!playingMusic && !this.micActive) {
      this.prevBass = 0;
      return { bass: 0, beatHit: false, active: false };
    }

    this.analyser.getByteFrequencyData(this.dataArray);
    let sum = 0;
    const bins = 12; // low-end sub & kick bins
    for (let i = 0; i < bins; i += 1) {
      sum += this.dataArray[i];
    }
    const bass = sum / (bins * 255);
    const beatHit = bass > 0.56 && bass - this.prevBass > 0.12;
    this.prevBass = bass * 0.8 + this.prevBass * 0.2;

    return { bass, beatHit, active: true };
  }

  public dispose(): void {
    this.stopMic();
    if (this.audioEl) {
      this.audioEl.pause();
      this.audioEl.src = '';
    }
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
