import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';

import { EldritchMagicSystem, HandMagicInput } from './three/eldritchMagic';
import { FaceVfxSystem } from './three/faceVfx';
import { createGlowSpriteTexture } from './three/proceduralTextures';
import { ScreenVfxOverlay } from './three/screenVfx';
import { UvHalfMaskSystem } from './three/uvHalfMask';
import { FaceTrackingState, VisionTracker } from './three/visionTracker';
import { AudioReactiveEngine } from './utils/audioAnalyzer';
import { drawCompositeFrame, ReelRecorder } from './utils/reelRecorder';
import { soundEngine } from './utils/soundEngine';

type CameraSource = 'ar' | 'cursor';

interface DebugTelemetry {
  fps: number;
  gpuName: string;
  qualityPct: number;
  statusNote: string;
  browPct: number;
  mouthPct: number;
  overdrive: boolean;
  handCount: number;
  gesture: string;
}

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const magicRef = useRef<EldritchMagicSystem | null>(null);
  const uvMaskRef = useRef<UvHalfMaskSystem | null>(null);
  const recorderRef = useRef<ReelRecorder | null>(null);
  const audioReactRef = useRef<AudioReactiveEngine | null>(null);

  const [cameraSource, setCameraSource] = useState<CameraSource>('ar');
  const [hasLiveVideo, setHasLiveVideo] = useState(false);
  const [faceLock, setFaceLock] = useState(false);
  const [handStateLabel, setHandStateLabel] = useState('STANDBY');
  const [handActive, setHandActive] = useState(false);
  const [powerPct, setPowerPct] = useState(0);
  const [muted, setMuted] = useState(false);
  const [vfxEnabled, setVfxEnabled] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [snapshotSaved, setSnapshotSaved] = useState(false);

  // Developer-only debug drawer (hidden by default)
    const [debugOpen, setDebugOpen] = useState(false);
  const [devWireframe, setDevWireframe] = useState(false);
  const [recording, setRecording] = useState(false);
  const [micActive, setMicActive] = useState(false);
  const [trackLabel, setTrackLabel] = useState('');
  const [debugInfo, setDebugInfo] = useState<DebugTelemetry>({
    fps: 60,
    gpuName: 'Detecting...',
    qualityPct: 100,
    statusNote: 'INITIALIZING',
    browPct: 0,
    mouthPct: 0,
    overdrive: false,
    handCount: 0,
    gesture: 'STANDBY',
  });

  const cameraSourceRef = useRef<CameraSource>('ar');
  const vfxEnabledRef = useRef(true);
  const manualOverdriveRef = useRef(false);
  const manualBrowRef = useRef(0);
  const manualMouthRef = useRef(0);
  const flashImpulseRef = useRef(0);
  const statusNoteRef = useRef('INITIALIZING');

  const cursorStateRef = useRef({
    nx: 0,
    ny: 0,
    leftDown: false,
    rightDown: false,
    shiftDown: false,
    clawDown: false,
    shieldToggled: false,
    timeTwist: 0,
  });

  useEffect(() => {
    cameraSourceRef.current = cameraSource;
  }, [cameraSource]);

  useEffect(() => {
    vfxEnabledRef.current = vfxEnabled;
  }, [vfxEnabled]);

  useEffect(() => {
    recorderRef.current = new ReelRecorder();
    const analyzer = new AudioReactiveEngine();
    audioReactRef.current = analyzer;

    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);

    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      analyzer.dispose();
    };
  }, []);

  // Camera + MediaPipe Unified Lifecycle (auto-fallback to Cursor VFX if camera unavailable)
  useEffect(() => {
    let activeStream: MediaStream | null = null;
    let cancelled = false;
    const tracker = new VisionTracker();
    (window as unknown as { __visionTracker?: VisionTracker }).__visionTracker = tracker;

    const startOptics = async () => {
      if (cameraSource !== 'ar') {
        setHasLiveVideo(false);
        setFaceLock(false);
        statusNoteRef.current = 'CURSOR FALLBACK ACTIVE';
        return;
      }

      statusNoteRef.current = 'REQUESTING CAMERA';
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        if (!cancelled) {
          setCameraSource('cursor');
          setHasLiveVideo(false);
          statusNoteRef.current = 'CURSOR FALLBACK AUTO-ACTIVE';
        }
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: 'user',
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        activeStream = stream;
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play().catch(() => {});
        }
        setHasLiveVideo(true);
        statusNoteRef.current = 'LOADING NEURAL MODELS';
        await tracker.init();
        if (!cancelled) {
          statusNoteRef.current = 'AR TRACKING LIVE';
        }
      } catch {
        if (!cancelled) {
          setHasLiveVideo(false);
          setCameraSource('cursor');
          statusNoteRef.current = 'CURSOR FALLBACK AUTO-ACTIVE';
        }
      }
    };

    startOptics();

    return () => {
      cancelled = true;
      if (activeStream) {
        activeStream.getTracks().forEach((t) => t.stop());
      }
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
      setHasLiveVideo(false);
      tracker.dispose();
    };
  }, [cameraSource]);

  // Unified Transparent Three.js WebGL VFX Pipeline + Intel Iris Adaptive Scaling
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return undefined;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        preserveDrawingBuffer: true,
        powerPreference: 'high-performance',
      });
    } catch {
      return undefined;
    }

    rendererRef.current = renderer;

    // Detect GPU tier (Intel Iris / UHD / integrated vs discrete) for adaptive DPR & particle budget
    let gpuName = 'WebGL GPU';
    let isIntegratedGpu = false;
    try {
      const gl = renderer.getContext();
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      if (dbg) {
        gpuName = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || 'WebGL GPU');
      } else {
        gpuName = String(gl.getParameter(gl.RENDERER) || 'WebGL GPU');
      }
      const lower = gpuName.toLowerCase();
      isIntegratedGpu =
        lower.includes('intel') ||
        lower.includes('iris') ||
        lower.includes('uhd') ||
        lower.includes('swiftshader');
    } catch {
      // Keep default
    }

    const baseDprCap = isIntegratedGpu ? 1.35 : 1.75;
    let currentDpr = Math.min(window.devicePixelRatio || 1, baseDprCap);
    let qualityScale = isIntegratedGpu ? 0.82 : 1.0;

    const w = window.innerWidth;
    const h = window.innerHeight;
    renderer.setPixelRatio(currentDpr);
    renderer.setSize(w, h);
    renderer.setClearColor(0x000000, 0);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, w / h, 0.1, 100);
    const baseCamPos = new THREE.Vector3(0, 0, 5.2);
    const targetCamPos = new THREE.Vector3(0, 0, 5.2);
    camera.position.copy(baseCamPos);

    // Unified Atmospheric Particles (emerald & metallic gold motes floating in depth)
    const dustCount = 150;
    const dustPositions = new Float32Array(dustCount * 3);
    const dustColors = new Float32Array(dustCount * 3);
    const cGreen = new THREE.Color('#10B981');
    const cGold = new THREE.Color('#F59E0B');
    for (let i = 0; i < dustCount; i += 1) {
      dustPositions[i * 3] = (Math.random() - 0.5) * 12;
      dustPositions[i * 3 + 1] = (Math.random() - 0.5) * 8;
      dustPositions[i * 3 + 2] = -3.8 + Math.random() * 4.2;
      const c = i % 4 === 0 ? cGold : cGreen;
      dustColors[i * 3] = c.r;
      dustColors[i * 3 + 1] = c.g;
      dustColors[i * 3 + 2] = c.b;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPositions, 3));
    dustGeo.setAttribute('color', new THREE.BufferAttribute(dustColors, 3));
    const dustTex = createGlowSpriteTexture();
    const dustMat = new THREE.PointsMaterial({
      size: 0.085,
      map: dustTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.48,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const dustPoints = new THREE.Points(dustGeo, dustMat);
    scene.add(dustPoints);

    const faceVfx = new FaceVfxSystem(scene);
    const uvHalfMask = new UvHalfMaskSystem(scene);
    uvHalfMask.initEnvironment(renderer);
    uvMaskRef.current = uvHalfMask;
    const magic = new EldritchMagicSystem(scene);
    magicRef.current = magic;
    const screenOverlay = new ScreenVfxOverlay(scene);

    const applyQualityBudget = (scale: number) => {
      faceVfx.setQualityScale(scale);
      uvHalfMask.setQualityScale(scale);
      magic.setQualityScale(scale);
      dustGeo.setDrawRange(0, Math.max(48, Math.round(dustCount * scale)));
    };
    applyQualityBudget(qualityScale);

    const handleResize = () => {
      const nw = window.innerWidth;
      const nh = window.innerHeight;
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(currentDpr);
      renderer.setSize(nw, nh);
    };
    window.addEventListener('resize', handleResize);

    const updatePointer = (e: PointerEvent) => {
      cursorStateRef.current.nx = (e.clientX / window.innerWidth) * 2 - 1;
      cursorStateRef.current.ny = -((e.clientY / window.innerHeight) * 2 - 1);
      cursorStateRef.current.shiftDown = e.shiftKey;
    };

    const triggerUnifiedClash = (origin: THREE.Vector3, pan: number) => {
      magic.triggerIncursionClash(origin);
      uvHalfMask.triggerAstralEcho();
      flashImpulseRef.current = 1.0;
      soundEngine.playLightningCrack(1.6, pan);
      soundEngine.vibrate([45, 25, 65]);
    };

    const onPointerDown = (e: PointerEvent) => {
      soundEngine.unlock();
      if ((e.target as HTMLElement)?.closest('button, input, label, [data-ui-control="true"]')) return;
      updatePointer(e);

      if (e.button === 1) {
        cursorStateRef.current.clawDown = true;
      } else if (e.button === 2) {
        cursorStateRef.current.rightDown = true;
      } else {
        cursorStateRef.current.leftDown = true;
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (e.button === 1) {
        cursorStateRef.current.clawDown = false;
      } else if (e.button === 2) {
        cursorStateRef.current.rightDown = false;
      } else {
        cursorStateRef.current.leftDown = false;
      }
    };

    const onDoubleClick = (e: MouseEvent) => {
      if ((e.target as HTMLElement)?.closest('button, input, label, [data-ui-control="true"]')) return;
      if (cameraSourceRef.current !== 'cursor' || !vfxEnabledRef.current) return;
      const nx = (e.clientX / window.innerWidth) * 2 - 1;
      const ny = -((e.clientY / window.innerHeight) * 2 - 1);
      const vFov = THREE.MathUtils.degToRad(camera.fov);
      const spanY = 2 * Math.tan(vFov / 2) * baseCamPos.z;
      const spanX = spanY * camera.aspect;
      triggerUnifiedClash(new THREE.Vector3(nx * (spanX * 0.4), ny * (spanY * 0.4), 0.5), nx);
    };

    const onContextMenu = (e: MouseEvent) => {
      if (cameraSourceRef.current === 'cursor') {
        e.preventDefault();
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (cameraSourceRef.current === 'cursor') {
        cursorStateRef.current.timeTwist = THREE.MathUtils.clamp(
          cursorStateRef.current.timeTwist - e.deltaY * 0.002,
          -1.6,
          1.6
        );
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      cursorStateRef.current.shiftDown = e.shiftKey;
      if (e.code === 'Space' && cameraSourceRef.current === 'cursor' && vfxEnabledRef.current) {
        e.preventDefault();
        triggerUnifiedClash(new THREE.Vector3(0, 0, 0.5), 0);
      } else if (e.key === 'd' || e.key === 'D') {
        setDebugOpen((prev) => !prev);
      } else if (e.key === 'c' || e.key === 'C') {
        cursorStateRef.current.clawDown = !cursorStateRef.current.clawDown;
      } else if (e.key === 'o' || e.key === 'O') {
        manualOverdriveRef.current = !manualOverdriveRef.current;
      } else if (e.key === 's' || e.key === 'S') {
        cursorStateRef.current.shieldToggled = !cursorStateRef.current.shieldToggled;
      } else if (e.key === 'q' || e.key === 'Q') {
        cursorStateRef.current.timeTwist = Math.max(-1.6, cursorStateRef.current.timeTwist - 0.35);
      } else if (e.key === 'e' || e.key === 'E') {
        cursorStateRef.current.timeTwist = Math.min(1.6, cursorStateRef.current.timeTwist + 0.35);
      } else if (e.key === 'v' || e.key === 'V') {
        setVfxEnabled((prev) => !prev);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      cursorStateRef.current.shiftDown = e.shiftKey;
    };

    window.addEventListener('pointermove', updatePointer, { passive: true });
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('dblclick', onDoubleClick);
    window.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('wheel', onWheel, { passive: true });
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    let rafId = 0;
    let lastTime = performance.now();
    let lastHudSync = 0;
    let emaDt = 1 / 60;
    let prevFaceLock = false;
    let prevOverdrive = false;
    let prevHandLabel = 'STANDBY';
    let prevHandActive = false;
    let overdriveStrength = 0;
    let sovereignPower = 0;
    let lastReportedPower = -1;
    let pillarsSmooth = 0;

    // Reusable cursor-fallback vectors
    const cursorPos = new THREE.Vector3();
    const cursorPosMirror = new THREE.Vector3();
    const cursorQuat = new THREE.Quaternion();
    const cursorEuler = new THREE.Euler();
    const faceQuat = new THREE.Quaternion();
    const faceEuler = new THREE.Euler();
    const emptyHandA: HandMagicInput = {
      active: false,
      gesture: 'none',
      position: new THREE.Vector3(),
      quaternion: new THREE.Quaternion(),
    };
    const emptyHandB: HandMagicInput = {
      active: false,
      gesture: 'none',
      position: new THREE.Vector3(),
      quaternion: new THREE.Quaternion(),
    };

    const animate = (nowMs: number) => {
      const rawDt = Math.max(0.001, (nowMs - lastTime) / 1000);
      const dt = Math.min(0.05, rawDt);
      lastTime = nowMs;
      const timeSec = nowMs / 1000;

      // Adaptive Intel Iris iGPU frame-time governor
      emaDt = emaDt * 0.92 + Math.min(0.08, rawDt) * 0.08;
      if (nowMs - lastHudSync > 450) {
        if (emaDt > 0.025 && qualityScale > 0.52) {
          qualityScale = Math.max(0.52, qualityScale - 0.08);
          if (currentDpr > 1.0) {
            currentDpr = Math.max(1.0, currentDpr - 0.2);
            renderer.setPixelRatio(currentDpr);
            renderer.setSize(window.innerWidth, window.innerHeight);
          }
          applyQualityBudget(qualityScale);
        } else if (emaDt < 0.0185 && qualityScale < (isIntegratedGpu ? 0.9 : 1.0)) {
          qualityScale = Math.min(isIntegratedGpu ? 0.9 : 1.0, qualityScale + 0.05);
          applyQualityBudget(qualityScale);
        }
      }

      const vfxOn = vfxEnabledRef.current;
      const videoEl = videoRef.current!;
      const isAR = cameraSourceRef.current === 'ar';
      const hasVideoFrame = isAR && videoEl && videoEl.readyState >= 2;

      // Keep atmospheric dust subtle across AR & Cursor scenes
      dustPoints.visible = vfxOn;
      dustMat.opacity = hasVideoFrame ? 0.16 : 0.34;

      const vFov = THREE.MathUtils.degToRad(camera.fov);
      const spanY = 2 * Math.tan(vFov / 2) * baseCamPos.z;
      const spanX = spanY * camera.aspect;
      const videoAspect =
        hasVideoFrame && videoEl.videoWidth && videoEl.videoHeight
          ? videoEl.videoWidth / videoEl.videoHeight
          : 16 / 9;

      const audioSample = audioReactRef.current?.sample() || {
        bass: 0,
        beatHit: false,
        active: false,
      };
      if (audioSample.beatHit) {
        flashImpulseRef.current = Math.max(flashImpulseRef.current, 0.32);
      }
      flashImpulseRef.current = Math.max(0, flashImpulseRef.current - dt * 2.6);

      let faceDetected = false;
      let overdriveActive = manualOverdriveRef.current || (audioSample.active && audioSample.bass > 0.72);

      let faceState: FaceTrackingState = {
        detected: false,
        leftPupil: new THREE.Vector3(-0.36, 0.28, 0.15),
        rightPupil: new THREE.Vector3(0.36, 0.28, 0.15),
        leftTemple: new THREE.Vector3(-0.72, 0.36, 0.08),
        rightTemple: new THREE.Vector3(0.72, 0.36, 0.08),
        leftCheek: new THREE.Vector3(-0.75, -0.04, 0.1),
        rightCheek: new THREE.Vector3(0.75, -0.04, 0.1),
        scale: 1.0,
        quaternion: faceQuat.identity(),
        browFurrow: manualBrowRef.current,
        mouthOpen: manualMouthRef.current,
        overdrive: false,
        rawLandmarks: null,
      };

      const handInputs: [HandMagicInput, HandMagicInput] = [emptyHandA, emptyHandB];
      emptyHandA.active = false;
      emptyHandA.gesture = 'none';
      emptyHandB.active = false;
      emptyHandB.gesture = 'none';

      const tracker = (window as unknown as { __visionTracker?: VisionTracker }).__visionTracker;

      if (hasVideoFrame && tracker && tracker.isReady()) {
        const detection = tracker.detect(videoEl, nowMs, spanX, spanY, camera.aspect, false);
        faceState = detection.face;
        faceDetected = detection.face.detected;
        if (detection.face.overdrive) overdriveActive = true;
        handInputs[0] = detection.hands[0];
        handInputs[1] = detection.hands[1];
      } else if (!isAR) {
        const cs = cursorStateRef.current;
        const cx = cs.nx * 0.24;
        const cy = cs.ny * 0.16;
        const eyeSep = 0.36;
        faceEuler.set(-cs.ny * 0.22, cs.nx * 0.32, 0, 'YXZ');
        faceQuat.setFromEuler(faceEuler);

        const browVal = Math.max(manualBrowRef.current, overdriveActive ? 0.9 : 0);
        const mouthVal = Math.max(manualMouthRef.current, overdriveActive ? 0.9 : 0);

        faceState.detected = true;
        faceState.leftPupil.set(cx - eyeSep, cy + 0.32, 0.15);
        faceState.rightPupil.set(cx + eyeSep, cy + 0.32, 0.15);
        faceState.leftTemple.set(cx - 0.72, cy + 0.38, 0.08);
        faceState.rightTemple.set(cx + 0.72, cy + 0.38, 0.08);
        faceState.leftCheek.set(cx - 0.74, cy + 0.02, 0.1);
        faceState.rightCheek.set(cx + 0.74, cy + 0.02, 0.1);
        faceState.scale = 1.0;
        faceState.quaternion = faceQuat;
        faceState.browFurrow = browVal;
        faceState.mouthOpen = mouthVal;
        faceState.overdrive = overdriveActive || (browVal > 0.4 && mouthVal > 0.35);
        if (faceState.overdrive) overdriveActive = true;

        cursorPos.set(cs.nx * (spanX * 0.4), cs.ny * (spanY * 0.4), 0.55);
        cursorEuler.set(-cs.ny * 0.35, cs.nx * 0.45, 0);
        cursorQuat.setFromEuler(cursorEuler);

        if (cs.clawDown) {
          emptyHandA.active = true;
          emptyHandA.gesture = 'claw';
          emptyHandA.position.copy(cursorPos);
          emptyHandA.quaternion.copy(cursorQuat);
          if (cs.shiftDown) {
            cursorPosMirror.set(-cursorPos.x, cursorPos.y, 0.55);
            emptyHandB.active = true;
            emptyHandB.gesture = 'claw';
            emptyHandB.position.copy(cursorPosMirror);
            emptyHandB.quaternion.copy(cursorQuat);
          }
        } else if (cs.leftDown) {
          emptyHandA.active = true;
          emptyHandA.gesture = 'closed_fist';
          emptyHandA.position.copy(cursorPos);
          emptyHandA.quaternion.copy(cursorQuat);
          if (cs.shiftDown) {
            cursorPosMirror.set(-cursorPos.x, cursorPos.y, 0.55);
            emptyHandB.active = true;
            emptyHandB.gesture = 'closed_fist';
            emptyHandB.position.copy(cursorPosMirror);
            emptyHandB.quaternion.copy(cursorQuat);
          }
        } else if (cs.rightDown || cs.shieldToggled) {
          emptyHandA.active = true;
          emptyHandA.gesture = 'open_palm';
          emptyHandA.position.copy(cursorPos);
          emptyHandA.quaternion.copy(cursorQuat);
          emptyHandA.palmRoll = cs.timeTwist;
        }
      }

      if (faceDetected !== prevFaceLock) {
        prevFaceLock = faceDetected;
        setFaceLock(faceDetected);
        if (faceDetected) soundEngine.playFaceLock();
      }
      if (overdriveActive !== prevOverdrive) {
        prevOverdrive = overdriveActive;
        if (overdriveActive) soundEngine.playOverdrivePulse();
      }

      const audioOverdriveBoost = audioSample.active ? audioSample.bass * 0.75 : 0;
      const targetOverdrive = overdriveActive ? 1 : Math.max(audioOverdriveBoost, faceState.mouthOpen * 0.35);
      overdriveStrength += (targetOverdrive - overdriveStrength) * Math.min(1, dt * 8);
      soundEngine.setOverdrivePitch(overdriveStrength);

      // Update Hand Magic (Mandala, Fist Lightning, Claw Core, Dual Plasma, Hands Together Clash)
      const activeHands: [HandMagicInput, HandMagicInput] = vfxOn
        ? handInputs
        : [emptyHandA, emptyHandB];
      if (!vfxOn) {
        emptyHandA.active = false;
        emptyHandB.active = false;
      }

      const magicState = magic.update(
        activeHands,
        timeSec,
        dt,
        audioSample.active ? audioSample.bass : 0
      );

      if (vfxOn) {
        if (magicState.lightningActive) {
          soundEngine.playLightningCrack(magicState.clawActive ? 1.25 : 1.0, magicState.dominantPan);
        }
        if (magicState.shieldActive) {
          soundEngine.playShieldHum(magicState.dominantPan);
        }
        if (magicState.riftSpawned) {
          soundEngine.playShieldHum(magicState.dominantPan);
          soundEngine.vibrate(25);
        }
        if (magicState.clashTriggered) {
          soundEngine.playLightningCrack(1.6, 0);
          soundEngine.vibrate([45, 25, 65]);
          uvHalfMask.triggerAstralEcho();
          flashImpulseRef.current = 1.0;
        }
      }

      // Sovereign Power Meter (unified meter reacting to Overdrive, expressions, claw/lightning/dual hands)
      const activeHandCount = (handInputs[0].active ? 1 : 0) + (handInputs[1].active ? 1 : 0);
      const anyActiveHand = activeHandCount > 0;
      const expressionChargeRate =
        (overdriveActive ? 0.28 : 0) +
        (magicState.clawActive ? 0.16 : magicState.lightningActive ? 0.13 : magicState.shieldActive ? 0.08 : 0) +
        (magicState.twoHandsActive ? 0.14 : 0) +
        faceState.mouthOpen * 0.1 +
        faceState.browFurrow * 0.06;

      if (vfxOn && expressionChargeRate > 0.05) {
        sovereignPower = Math.min(1.0, sovereignPower + dt * expressionChargeRate);
        if (sovereignPower >= 0.995 && (overdriveActive || magicState.twoHandsActive)) {
          sovereignPower = 0.35;
          triggerUnifiedClash(new THREE.Vector3(0, 0, 0.45), 0);
        }
      } else {
        sovereignPower = Math.max(0, sovereignPower - dt * 0.16);
      }

      const roundedPower = Math.round(sovereignPower * 100);
      if (roundedPower !== lastReportedPower && Math.abs(roundedPower - lastReportedPower) >= 2) {
        lastReportedPower = roundedPower;
        setPowerPct(roundedPower);
      }

      if (anyActiveHand !== prevHandActive || magicState.activeGestureLabel !== prevHandLabel) {
        prevHandActive = anyActiveHand;
        prevHandLabel = magicState.activeGestureLabel;
        setHandActive(anyActiveHand);
        setHandStateLabel(magicState.activeGestureLabel);
      }

      const targetPillars =
        vfxOn && (flashImpulseRef.current > 0.15 || (overdriveActive && sovereignPower > 0.82)) ? 0.48 : 0;
      pillarsSmooth += (targetPillars - pillarsSmooth) * Math.min(1, dt * 5.0);

      // Integrated Face Transformation (Always active when face detected & VFX enabled)
      const showUvMask = vfxOn && isAR && faceDetected;
      uvHalfMask.update(
        faceState.rawLandmarks,
        videoAspect,
        camera.aspect,
        spanX,
        spanY,
        showUvMask,
        'half',
        magicState.dominantHandPos,
        magicState.clawActive ? 2.4 : magicState.lightningActive ? 1.85 : magicState.shieldActive ? 0.95 : 0.15,
        overdriveStrength,
        faceState.mouthOpen,
        timeSec,
        dt
      );

      const showFaceVfx = vfxOn && (!isAR || faceDetected);
      faceVfx.update(
        faceState,
        overdriveStrength,
        magicState.leftFaceRim,
        magicState.rightFaceRim,
        timeSec,
        dt * magicState.timeScale,
        showFaceVfx,
        false,
        showUvMask ? uvHalfMask.getAssemblyProgress() : 1.0
      );

      // Clean dark screen edges during normal play; trigger fractures ONLY on powerful clash / peak Overdrive events
      const eventCrackIntensity =
        flashImpulseRef.current > 0.04
          ? Math.min(1.0, flashImpulseRef.current * 1.1)
          : overdriveActive && sovereignPower > 0.72
          ? (sovereignPower - 0.72) * 2.2
          : 0;
      screenOverlay.update(
        camera,
        timeSec,
        vfxOn ? eventCrackIntensity : 0,
        vfxOn ? pillarsSmooth : 0,
        vfxOn ? flashImpulseRef.current : 0,
        vfxOn ? flashImpulseRef.current * 0.7 : 0
      );

      if (dustPoints.visible) {
        const activeDust = Math.max(48, Math.round(dustCount * qualityScale));
        const arr = dustGeo.attributes.position.array as Float32Array;
        const dDt = dt * magicState.timeScale;
        for (let i = 0; i < activeDust; i += 1) {
          const idx = i * 3;
          arr[idx + 1] += dDt * 0.16;
          if (arr[idx + 1] > 4) arr[idx + 1] = -4;
          if (arr[idx + 1] < -4) arr[idx + 1] = 4;
        }
        dustGeo.attributes.position.needsUpdate = true;
      }

      // Camera Shake & Bass Depth Pulse
      const shakeAmt = vfxOn
        ? overdriveStrength * 0.025 + magicState.shockStrength + flashImpulseRef.current * 0.035
        : 0;
      const bassZoom = audioSample.active ? audioSample.bass * 0.14 : 0;
      if (shakeAmt > 0.001) {
        camera.position.set(
          baseCamPos.x + (Math.random() - 0.5) * shakeAmt,
          baseCamPos.y + (Math.random() - 0.5) * shakeAmt,
          baseCamPos.z - bassZoom
        );
      } else {
        targetCamPos.set(baseCamPos.x, baseCamPos.y, baseCamPos.z - bassZoom);
        camera.position.lerp(targetCamPos, Math.min(1, dt * 10));
      }

      // Update Developer Debug Telemetry at ~2 Hz
      if (nowMs - lastHudSync > 450) {
        lastHudSync = nowMs;
        setDebugInfo({
          fps: Math.round(1 / Math.max(0.001, emaDt)),
          gpuName,
          qualityPct: Math.round(qualityScale * 100),
          statusNote: statusNoteRef.current,
          browPct: Math.round(faceState.browFurrow * 100),
          mouthPct: Math.round(faceState.mouthOpen * 100),
          overdrive: overdriveActive,
          handCount: activeHandCount,
          gesture: magicState.activeGestureLabel,
        });
      }

      renderer.render(scene, camera);
      rafId = requestAnimationFrame(animate);
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('pointermove', updatePointer);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('dblclick', onDoubleClick);
      window.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);

      screenOverlay.dispose();
      uvHalfMask.dispose();
      faceVfx.dispose();
      magic.dispose();
      dustGeo.dispose();
      dustMat.dispose();
      dustTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      rendererRef.current = null;
      magicRef.current = null;
      uvMaskRef.current = null;
    };
  }, []);

  const handleToggleCameraSource = () => {
    soundEngine.unlock();
    soundEngine.playFaceLock();
    setCameraSource((prev) => (prev === 'ar' ? 'cursor' : 'ar'));
  };

  const handleToggleMute = () => {
    const next = !muted;
    setMuted(next);
    soundEngine.setMuted(next);
  };

  const handleToggleVfx = () => {
    soundEngine.unlock();
    setVfxEnabled((prev) => !prev);
  };

  const handleToggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore on unsupported browsers
    }
  };

  const getCompositeInput = () => ({
    glCanvas: rendererRef.current!.domElement,
    videoEl: videoRef.current,
    useVideoBackdrop: cameraSourceRef.current === 'ar',
  });

  const handleCaptureSnapshot = () => {
    const renderer = rendererRef.current;
    if (!renderer) return;

    soundEngine.unlock();
    soundEngine.playFaceLock();

    const glCanvas = renderer.domElement;
    const outCanvas = document.createElement('canvas');
    outCanvas.width = glCanvas.width;
    outCanvas.height = glCanvas.height;
    const ctx = outCanvas.getContext('2d');
    if (ctx) {
      drawCompositeFrame(ctx, outCanvas.width, outCanvas.height, getCompositeInput());
    }

    const dataUrl = ctx ? outCanvas.toDataURL('image/png') : glCanvas.toDataURL('image/png');
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = `DOOMSDAY-SOVEREIGN-VFX-${Date.now()}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    setSnapshotSaved(true);
    setTimeout(() => setSnapshotSaved(false), 2200);
  };

  // Developer Panel Helpers
  const handleDevClash = () => {
    soundEngine.unlock();
    magicRef.current?.triggerIncursionClash(new THREE.Vector3(0, 0, 0.5));
    uvMaskRef.current?.triggerAstralEcho();
    flashImpulseRef.current = 1.0;
    soundEngine.playLightningCrack(1.6, 0);
  };

  const handleDevToggleRecord = () => {
    const recorder = recorderRef.current;
    if (!recorder || !rendererRef.current) return;
    if (recorder.isRecording()) {
      recorder.stop();
      setRecording(false);
      return;
    }
    const started = recorder.start(
      getCompositeInput,
      [soundEngine.getMediaStream(), audioReactRef.current?.getTrackStream() || null],
      (blob, ext) => {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `DOOMSDAY-REEL-${Date.now()}.${ext}`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        setTimeout(() => URL.revokeObjectURL(url), 1500);
      }
    );
    if (started) setRecording(true);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !audioReactRef.current) return;
    setTrackLabel(audioReactRef.current.loadAudioFile(file));
    setMicActive(false);
  };

  const handleToggleMic = async () => {
    if (!audioReactRef.current) return;
    const active = await audioReactRef.current.toggleMic();
    setMicActive(active);
    if (active) setTrackLabel('');
  };

  const showDomVideo = cameraSource === 'ar' && hasLiveVideo;

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-[#040608]">
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*"
        onChange={handleFileChange}
        className="hidden"
      />

      {/* Neutral Deep Obsidian Studio Backdrop (no heavy green cast) */}
      <div
        className="fixed inset-0 pointer-events-none"
        style={{
          background:
            'radial-gradient(circle at 50% 42%, rgba(22, 27, 34, 0.42) 0%, rgba(7, 9, 12, 0.94) 68%, #020305 100%)',
        }}
        aria-hidden="true"
      />

      {/* Central Cinema-Graded Mirrored AR Camera (natural filmic contrast, zero green wash) */}
      <video
        ref={videoRef}
        playsInline
        muted
        className={`fixed inset-0 w-full h-full object-cover transition-opacity duration-300 ${
          showDomVideo ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
        style={{
          transform: 'scaleX(-1)',
          filter: 'contrast(1.1) brightness(0.86) saturate(0.92)',
        }}
      />

      {showDomVideo && (
        <div
          className="fixed inset-0 pointer-events-none"
          style={{
            background:
              'radial-gradient(circle at 50% 45%, rgba(0,0,0,0) 38%, rgba(4,6,8,0.38) 74%, rgba(2,3,5,0.82) 100%)',
          }}
          aria-hidden="true"
        />
      )}

      {/* Transparent Three.js WebGL VFX Canvas */}
      <div ref={mountRef} className="fixed inset-0 w-full h-full pointer-events-none" />

      {/* Minimal Cinematic HUD */}
      <div className="pointer-events-none fixed inset-0 z-10 flex flex-col justify-between p-3 sm:p-5">
        {/* Top Row: Branding + Tracking Indicators & Power Meter + Utility Controls */}
        <div className="flex flex-wrap items-start justify-between gap-2.5">
          {/* Top-Left: Small Branding + Face/Hand Indicators + Sovereign Power Meter */}
          <div className="pointer-events-auto hud-glass rounded-xl px-3.5 py-2.5 min-w-[210px] space-y-1.5">
            <div className="font-display text-[11px] font-bold tracking-[0.18em] text-amber-300/95">
              DOOMSDAY: SOVEREIGN VFX
            </div>

            <div className="flex items-center gap-3 text-[10px] font-mono-tech tracking-wider uppercase">
              <span className="flex items-center gap-1.5 text-slate-300">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    faceLock
                      ? 'bg-emerald-400 shadow-[0_0_8px_#10B981]'
                      : cameraSource === 'cursor'
                      ? 'bg-amber-400'
                      : 'bg-slate-500'
                  }`}
                />
                FACE:{' '}
                <strong className={faceLock ? 'text-emerald-300' : 'text-amber-300'}>
                  {cameraSource === 'ar' ? (faceLock ? 'LOCKED' : 'SCANNING') : 'CURSOR'}
                </strong>
              </span>

              <span className="flex items-center gap-1.5 text-slate-300">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    handActive ? 'bg-emerald-400 shadow-[0_0_8px_#10B981]' : 'bg-slate-600'
                  }`}
                />
                HANDS:{' '}
                <strong className={handActive ? 'text-emerald-300' : 'text-slate-400'}>
                  {handStateLabel}
                </strong>
              </span>
            </div>

            {/* Sovereign Power Meter */}
            <div className="pt-0.5">
              <div className="flex justify-between text-[9px] font-mono-tech tracking-wider text-slate-400 mb-0.5">
                <span>SOVEREIGN POWER</span>
                <span className="text-emerald-300">{powerPct}%</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-black/75 overflow-hidden border border-white/5">
                <div
                  className="h-full bg-gradient-to-r from-emerald-500 via-emerald-400 to-amber-400 transition-all duration-100"
                  style={{ width: `${powerPct}%` }}
                />
              </div>
            </div>
          </div>

          {/* Top-Right: Minimal Action Controls (Camera, Sound, VFX, Snapshot, Fullscreen, Dev) */}
          <div className="pointer-events-auto flex flex-wrap items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={handleToggleCameraSource}
              className={`hud-glass rounded-xl px-3 py-1.5 text-[10.5px] font-mono-tech tracking-wider transition-all cursor-pointer ${
                cameraSource === 'ar'
                  ? 'text-emerald-200 border-emerald-400/45'
                  : 'text-amber-200 border-amber-400/45'
              }`}
              title="Switch between Live AR Camera and Cursor VFX Fallback"
            >
              {cameraSource === 'ar' ? '📷 CAMERA' : '🖱️ CURSOR'}
            </button>

            <button
              type="button"
              onClick={handleToggleMute}
              aria-label={muted ? 'Unmute sound' : 'Mute sound'}
              className="hud-glass rounded-xl px-2.5 py-1.5 text-[10.5px] font-mono-tech tracking-wider text-slate-200 hover:text-emerald-300 transition-colors cursor-pointer"
            >
              {muted ? '🔇 MUTED' : '🔊 SOUND'}
            </button>

            <button
              type="button"
              onClick={handleToggleVfx}
              className={`hud-glass rounded-xl px-2.5 py-1.5 text-[10.5px] font-mono-tech tracking-wider transition-colors cursor-pointer ${
                vfxEnabled ? 'text-emerald-300 border-emerald-400/45' : 'text-slate-400'
              }`}
            >
              {vfxEnabled ? '⚡ VFX ON' : 'VFX OFF'}
            </button>

            <button
              type="button"
              onClick={handleCaptureSnapshot}
              className="hud-glass hover:hud-pill-active rounded-xl px-3 py-1.5 text-[10.5px] font-mono-tech tracking-wider text-slate-100 transition-all active:scale-95 cursor-pointer"
            >
              {snapshotSaved ? '✓ SAVED' : '📸 SNAPSHOT'}
            </button>

            <button
              type="button"
              onClick={handleToggleFullscreen}
              aria-label="Toggle fullscreen"
              className="hud-glass rounded-xl px-2.5 py-1.5 text-[10.5px] font-mono-tech tracking-wider text-slate-200 hover:text-amber-300 transition-colors cursor-pointer"
            >
              {isFullscreen ? '⛶ EXIT' : '⛶ FULL'}
            </button>

            <button
              type="button"
              onClick={() => setDebugOpen((prev) => !prev)}
              aria-label="Toggle developer debug panel"
              title="Developer Debug Panel [D]"
              className={`hud-glass rounded-xl px-2 py-1.5 text-[10px] font-mono-tech transition-colors cursor-pointer ${
                debugOpen ? 'text-amber-300 border-amber-400/50' : 'text-slate-500 hover:text-slate-300'
              }`}
            >
              ⚙
            </button>
          </div>
        </div>

        {/* Bottom Subtle Hint (Only shown in Cursor Fallback or when Dev Panel is open) */}
        <div className="flex flex-col items-center gap-2">
          {debugOpen && (
            <div
              data-ui-control="true"
              className="pointer-events-auto hud-glass rounded-xl p-3 max-w-md w-full text-[10px] font-mono-tech text-slate-300 space-y-2 border border-amber-400/25"
            >
              <div className="flex justify-between items-center text-amber-300 font-semibold">
                <span>DEVELOPER DEBUG PANEL [D]</span>
                <span className="text-emerald-300">
                  {debugInfo.fps} FPS • {debugInfo.qualityPct}% BUDGET
                </span>
              </div>
              <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[9.5px] text-slate-400">
                <span className="truncate col-span-2">GPU: {debugInfo.gpuName}</span>
                <span>STATUS: {debugInfo.statusNote}</span>
                <span>GESTURE: {debugInfo.gesture} ({debugInfo.handCount})</span>
                <span>BROW FURROW: {debugInfo.browPct}%</span>
                <span>MOUTH SURGE: {debugInfo.mouthPct}%</span>
              </div>
              <div className="flex flex-wrap gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    manualOverdriveRef.current = !manualOverdriveRef.current;
                  }}
                  className="px-2 py-1 rounded bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 cursor-pointer"
                >
                  Overdrive [O]
                </button>
                <button
                  type="button"
                  onClick={() => {
                    manualBrowRef.current = manualBrowRef.current > 0 ? 0 : 0.9;
                  }}
                  className="px-2 py-1 rounded bg-emerald-500/15 border border-emerald-400/30 text-slate-200 cursor-pointer"
                >
                  Brow Eye
                </button>
                <button
                  type="button"
                  onClick={() => {
                    manualMouthRef.current = manualMouthRef.current > 0 ? 0 : 0.9;
                  }}
                  className="px-2 py-1 rounded bg-emerald-500/15 border border-emerald-400/30 text-slate-200 cursor-pointer"
                >
                  Mouth Surge
                </button>
                <button
                  type="button"
                  onClick={handleDevClash}
                  className="px-2 py-1 rounded bg-amber-500/20 border border-amber-400/40 text-amber-200 cursor-pointer"
                >
                  Clash Flash
                </button>
                <button
                  type="button"
                  onClick={handleDevToggleRecord}
                  className="px-2 py-1 rounded bg-white/10 border border-white/20 text-slate-200 cursor-pointer"
                >
                  {recording ? 'Stop Rec' : 'Dev Rec'}
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-2 py-1 rounded bg-white/10 border border-white/20 text-slate-200 cursor-pointer"
                >
                  {trackLabel ? `🎵 ${trackLabel}` : 'Audio Track'}
                </button>
                <button
                  type="button"
                  onClick={handleToggleMic}
                  className="px-2 py-1 rounded bg-white/10 border border-white/20 text-slate-200 cursor-pointer"
                >
                  {micActive ? 'Mic Live' : 'Mic React'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next = !devWireframe;
                    setDevWireframe(next);
                    uvMaskRef.current?.setDebugWireframe(next);
                  }}
                  className="px-2 py-1 rounded bg-white/10 border border-white/20 text-slate-200 cursor-pointer"
                >
                  {devWireframe ? 'Mesh Solid' : 'Mesh Wire'}
                </button>
              </div>
            </div>
          )}

          {cameraSource === 'cursor' && (
            <div className="hud-glass rounded-full px-3.5 py-1 text-[9.5px] font-mono-tech tracking-wider text-slate-300/90 text-center">
              L-CLICK: LIGHTNING (+SHIFT: DUAL PLASMA) • [C]/M-CLICK: CLAW • R-CLICK/[S]: MANDALA • DBL-CLICK/[SPACE]: CLASH FLASH
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
