import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Check, RefreshCw, Smartphone, Video, Volume2, VolumeX, X } from 'lucide-react';
import { ChronicleAudioEngine } from './audio/chronicleAudio';
import { generateQrMatrix } from './utils/qrCode';
import { ChronicleVisionPipeline, type VisionResult } from './vision/chronicleVision';
import { MAX_CLONES, type CapturedClone } from './webgl/BookTome';
import { ChroniclesScene, type ExperienceAct } from './webgl/ChroniclesScene';

const CAPTURE_DURATION_MS = 3000;
const CAPTURE_INTERVAL_MS = 50; // 20 fps -> 60 frames
const CONVERGENCE_DURATION_MS = 1800;

export function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const sceneRef = useRef<ChroniclesScene | null>(null);
  const visionRef = useRef<ChronicleVisionPipeline | null>(null);
  const audioRef = useRef<ChronicleAudioEngine | null>(null);

  const clonesRef = useRef<CapturedClone[]>([]);
  const [act, setAct] = useState<ExperienceAct>(1);
  const [pageIndex, setPageIndex] = useState<number>(0); // 0=Front Cover, 1..5=Variants, 6=Convergence, 7=Closed Back
  const [cloneCount, setCloneCount] = useState<number>(0);
  const [captureProgress, setCaptureProgress] = useState<number | null>(null);

  const [hasWebcam, setHasWebcam] = useState<boolean>(false);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [demoMode, setDemoMode] = useState<boolean>(false);
  const [muted, setMuted] = useState<boolean>(true);
  const [statusLabel, setStatusLabel] = useState<string>('INITIALIZING');

  // 9:16 Reel Recorder, Safe Frame & Auto-Fit
  const [showSafeFrame, setShowSafeFrame] = useState<boolean>(false);
  const [fitReel916, setFitReel916] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < window.innerHeight : false
  );
  const [isRecordingReel, setIsRecordingReel] = useState<boolean>(false);
  const fitReel916Ref = useRef(fitReel916);
  fitReel916Ref.current = fitReel916;
  const reelRecorderRef = useRef<MediaRecorder | null>(null);
  const reelCropRafRef = useRef<number>(0);

  // Record From Phone QR Modal
  const [phoneModalOpen, setPhoneModalOpen] = useState<boolean>(false);
  const [mobileUrl, setMobileUrl] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.href : 'http://localhost:5173'
  );
  const [copiedLink, setCopiedLink] = useState<boolean>(false);
  const touchStartXRef = useRef<number | null>(null);

  const actRef = useRef(act);
  actRef.current = act;
  const pageIndexRef = useRef(pageIndex);
  pageIndexRef.current = pageIndex;
  const hasWebcamRef = useRef(hasWebcam);
  hasWebcamRef.current = hasWebcam;
  const demoModeRef = useRef(demoMode);
  demoModeRef.current = demoMode;

  const pointerOrbitRef = useRef({ x: 0, y: 0 });
  const convergenceStartRef = useRef<number>(0);
  const cachedVisionRef = useRef<VisionResult>({
    maskData: null,
    maskWidth: 0,
    maskHeight: 0,
    handCount: 0,
    parallaxX: 0,
    parallaxY: 0,
    swipeTriggered: false,
  });

  const recordingRef = useRef<{
    active: boolean;
    startMs: number;
    lastSampleMs: number;
    frames: Uint8Array[];
    slot: number;
  }>({
    active: false,
    startMs: 0,
    lastSampleMs: 0,
    frames: [],
    slot: 0,
  });

  // Initialize webcam + MediaPipe ImageSegmenter & HandLandmarker
  useEffect(() => {
    let stream: MediaStream | null = null;
    let cancelled = false;

    const setup = async () => {
      if (demoMode) {
        setStatusLabel('DEMO MODE');
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        setDemoMode(true);
        setHasWebcam(false);
        setStatusLabel('DEMO MODE');
        return;
      }

      try {
        setStatusLabel('CONNECTING CAMERA');
        stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        setHasWebcam(true);

        if (!visionRef.current) {
          visionRef.current = new ChronicleVisionPipeline();
        }
        setStatusLabel('LOADING AI MODELS');
        await visionRef.current.init();
        if (!cancelled) {
          setStatusLabel('AR READY');
        }
      } catch {
        if (!cancelled) {
          setHasWebcam(false);
          setDemoMode(true);
          setStatusLabel('DEMO MODE');
        }
      }
    };

    void setup();

    return () => {
      cancelled = true;
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
    };
  }, [demoMode, facingMode]);

  const startAct2Convergence = useCallback(() => {
    convergenceStartRef.current = performance.now();
    actRef.current = 2;
    setAct(2);
    audioRef.current?.playBookSummon();
  }, []);

  const startCaptureClone = useCallback(() => {
    if (actRef.current !== 1) return;
    if (recordingRef.current.active) return;
    if (clonesRef.current.length >= MAX_CLONES) return;

    sceneRef.current?.triggerFlash();
    const now = performance.now();
    recordingRef.current = {
      active: true,
      startMs: now,
      lastSampleMs: 0,
      frames: [],
      slot: clonesRef.current.length,
    };
    setCaptureProgress(0);
  }, []);

  const handleQuickDemoFill = useCallback(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    const now = performance.now();
    const v = cachedVisionRef.current;
    const filled = scene.generateQuickDemoClones(
      videoRef.current,
      v.maskData,
      v.maskWidth,
      v.maskHeight,
      hasWebcamRef.current,
      demoModeRef.current,
      now
    );
    clonesRef.current = filled;
    setCloneCount(MAX_CLONES);
    recordingRef.current.active = false;
    setCaptureProgress(null);
    startAct2Convergence();
  }, [startAct2Convergence]);

  const advanceBookPage = useCallback(() => {
    const currentAct = actRef.current;
    if (currentAct !== 3 && currentAct !== 4) return;

    const currentPage = pageIndexRef.current;
    if (currentPage >= 7) return;

    const nextPage = currentPage + 1;
    if (currentPage >= 0 && currentPage <= 6) {
      sceneRef.current?.triggerPageTurn(currentPage, nextPage);
    }

    pageIndexRef.current = nextPage;
    setPageIndex(nextPage);

    if (nextPage === 6) {
      actRef.current = 4;
      setAct(4);
      audioRef.current?.playPageTurn();
    } else if (nextPage === 7) {
      actRef.current = 4;
      setAct(4);
      sceneRef.current?.triggerClaspBurst();
      audioRef.current?.playBookClose();
    } else {
      audioRef.current?.playPageTurn();
    }
  }, []);

  const handleReplayBook = useCallback(() => {
    pageIndexRef.current = 0;
    setPageIndex(0);
    actRef.current = 3;
    setAct(3);
  }, []);

  const handleNewCapture = useCallback(() => {
    clonesRef.current = [];
    setCloneCount(0);
    pageIndexRef.current = 0;
    setPageIndex(0);
    actRef.current = 1;
    setAct(1);
  }, []);

  const toggleMute = useCallback(() => {
    const next = !muted;
    setMuted(next);
    audioRef.current?.setMuted(next);
  }, [muted]);

  const handleToggleReelRecord = useCallback(() => {
    if (isRecordingReel && reelRecorderRef.current) {
      reelRecorderRef.current.stop();
      return;
    }

    const srcCanvas = canvasRef.current;
    if (!srcCanvas) return;

    // 720x1280 9:16 vertical crop canvas (excludes HTML HUD overlays)
    const cropCanvas = document.createElement('canvas');
    cropCanvas.width = 720;
    cropCanvas.height = 1280;
    const cropCtx = cropCanvas.getContext('2d');
    if (!cropCtx) return;

    setShowSafeFrame(true);
    setFitReel916(true);
    setIsRecordingReel(true);

    const drawCropFrame = () => {
      const sw = srcCanvas.width;
      const sh = srcCanvas.height;
      const targetAspect = 9 / 16;
      const srcAspect = sw / Math.max(1, sh);

      let cw = sw;
      let ch = sh;
      let sx = 0;
      let sy = 0;
      if (srcAspect > targetAspect) {
        cw = sh * targetAspect;
        sx = (sw - cw) * 0.5;
      } else {
        ch = sw / targetAspect;
        sy = (sh - ch) * 0.5;
      }
      cropCtx.drawImage(srcCanvas, sx, sy, cw, ch, 0, 0, 720, 1280);
      reelCropRafRef.current = requestAnimationFrame(drawCropFrame);
    };
    drawCropFrame();

    const videoStream = cropCanvas.captureStream(30);
    const audioStream = audioRef.current?.getAudioStream();
    const tracks = [...videoStream.getVideoTracks()];
    if (audioStream) {
      tracks.push(...audioStream.getAudioTracks());
    }
    const combined = new MediaStream(tracks);

    const mimeType = MediaRecorder.isTypeSupported('video/mp4')
      ? 'video/mp4'
      : MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
        ? 'video/webm;codecs=vp9'
        : 'video/webm';
    const ext = mimeType.includes('mp4') ? 'mp4' : 'webm';

    const chunks: Blob[] = [];
    const recorder = new MediaRecorder(combined, { mimeType, videoBitsPerSecond: 6_000_000 });
    reelRecorderRef.current = recorder;

    recorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) chunks.push(ev.data);
    };
    recorder.onstop = () => {
      cancelAnimationFrame(reelCropRafRef.current);
      setIsRecordingReel(false);
      reelRecorderRef.current = null;
      const blob = new Blob(chunks, { type: mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `doomsday-chronicles-9x16-${Date.now()}.${ext}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    };

    recorder.start(250);
  }, [isRecordingReel]);

  const handleCopyMobileLink = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(mobileUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      // Fallback ignored if clipboard blocked
    }
  }, [mobileUrl]);

  const qrMatrix = useMemo(() => generateQrMatrix(mobileUrl || 'http://localhost:5173'), [mobileUrl]);

  // Keyboard controls: Spacebar / Right Arrow
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (actRef.current === 1) {
          startCaptureClone();
        } else if (actRef.current === 3 || actRef.current === 4) {
          advanceBookPage();
        }
      } else if (e.code === 'ArrowRight') {
        if (actRef.current === 3 || actRef.current === 4) {
          e.preventDefault();
          advanceBookPage();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [startCaptureClone, advanceBookPage]);

  // Main 60fps WebGL & Vision Loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const scene = new ChroniclesScene(canvas);
    sceneRef.current = scene;

    const audio = new ChronicleAudioEngine();
    audioRef.current = audio;

    const handleResize = () => {
      scene.resize(window.innerWidth, window.innerHeight);
    };
    window.addEventListener('resize', handleResize);

    let rafId = 0;
    let lastVideoTime = -1;
    let lastProgressReport = 0;

    const loop = (now: number) => {
      rafId = requestAnimationFrame(loop);

      const currentAct = actRef.current;
      const video = videoRef.current;
      const isDemo = demoModeRef.current;
      const webcamActive = hasWebcamRef.current;

      if (!isDemo && webcamActive && video && visionRef.current?.isReady()) {
        if (video.readyState >= 2 && video.currentTime !== lastVideoTime) {
          lastVideoTime = video.currentTime;
          const needSeg = currentAct === 1;
          const needHands = currentAct === 3 || currentAct === 4;
          cachedVisionRef.current = visionRef.current.detect(video, now, needSeg, needHands);

          if (needHands && cachedVisionRef.current.swipeTriggered) {
            advanceBookPage();
          }
        }
      }

      // Act 1: 3.0s Clone Recording
      const rec = recordingRef.current;
      if (currentAct === 1 && rec.active) {
        const elapsed = now - rec.startMs;
        if (elapsed - rec.lastSampleMs >= CAPTURE_INTERVAL_MS) {
          rec.lastSampleMs = elapsed;
          const phase = Math.min(1, elapsed / CAPTURE_DURATION_MS);
          const v = cachedVisionRef.current;
          const frame = scene.captureCloneFrame(
            video,
            v.maskData,
            v.maskWidth,
            v.maskHeight,
            isDemo,
            phase,
            rec.slot
          );
          rec.frames.push(frame);
        }

        if (now - lastProgressReport > 60) {
          lastProgressReport = now;
          setCaptureProgress(Math.min(1, elapsed / CAPTURE_DURATION_MS));
        }

        if (elapsed >= CAPTURE_DURATION_MS) {
          rec.active = false;
          setCaptureProgress(null);
          if (rec.frames.length > 0 && clonesRef.current.length < MAX_CLONES) {
            const nextClones = [
              ...clonesRef.current,
              { id: Date.now(), frames: rec.frames, createdAt: now },
            ];
            clonesRef.current = nextClones;
            setCloneCount(nextClones.length);
            audio.playCloneLock(nextClones.length - 1);
            scene.triggerFlash();

            // Instant transition to Act 2 when 5th clone finishes capturing
            if (nextClones.length >= MAX_CLONES) {
              startAct2Convergence();
            }
          }
        }
      }

      // Act 2: 1.8s Arcane Convergence Transition -> Act 3 Closed Front Cover
      let convProgress = 0;
      if (currentAct === 2) {
        convProgress = Math.min(1, (now - convergenceStartRef.current) / CONVERGENCE_DURATION_MS);
        if (convProgress >= 1) {
          actRef.current = 3;
          setAct(3);
          pageIndexRef.current = 0;
          setPageIndex(0);
        }
      }

      const v = cachedVisionRef.current;
      const orbitX =
        v.handCount > 0 ? v.parallaxX : pointerOrbitRef.current.x;
      const orbitY =
        v.handCount > 0 ? v.parallaxY : pointerOrbitRef.current.y;

      scene.update(
        actRef.current,
        pageIndexRef.current,
        convProgress,
        video,
        webcamActive,
        isDemo,
        clonesRef.current,
        orbitX,
        orbitY,
        now,
        fitReel916Ref.current
      );
    };

    rafId = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', handleResize);
      scene.dispose();
      audio.dispose();
    };
  }, [advanceBookPage, startAct2Convergence]);

  const handlePointerMove = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    pointerOrbitRef.current.x = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
    pointerOrbitRef.current.y = -((e.clientY / Math.max(1, window.innerHeight)) * 2 - 1);
  }, []);

  const handleTouchStart = useCallback((e: React.TouchEvent<HTMLCanvasElement>) => {
    if (e.touches.length > 0) {
      touchStartXRef.current = e.touches[0].clientX;
    }
  }, []);

  const handleTouchEnd = useCallback(
    (e: React.TouchEvent<HTMLCanvasElement>) => {
      if (touchStartXRef.current === null || e.changedTouches.length === 0) return;
      const dx = e.changedTouches[0].clientX - touchStartXRef.current;
      touchStartXRef.current = null;
      if (Math.abs(dx) > 48 && (actRef.current === 3 || actRef.current === 4)) {
        advanceBookPage();
      }
    },
    [advanceBookPage]
  );

  const actSubtitle =
    act === 1
      ? `ACT I // VARIANTS CAPTURED: ${cloneCount} / ${MAX_CLONES}`
      : act === 2
        ? 'ACT II // ARCANE CONVERGENCE'
        : pageIndex === 0
          ? 'ACT II // AVENGERS: DOOMSDAY — ISSUE #01'
          : pageIndex <= 5
            ? `ACT III // PAGE 0${pageIndex} — VARIANT 0${pageIndex}`
            : pageIndex === 6
              ? 'ACT IV // PAGE 06 — MULTIVERSE CONVERGENCE'
              : 'ACT IV // CHRONICLES SEALED';

  return (
    <div className="relative w-screen h-[100dvh] overflow-hidden bg-[#030605]">
      <video ref={videoRef} playsInline muted className="hidden" aria-hidden="true" />

      <canvas
        ref={canvasRef}
        onPointerMove={handlePointerMove}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        className="block w-full h-full touch-pan-y"
      />

      {/* Subtle 9:16 Vertical Safe Frame Guide */}
      {showSafeFrame && (
        <div className="pointer-events-none fixed inset-0 z-10 flex items-center justify-center">
          <div className="h-full aspect-[9/16] max-w-full border-x border-dashed border-emerald-400/55 shadow-[0_0_0_9999px_rgba(0,0,0,0.42)] relative">
            <span className="absolute top-3 left-1/2 -translate-x-1/2 rounded-full bg-emerald-950/80 border border-emerald-400/40 px-2.5 py-0.5 text-[10px] font-mono tracking-widest text-emerald-300">
              9:16 REEL SAFE FRAME
            </span>
          </div>
        </div>
      )}

      {/* Top-Left Minimal Telemetry */}
      <div className="pointer-events-none fixed top-3 left-3 z-20 flex flex-col gap-0.5 hud-glass rounded-xl px-3 py-2 text-[10px] sm:text-[11px] font-mono tracking-wider text-emerald-300/90 max-w-[54vw] sm:max-w-none">
        <div className="flex items-center gap-1.5">
          <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-emerald-400 shadow-[0_0_8px_#10B981]" />
          <span className="font-semibold text-emerald-100 truncate">
            DOOMSDAY // CHRONICLES
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[9px] sm:text-[10px] text-emerald-300/85 pl-3.5">
          <span>{actSubtitle}</span>
          <span className="text-amber-300/85 border-l border-emerald-500/25 pl-2">
            {statusLabel}
          </span>
        </div>
      </div>

      {/* Top-Right Reel Recorder, Phone QR, Demo Fill, Camera Flip & Mute */}
      <div className="fixed top-3 right-3 z-20 flex flex-wrap items-center justify-end gap-1.5 sm:gap-2 max-w-[42vw] sm:max-w-[65vw]">
        <button
          type="button"
          onClick={() => {
            setFitReel916((f) => !f);
            setShowSafeFrame((s) => !s);
          }}
          title="Fit Entire Open Book Inside 9:16 Reel Frame"
          className={`hud-glass rounded-full px-2.5 sm:px-3.5 py-2 text-[11px] sm:text-xs font-medium tracking-wide transition-all cursor-pointer ${
            fitReel916
              ? 'bg-emerald-500/25 text-emerald-100 border-emerald-400/60'
              : 'text-emerald-200/85 hover:text-emerald-50'
          }`}
        >
          <span className="hidden sm:inline">📐 Fit Entire Book to 9:16</span>
          <span className="sm:hidden">📐 Fit 9:16</span>
        </button>

        <button
          type="button"
          onClick={handleToggleReelRecord}
          className={`hud-glass rounded-full px-2.5 sm:px-3.5 py-2 text-[11px] sm:text-xs font-semibold tracking-wide transition-all cursor-pointer flex items-center gap-1.5 ${
            isRecordingReel
              ? 'bg-rose-500/35 text-rose-100 border-rose-400/70 shadow-[0_0_18px_rgba(244,63,94,0.45)]'
              : 'text-emerald-100 hover:bg-emerald-500/20 hover:border-emerald-400/50'
          }`}
        >
          <Video className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">
            {isRecordingReel ? '⏹ Stop 9:16 Reel' : '🎬 Record 9:16 Reel'}
          </span>
          <span className="sm:hidden">{isRecordingReel ? 'Stop' : '9:16'}</span>
        </button>

        <button
          type="button"
          onClick={() => setPhoneModalOpen(true)}
          className="hud-glass rounded-full px-2.5 sm:px-3.5 py-2 text-xs font-medium tracking-wide text-emerald-100 hover:bg-emerald-500/20 hover:border-emerald-400/50 transition-all cursor-pointer hidden sm:flex items-center gap-1.5"
        >
          <Smartphone className="w-3.5 h-3.5" />
          <span>📱 Record From Phone</span>
        </button>

        {hasWebcam && (
          <button
            type="button"
            onClick={() => setFacingMode((m) => (m === 'user' ? 'environment' : 'user'))}
            title="Flip Camera (Front / Back)"
            className="hud-glass rounded-full p-2 sm:px-3 sm:py-2 text-xs font-medium text-emerald-200 hover:bg-emerald-500/20 transition-all cursor-pointer flex items-center gap-1"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Flip Camera</span>
          </button>
        )}

        {act === 1 && (
          <button
            type="button"
            onClick={handleQuickDemoFill}
            className="hud-glass rounded-full px-2.5 sm:px-3.5 py-2 text-[11px] sm:text-xs font-medium tracking-wide text-amber-200 hover:bg-amber-500/20 hover:border-amber-400/50 transition-all cursor-pointer"
          >
            <span className="hidden sm:inline">⚡ Quick Demo Fill (5 Clones)</span>
            <span className="sm:hidden">⚡ Demo</span>
          </button>
        )}
        <button
          type="button"
          onClick={toggleMute}
          aria-label={muted ? 'Unmute audio' : 'Mute audio'}
          title={muted ? 'Unmute Audio' : 'Mute Audio'}
          className="hud-glass rounded-full p-2 sm:p-2.5 text-emerald-200 hover:text-emerald-50 hover:border-emerald-400/60 transition-all cursor-pointer"
        >
          {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4 text-emerald-400" />}
        </button>
      </div>

      {/* Record From Phone QR Modal */}
      {phoneModalOpen && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="hud-glass rounded-2xl max-w-sm w-full p-5 flex flex-col gap-4 text-emerald-50 relative">
            <button
              type="button"
              onClick={() => setPhoneModalOpen(false)}
              aria-label="Close modal"
              className="absolute top-3.5 right-3.5 rounded-full p-1.5 text-emerald-300/80 hover:text-white hover:bg-emerald-500/20 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>

            <div>
              <h2 className="text-sm font-semibold tracking-wider text-emerald-200">
                📱 RECORD FROM PHONE
              </h2>
              <p className="text-xs text-emerald-300/75 mt-1">
                Scan with your phone camera on the same Wi-Fi (or paste your LAN/ngrok/Vercel URL below) for full-bleed 9:16 portrait capture.
              </p>
            </div>

            <div className="mx-auto bg-white p-3 rounded-xl shadow-lg">
              <svg
                width="176"
                height="176"
                viewBox={`0 0 ${qrMatrix.length} ${qrMatrix.length}`}
                shapeRendering="crispEdges"
              >
                <rect width={qrMatrix.length} height={qrMatrix.length} fill="#ffffff" />
                {qrMatrix.map((row, r) =>
                  row.map((on, c) =>
                    on ? <rect key={`${r}-${c}`} x={c} y={r} width={1} height={1} fill="#04120c" /> : null
                  )
                )}
              </svg>
            </div>

            <div className="flex flex-col gap-2">
              <input
                type="text"
                value={mobileUrl}
                onChange={(e) => setMobileUrl(e.target.value)}
                placeholder="http://192.168.x.x:5173"
                className="w-full rounded-lg bg-black/50 border border-emerald-500/35 px-3 py-2 text-xs font-mono text-emerald-100 focus:outline-none focus:border-emerald-400"
              />
              <button
                type="button"
                onClick={handleCopyMobileLink}
                className="w-full rounded-lg bg-emerald-500/25 border border-emerald-400/50 hover:bg-emerald-500/35 py-2 text-xs font-semibold tracking-wide text-emerald-100 flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {copiedLink ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedLink ? 'Copied Mobile Link!' : 'Copy Mobile Link'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bottom Act-Specific Controls (safe-area & mobile-friendly) */}
      <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-30 flex flex-wrap items-center justify-center gap-2 hud-glass rounded-2xl sm:rounded-full p-1.5 w-[max-content] max-w-[94vw]">
        {act === 1 && (
          <>
            <button
              type="button"
              onClick={startCaptureClone}
              disabled={captureProgress !== null || cloneCount >= MAX_CLONES}
              className={`rounded-full px-4 py-2 text-xs font-semibold tracking-wide transition-all cursor-pointer ${
                captureProgress !== null
                  ? 'bg-amber-500/30 text-amber-100 border border-amber-400/60'
                  : 'bg-emerald-500/25 text-emerald-100 border border-emerald-400/50 hover:bg-emerald-500/35 shadow-[0_0_14px_rgba(16,185,129,0.3)]'
              }`}
            >
              {captureProgress !== null
                ? `⏺ Recording (${(captureProgress * 3).toFixed(1)}s)`
                : `⏺ Capture Timeline Clone (${cloneCount}/${MAX_CLONES})`}
            </button>
            {cloneCount > 0 && (
              <button
                type="button"
                onClick={startAct2Convergence}
                className="rounded-full px-4 py-2 text-xs font-semibold text-amber-200 bg-amber-500/20 border border-amber-400/40 hover:bg-amber-500/30 transition-all cursor-pointer"
              >
                ✨ Summon Chronicles
              </button>
            )}
          </>
        )}

        {(act === 3 || act === 4) && pageIndex < 7 && (
          <button
            type="button"
            onClick={advanceBookPage}
            className="rounded-full px-5 py-2 text-xs font-semibold tracking-wide bg-emerald-500/25 text-emerald-100 border border-emerald-400/50 hover:bg-emerald-500/35 shadow-[0_0_14px_rgba(16,185,129,0.3)] transition-all cursor-pointer"
          >
            {pageIndex === 0
              ? '📖 Open Front Cover (Swipe / Space)'
              : pageIndex === 6
                ? '📕 Seal Chronicles (Swipe / Space)'
                : '📖 Turn Page (Swipe / Space)'}
          </button>
        )}

        {pageIndex === 7 && (
          <>
            <button
              type="button"
              onClick={handleReplayBook}
              className="rounded-full px-4 py-2 text-xs font-semibold bg-emerald-500/25 text-emerald-100 border border-emerald-400/50 hover:bg-emerald-500/35 transition-all cursor-pointer"
            >
              🔄 Replay Book
            </button>
            <button
              type="button"
              onClick={handleNewCapture}
              className="rounded-full px-4 py-2 text-xs font-semibold text-amber-200 bg-amber-500/20 border border-amber-400/40 hover:bg-amber-500/30 transition-all cursor-pointer"
            >
              🎬 New 5-Clone Capture
            </button>
          </>
        )}
      </div>
    </div>
  );
}

export default App;
