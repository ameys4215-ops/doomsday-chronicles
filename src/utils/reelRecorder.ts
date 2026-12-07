// Composite 9:16 / Viewport Reels Video Recorder + Snapshot Helper with Creator Watermark

export interface CompositeRenderInput {
  glCanvas: HTMLCanvasElement;
  videoEl: HTMLVideoElement | null;
  useVideoBackdrop: boolean;
  bgImage?: HTMLImageElement | null;
  useCustomBackdrop?: boolean;
  watermarkText?: string;
}

export function drawCompositeFrame(
  ctx: CanvasRenderingContext2D,
  outW: number,
  outH: number,
  input: CompositeRenderInput
): void {
  const { glCanvas, videoEl, bgImage, useVideoBackdrop, useCustomBackdrop, watermarkText } = input;

  ctx.fillStyle = '#040608';
  ctx.fillRect(0, 0, outW, outH);

  const drawCover = (source: CanvasImageSource, srcW: number, srcH: number, mirrored = false) => {
    if (!srcW || !srcH) return;
    ctx.save();
    if (mirrored) {
      ctx.translate(outW, 0);
      ctx.scale(-1, 1);
    }
    const sRatio = srcW / srcH;
    const dRatio = outW / outH;
    let dw = outW;
    let dh = outH;
    let dx = 0;
    let dy = 0;
    if (sRatio > dRatio) {
      dh = outH;
      dw = dh * sRatio;
      dx = (outW - dw) / 2;
    } else {
      dw = outW;
      dh = dw / sRatio;
      dy = (outH - dh) / 2;
    }
    ctx.drawImage(source, dx, dy, dw, dh);
    ctx.restore();
  };

  if (useCustomBackdrop && bgImage && bgImage.complete && bgImage.naturalWidth > 0) {
    ctx.save();
    ctx.globalAlpha = 0.85;
    drawCover(bgImage, bgImage.naturalWidth, bgImage.naturalHeight, false);
    ctx.restore();
  } else if (useVideoBackdrop && videoEl && videoEl.readyState >= 2) {
    ctx.save();
    ctx.filter = 'contrast(1.1) brightness(0.86) saturate(0.92)';
    drawCover(videoEl, videoEl.videoWidth, videoEl.videoHeight, true);
    ctx.restore();

    const vig = ctx.createRadialGradient(
      outW * 0.5,
      outH * 0.45,
      outW * 0.22,
      outW * 0.5,
      outH * 0.5,
      outW * 0.78
    );
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(0.72, 'rgba(4,6,8,0.38)');
    vig.addColorStop(1, 'rgba(2,3,5,0.82)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, outW, outH);
  }

  // Draw transparent Three.js WebGL VFX canvas on top
  drawCover(glCanvas, glCanvas.width, glCanvas.height, false);

  // Optional Creator Handle / Watermark Stamp
  if (watermarkText && watermarkText.trim()) {
    ctx.save();
    ctx.font = `600 ${Math.max(14, Math.round(outW * 0.02))}px "JetBrains Mono", monospace`;
    ctx.fillStyle = 'rgba(226, 232, 240, 0.72)';
    ctx.shadowColor = 'rgba(16, 185, 129, 0.75)';
    ctx.shadowBlur = 10;
    ctx.textAlign = 'left';
    ctx.fillText(watermarkText.trim().toUpperCase(), Math.round(outW * 0.045), outH - Math.round(outH * 0.04));
    ctx.restore();
  }
}

export class ReelRecorder {
  private mediaRecorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private rafId = 0;
  private recording = false;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private mimeType = 'video/webm';

  public isRecording(): boolean {
    return this.recording;
  }

  public start(
    getInput: () => CompositeRenderInput,
    audioStreams: Array<MediaStream | null>,
    onStopComplete: (blob: Blob, ext: string) => void
  ): boolean {
    if (this.recording || typeof MediaRecorder === 'undefined') return false;

    const first = getInput();
    const isPortrait = window.innerHeight >= window.innerWidth;
    const outW = isPortrait ? 720 : Math.min(1280, first.glCanvas.width || 1280);
    const outH = isPortrait ? 1280 : Math.min(720, first.glCanvas.height || 720);

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;

    this.canvas = canvas;
    this.ctx = ctx;
    this.chunks = [];

    const videoStream = canvas.captureStream(30);
    const tracks: MediaStreamTrack[] = [...videoStream.getVideoTracks()];
    audioStreams.forEach((stream) => {
      if (stream) {
        stream.getAudioTracks().forEach((t) => tracks.push(t));
      }
    });
    const combined = new MediaStream(tracks);

    const candidates = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
      'video/mp4',
    ];
    this.mimeType = candidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';

    try {
      this.mediaRecorder = this.mimeType
        ? new MediaRecorder(combined, { mimeType: this.mimeType, videoBitsPerSecond: 4_500_000 })
        : new MediaRecorder(combined);
    } catch {
      return false;
    }

    this.mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) {
        this.chunks.push(e.data);
      }
    };

    this.mediaRecorder.onstop = () => {
      const type = this.mimeType || 'video/webm';
      const blob = new Blob(this.chunks, { type });
      const ext = type.includes('mp4') ? 'mp4' : 'webm';
      this.chunks = [];
      onStopComplete(blob, ext);
    };

    this.recording = true;
    this.mediaRecorder.start(250);

    const pump = () => {
      if (!this.recording || !this.ctx || !this.canvas) return;
      drawCompositeFrame(this.ctx, this.canvas.width, this.canvas.height, getInput());
      this.rafId = requestAnimationFrame(pump);
    };
    pump();
    return true;
  }

  public stop(): void {
    if (!this.recording) return;
    this.recording = false;
    cancelAnimationFrame(this.rafId);
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      this.mediaRecorder.stop();
    }
  }
}
