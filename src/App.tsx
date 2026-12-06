import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';

import { BackdropTheme, BackgroundSegmenterCompositor } from './three/backgroundSegmenter';
import { EldritchMagicSystem, HandMagicInput } from './three/eldritchMagic';
import { FaceVfxSystem } from './three/faceVfx';
import { createGlowSpriteTexture } from './three/proceduralTextures';
import { ScreenVfxOverlay } from './three/screenVfx';
import { MaskStyle, UvHalfMaskSystem } from './three/uvHalfMask';
import { FaceTrackingState, VisionTracker } from './three/visionTracker';
import { AudioReactiveEngine } from './utils/audioAnalyzer';
import { drawCompositeFrame, ReelRecorder } from './utils/reelRecorder';
import { soundEngine } from './utils/soundEngine';

type Mode = 'ar' | 'cursor';
type VfxPreset = 'pure' | 'half' | 'full' | 'variant_split';

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const battleworldImgRef = useRef<HTMLImageElement | null>(null);
  const doomstadtImgRef = useRef<HTMLImageElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const magicRef = useRef<EldritchMagicSystem | null>(null);
  const uvMaskRef = useRef<UvHalfMaskSystem | null>(null);
  const recorderRef = useRef<ReelRecorder | null>(null);
  const audioReactRef = useRef<AudioReactiveEngine | null>(null);

  const [mode, setMode] = useState<Mode>('ar');
  const [vfxPreset, setVfxPreset] = useState<VfxPreset>('pure');
  const [backdrop, setBackdrop] = useState<BackdropTheme>('room');
  const [hasLiveVideo, setHasLiveVideo] = useState(false);
  const [faceLock, setFaceLock] = useState(false);
  const [overdrive, setOverdrive] = useState(false);
  const [chargePct, setChargePct] = useState(0);
  const [muted, setMuted] = useState(false);
  const [micActive, setMicActive] = useState(false);
  const [trackLabel, setTrackLabel] = useState('');
  const [hideHud, setHideHud] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordSecs, setRecordSecs] = useState(0);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [directorActive, setDirectorActive] = useState(false);
  const [watermark, setWatermark] = useState('@SOVEREIGN_616');
  const [statusNote, setStatusNote] = useState('INITIALIZING OPTICS');
  const [snapshotSaved, setSnapshotSaved] = useState(false);

  const modeRef = useRef<Mode>('ar');
  const vfxPresetRef = useRef<VfxPreset>('pure');
  const backdropRef = useRef<BackdropTheme>('room');
  const watermarkRef = useRef('@SOVEREIGN_616');
  const manualOverdriveRef = useRef(false);
  const pillarsToggleRef = useRef(false);
  const beatChromaticRef = useRef(0);

  const cursorStateRef = useRef({
    nx: 0,
    ny: 0,
    leftDown: false,
    rightDown: false,
    shiftDown: false,
    shieldToggled: false,
    timeTwist: 0,
  });

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  useEffect(() => {
    vfxPresetRef.current = vfxPreset;
  }, [vfxPreset]);

  useEffect(() => {
    backdropRef.current = backdrop;
  }, [backdrop]);

  useEffect(() => {
    watermarkRef.current = watermark;
  }, [watermark]);

  useEffect(() => {
    const bw = new Image();
    bw.src = '/incursion-bg.png';
    battleworldImgRef.current = bw;

    const ds = new Image();
    ds.src = '/doomstadt-bg.png';
    doomstadtImgRef.current = ds;

    recorderRef.current = new ReelRecorder();
    const analyzer = new AudioReactiveEngine();
    audioReactRef.current = analyzer;

    return () => {
      analyzer.dispose();
    };
  }, []);

  useEffect(() => {
    if (!recording) {
      setRecordSecs(0);
      return undefined;
    }
    const id = window.setInterval(() => {
      setRecordSecs((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [recording]);

  // Camera + MediaPipe lifecycle
  useEffect(() => {
    let activeStream: MediaStream | null = null;
    let cancelled = false;
    const tracker = new VisionTracker();
    (window as unknown as { __visionTracker?: VisionTracker }).__visionTracker = tracker;

    const startAR = async () => {
      if (mode !== 'ar') {
        setHasLiveVideo(false);
        setFaceLock(false);
        setStatusNote('CURSOR VFX ACTIVE');
        return;
      }

      setStatusNote('REQUESTING CAMERA');
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        if (!cancelled) {
          setMode('cursor');
          setHasLiveVideo(false);
          setStatusNote('CURSOR VFX AUTO-ACTIVE');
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
        setStatusNote('LOADING NEURAL MODELS');
        await tracker.init();
        if (!cancelled) {
          setStatusNote('AR VFX LIVE');
        }
      } catch {
        if (!cancelled) {
          setHasLiveVideo(false);
          setMode('cursor');
          setStatusNote('CURSOR VFX AUTO-ACTIVE');
        }
      }
    };

    startAR();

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
  }, [mode]);

  // Transparent Three.js WebGL VFX Renderer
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
    const w = window.innerWidth;
    const h = window.innerHeight;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h);
    renderer.setClearColor(0x000000, 0);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, w / h, 0.1, 100);
    const baseCamPos = new THREE.Vector3(0, 0, 5.2);
    camera.position.copy(baseCamPos);

    const dustCount = 160;
    const dustPositions = new Float32Array(dustCount * 3);
    const dustColors = new Float32Array(dustCount * 3);
    const cGreen = new THREE.Color('#10B981');
    const cGold = new THREE.Color('#F59E0B');
    for (let i = 0; i < dustCount; i += 1) {
      dustPositions[i * 3] = (Math.random() - 0.5) * 12;
      dustPositions[i * 3 + 1] = (Math.random() - 0.5) * 8;
      dustPositions[i * 3 + 2] = -4 + Math.random() * 4;
      const c = i % 5 === 0 ? cGold : cGreen;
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
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const dustPoints = new THREE.Points(dustGeo, dustMat);
    scene.add(dustPoints);

    const faceVfx = new FaceVfxSystem(scene);
    const uvHalfMask = new UvHalfMaskSystem(scene);
    uvMaskRef.current = uvHalfMask;
    const magic = new EldritchMagicSystem(scene);
    magicRef.current = magic;
    const bgSegmenter = new BackgroundSegmenterCompositor(scene, videoRef.current!);
    const screenOverlay = new ScreenVfxOverlay(scene);

    const handleResize = () => {
      const nw = window.innerWidth;
      const nh = window.innerHeight;
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
      renderer.setSize(nw, nh);
    };
    window.addEventListener('resize', handleResize);

    const updatePointer = (e: PointerEvent) => {
      cursorStateRef.current.nx = (e.clientX / window.innerWidth) * 2 - 1;
      cursorStateRef.current.ny = -((e.clientY / window.innerHeight) * 2 - 1);
      cursorStateRef.current.shiftDown = e.shiftKey;
    };

    const onPointerDown = (e: PointerEvent) => {
      soundEngine.unlock();
      if ((e.target as HTMLElement)?.closest('button, input, label')) return;
      updatePointer(e);

      if (e.altKey && modeRef.current === 'cursor') {
        const vFov = THREE.MathUtils.degToRad(camera.fov);
        const spanY = 2 * Math.tan(vFov / 2) * baseCamPos.z;
        const spanX = spanY * camera.aspect;
        magic.spawnFloatingRift(
          new THREE.Vector3(
            cursorStateRef.current.nx * (spanX * 0.4),
            cursorStateRef.current.ny * (spanY * 0.4),
            0.5
          )
        );
        soundEngine.playShieldHum(cursorStateRef.current.nx);
        return;
      }

      if (e.button === 2) {
        cursorStateRef.current.rightDown = true;
      } else {
        cursorStateRef.current.leftDown = true;
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (e.button === 2) {
        cursorStateRef.current.rightDown = false;
      } else {
        cursorStateRef.current.leftDown = false;
      }
    };

    const onDoubleClick = (e: MouseEvent) => {
      if ((e.target as HTMLElement)?.closest('button, input, label')) return;
      if (modeRef.current !== 'cursor') return;
      const nx = (e.clientX / window.innerWidth) * 2 - 1;
      const ny = -((e.clientY / window.innerHeight) * 2 - 1);
      const vFov = THREE.MathUtils.degToRad(camera.fov);
      const spanY = 2 * Math.tan(vFov / 2) * baseCamPos.z;
      const spanX = spanY * camera.aspect;
      magic.triggerIncursionClash(new THREE.Vector3(nx * (spanX * 0.4), ny * (spanY * 0.4), 0.5));
      uvHalfMask.triggerAstralEcho();
      beatChromaticRef.current = 1.0;
      soundEngine.playLightningCrack(1.5, nx);
      soundEngine.vibrate([40, 20, 60]);
    };

    const onContextMenu = (e: MouseEvent) => {
      if (modeRef.current === 'cursor') {
        e.preventDefault();
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (modeRef.current === 'cursor') {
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
      if (e.code === 'Space' && modeRef.current === 'cursor') {
        magic.triggerIncursionClash(new THREE.Vector3(0, 0, 0.5));
        uvHalfMask.triggerAstralEcho();
        beatChromaticRef.current = 1.0;
        soundEngine.playLightningCrack(1.5, 0);
        soundEngine.vibrate([40, 20, 60]);
      } else if (e.key === 'o' || e.key === 'O') {
        manualOverdriveRef.current = !manualOverdriveRef.current;
      } else if (e.key === 's' || e.key === 'S') {
        cursorStateRef.current.shieldToggled = !cursorStateRef.current.shieldToggled;
      } else if (e.key === 'l' || e.key === 'L') {
        pillarsToggleRef.current = !pillarsToggleRef.current;
      } else if (e.key === 'q' || e.key === 'Q') {
        cursorStateRef.current.timeTwist = Math.max(-1.6, cursorStateRef.current.timeTwist - 0.35);
      } else if (e.key === 'e' || e.key === 'E') {
        cursorStateRef.current.timeTwist = Math.min(1.6, cursorStateRef.current.timeTwist + 0.35);
      } else if ((e.key === 'p' || e.key === 'P') && modeRef.current === 'cursor') {
        const vFov = THREE.MathUtils.degToRad(camera.fov);
        const spanY = 2 * Math.tan(vFov / 2) * baseCamPos.z;
        const spanX = spanY * camera.aspect;
        magic.spawnFloatingRift(
          new THREE.Vector3(
            cursorStateRef.current.nx * (spanX * 0.4),
            cursorStateRef.current.ny * (spanY * 0.4),
            0.5
          )
        );
        soundEngine.playShieldHum(cursorStateRef.current.nx);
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
    let prevFaceLock = false;
    let prevOverdrive = false;
    let overdriveStrength = 0;
    let incursionCharge = 0;
    let lastReportedCharge = -1;
    let pillarsSmooth = 0;

    const animate = (nowMs: number) => {
      const dt = Math.min(0.05, (nowMs - lastTime) / 1000);
      lastTime = nowMs;
      const timeSec = nowMs / 1000;

      const videoEl = videoRef.current!;
      const isAR = modeRef.current === 'ar';
      const curPreset = vfxPresetRef.current;
      const curBackdrop = backdropRef.current;
      const hasVideoFrame = isAR && videoEl && videoEl.readyState >= 2;
      const useSegBg = hasVideoFrame && curBackdrop !== 'room';

      dustPoints.visible = !hasVideoFrame || useSegBg;

      const vFov = THREE.MathUtils.degToRad(camera.fov);
      const spanY = 2 * Math.tan(vFov / 2) * baseCamPos.z;
      const spanX = spanY * camera.aspect;
      const videoAspect =
        hasVideoFrame && videoEl.videoWidth && videoEl.videoHeight
          ? videoEl.videoWidth / videoEl.videoHeight
          : 16 / 9;

      // Sample Music / Mic Audio Reactivity
      const audioSample = audioReactRef.current?.sample() || {
        bass: 0,
        beatHit: false,
        active: false,
      };
      if (audioSample.beatHit) {
        beatChromaticRef.current = Math.max(beatChromaticRef.current, 0.85);
      }
      beatChromaticRef.current = Math.max(0, beatChromaticRef.current - dt * 2.8);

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
        quaternion: new THREE.Quaternion(),
        overdrive: false,
        rawLandmarks: null,
      };

      const handInputs: [HandMagicInput, HandMagicInput] = [
        { active: false, gesture: 'none', position: new THREE.Vector3(), quaternion: new THREE.Quaternion() },
        { active: false, gesture: 'none', position: new THREE.Vector3(), quaternion: new THREE.Quaternion() },
      ];

      let segData: { data: Float32Array; width: number; height: number } | null = null;
      const tracker = (window as unknown as { __visionTracker?: VisionTracker }).__visionTracker;

      if (hasVideoFrame && tracker && tracker.isReady()) {
        const detection = tracker.detect(
          videoEl,
          nowMs,
          spanX,
          spanY,
          camera.aspect,
          useSegBg
        );
        faceState = detection.face;
        faceDetected = detection.face.detected;
        if (detection.face.overdrive) overdriveActive = true;
        handInputs[0] = detection.hands[0];
        handInputs[1] = detection.hands[1];
        segData = detection.segmentation;
      } else {
        const cs = cursorStateRef.current;
        const cx = cs.nx * 0.25;
        const cy = cs.ny * 0.16;
        const eyeSep = 0.36;
        const quat = new THREE.Quaternion().setFromEuler(
          new THREE.Euler(-cs.ny * 0.22, cs.nx * 0.32, 0, 'YXZ')
        );
        faceState = {
          detected: true,
          leftPupil: new THREE.Vector3(cx - eyeSep, cy + 0.32, 0.15),
          rightPupil: new THREE.Vector3(cx + eyeSep, cy + 0.32, 0.15),
          leftTemple: new THREE.Vector3(cx - 0.72, cy + 0.38, 0.08),
          rightTemple: new THREE.Vector3(cx + 0.72, cy + 0.38, 0.08),
          leftCheek: new THREE.Vector3(cx - 0.74, cy + 0.02, 0.1),
          rightCheek: new THREE.Vector3(cx + 0.74, cy + 0.02, 0.1),
          scale: 1.0,
          quaternion: quat,
          overdrive: overdriveActive,
          rawLandmarks: null,
        };

        const cursorWorld = new THREE.Vector3(
          cs.nx * (spanX * 0.4),
          cs.ny * (spanY * 0.4),
          0.55
        );
        const cursorQuat = new THREE.Quaternion().setFromEuler(
          new THREE.Euler(-cs.ny * 0.35, cs.nx * 0.45, 0)
        );

        if (cs.leftDown) {
          handInputs[0] = {
            active: true,
            gesture: 'closed_fist',
            position: cursorWorld,
            quaternion: cursorQuat,
          };
          if (cs.shiftDown) {
            handInputs[1] = {
              active: true,
              gesture: 'closed_fist',
              position: new THREE.Vector3(-cursorWorld.x, cursorWorld.y, 0.55),
              quaternion: cursorQuat,
            };
          }
        } else if (cs.rightDown || cs.shieldToggled) {
          handInputs[0] = {
            active: true,
            gesture: 'open_palm',
            position: cursorWorld,
            quaternion: cursorQuat,
            palmRoll: cs.timeTwist,
          };
        }
      }

      if (faceDetected !== prevFaceLock) {
        prevFaceLock = faceDetected;
        setFaceLock(faceDetected);
        if (faceDetected) soundEngine.playFaceLock();
      }
      if (overdriveActive !== prevOverdrive) {
        prevOverdrive = overdriveActive;
        setOverdrive(overdriveActive);
        if (overdriveActive) soundEngine.playOverdrivePulse();
      }

      const audioOverdriveBoost = audioSample.active ? audioSample.bass * 0.85 : 0;
      overdriveStrength +=
        ((overdriveActive ? 1 : audioOverdriveBoost) - overdriveStrength) * Math.min(1, dt * 8);
      soundEngine.setOverdrivePitch(overdriveStrength);

      // Update Hand VFX (including Variant Split Dual-Energy, Time-Twist, & Ghost Trails)
      const isVariantSplit = curPreset === 'variant_split';
      const magicState = magic.update(
        handInputs,
        timeSec,
        dt,
        isVariantSplit,
        audioSample.active ? audioSample.bass : 0
      );

      if (magicState.lightningActive) {
        soundEngine.playLightningCrack(1.0, magicState.dominantPan);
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
        beatChromaticRef.current = 1.0;
      }

      // Escalating Incursion Charge (builds during Overdrive or dual fists -> 100% Reality Shatter)
      const dualFists = handInputs[0].active && handInputs[1].active && magicState.lightningActive;
      if (overdriveActive || dualFists) {
        incursionCharge = Math.min(1.0, incursionCharge + dt * 0.24);
        if (incursionCharge >= 0.995) {
          incursionCharge = 0;
          magic.triggerIncursionClash(new THREE.Vector3(0, 0, 0.45));
          uvHalfMask.triggerAstralEcho();
          beatChromaticRef.current = 1.0;
          soundEngine.playLightningCrack(1.6, 0);
          soundEngine.vibrate([60, 30, 80]);
        }
      } else {
        incursionCharge = Math.max(0, incursionCharge - dt * 0.18);
      }
      const roundedCharge = Math.round(incursionCharge * 100);
      if (roundedCharge !== lastReportedCharge && Math.abs(roundedCharge - lastReportedCharge) >= 3) {
        lastReportedCharge = roundedCharge;
        setChargePct(roundedCharge);
      }

      // Castle Doomstadt Pillars smooth state
      const targetPillars =
        pillarsToggleRef.current || magicState.palmsDownActive || curBackdrop === 'doomstadt' ? 1 : 0;
      pillarsSmooth += (targetPillars - pillarsSmooth) * Math.min(1, dt * 4.5);

      // Update Background Segmentation
      bgSegmenter.updateMask(
        segData?.data || null,
        segData?.width || 0,
        segData?.height || 0,
        camera,
        videoEl,
        curBackdrop,
        useSegBg
      );

      // Update 468-pt Conforming UV Steel Mask (Half / Full / Variant Split)
      const showUvMask = isAR && faceDetected && curPreset !== 'pure';
      const maskStyle: MaskStyle =
        curPreset === 'full' ? 'full' : curPreset === 'variant_split' ? 'variant_split' : 'half';
      uvHalfMask.update(
        faceState.rawLandmarks,
        videoAspect,
        camera.aspect,
        spanX,
        spanY,
        showUvMask,
        maskStyle,
        magicState.dominantHandPos,
        magicState.lightningActive ? 2.8 : magicState.shieldActive ? 1.1 : 0,
        overdriveStrength,
        timeSec,
        dt
      );

      // Update Face VFX (Eye Ignition, Temple Smoke, Cheekbone HUD, Cheek Rim Light)
      const showFaceVfx = !isAR || faceDetected;
      const showBackSmoke = useSegBg || (!hasVideoFrame && curBackdrop !== 'room');
      faceVfx.update(
        faceState,
        overdriveStrength,
        magicState.leftFaceRim,
        magicState.rightFaceRim,
        timeSec,
        dt * magicState.timeScale,
        showFaceVfx,
        showBackSmoke
      );

      // Update Full-Screen Overlay Shader (Corner Reality Cracks, Doomstadt Pillars, Variant Seam, Chromatic Pulse)
      screenOverlay.update(
        camera,
        timeSec,
        incursionCharge,
        pillarsSmooth,
        isVariantSplit,
        beatChromaticRef.current
      );

      if (dustPoints.visible) {
        const arr = dustGeo.attributes.position.array as Float32Array;
        const dDt = dt * magicState.timeScale;
        for (let i = 0; i < dustCount; i += 1) {
          const idx = i * 3;
          arr[idx + 1] += dDt * 0.16;
          if (arr[idx + 1] > 4) arr[idx + 1] = -4;
          if (arr[idx + 1] < -4) arr[idx + 1] = 4;
        }
        dustGeo.attributes.position.needsUpdate = true;
      }

      const shakeAmt =
        overdriveStrength * 0.024 + magicState.shockStrength + (audioSample.beatHit ? 0.025 : 0);
      const bassZoom = audioSample.active ? audioSample.bass * 0.16 : 0;
      if (shakeAmt > 0.001) {
        camera.position.set(
          baseCamPos.x + (Math.random() - 0.5) * shakeAmt,
          baseCamPos.y + (Math.random() - 0.5) * shakeAmt,
          baseCamPos.z - bassZoom
        );
      } else {
        camera.position.lerp(
          new THREE.Vector3(baseCamPos.x, baseCamPos.y, baseCamPos.z - bassZoom),
          Math.min(1, dt * 10)
        );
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
      bgSegmenter.dispose();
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

  const handleModeSwitch = (nextMode: Mode) => {
    soundEngine.unlock();
    soundEngine.playFaceLock();
    setMode(nextMode);
  };

  const handleToggleMute = () => {
    const next = !muted;
    setMuted(next);
    soundEngine.setMuted(next);
  };

  const handleToggleOverdrive = () => {
    soundEngine.unlock();
    manualOverdriveRef.current = !manualOverdriveRef.current;
    setOverdrive(manualOverdriveRef.current);
    if (manualOverdriveRef.current) {
      soundEngine.playOverdrivePulse();
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !audioReactRef.current) return;
    const label = audioReactRef.current.loadAudioFile(file);
    setTrackLabel(label);
    setMicActive(false);
  };

  const handleToggleMic = async () => {
    if (!audioReactRef.current) return;
    const active = await audioReactRef.current.toggleMic();
    setMicActive(active);
    if (active) setTrackLabel('');
  };

  const getCompositeInput = () => {
    const bgImg =
      backdropRef.current === 'doomstadt' ? doomstadtImgRef.current : battleworldImgRef.current;
    return {
      glCanvas: rendererRef.current!.domElement,
      videoEl: videoRef.current,
      bgImage: bgImg,
      useVideoBackdrop: modeRef.current === 'ar' && backdropRef.current === 'room',
      useCustomBackdrop: backdropRef.current !== 'room',
      watermarkText: watermarkRef.current,
    };
  };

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

  const startRecordingNow = () => {
    const recorder = recorderRef.current;
    const renderer = rendererRef.current;
    if (!recorder || !renderer) return;

    soundEngine.unlock();
    const started = recorder.start(
      getCompositeInput,
      [soundEngine.getMediaStream(), audioReactRef.current?.getTrackStream() || null],
      async (blob, ext) => {
        const filename = `DOOMSDAY-REEL-${Date.now()}.${ext}`;
        const file = new File([blob], filename, { type: blob.type });

        if (
          typeof navigator !== 'undefined' &&
          typeof navigator.canShare === 'function' &&
          navigator.canShare({ files: [file] })
        ) {
          try {
            await navigator.share({
              files: [file],
              title: 'DOOMSDAY: SOVEREIGN VFX',
            });
            return;
          } catch {
            // Fall through to download
          }
        }

        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        setTimeout(() => URL.revokeObjectURL(url), 1500);
      }
    );

    if (started) {
      setRecording(true);
      soundEngine.vibrate(30);
    }
  };

  const handleToggleRecord = () => {
    const recorder = recorderRef.current;
    if (!recorder) return;
    if (recorder.isRecording()) {
      recorder.stop();
      setRecording(false);
      setDirectorActive(false);
      return;
    }
    startRecordingNow();
  };

  // Hands-Free 3-Second Countdown Timer
  const handleTimedRecord = () => {
    if (recording || countdown !== null) return;
    soundEngine.unlock();
    setCountdown(3);
    let c = 3;
    const id = window.setInterval(() => {
      c -= 1;
      if (c > 0) {
        setCountdown(c);
        soundEngine.playFaceLock();
      } else {
        window.clearInterval(id);
        setCountdown(null);
        startRecordingNow();
      }
    }, 1000);
  };

  // Auto-Reel 8-Second Skit Cue Director
  const handleAutoReelDirector = () => {
    if (recording || directorActive) return;
    soundEngine.unlock();
    setDirectorActive(true);
    setVfxPreset('pure');
    setBackdrop('room');
    manualOverdriveRef.current = false;
    setOverdrive(false);
    startRecordingNow();

    window.setTimeout(() => {
      setVfxPreset('half');
      setBackdrop('doomstadt');
      soundEngine.playFaceLock();
    }, 2200);

    window.setTimeout(() => {
      manualOverdriveRef.current = true;
      setOverdrive(true);
      soundEngine.playOverdrivePulse();
    }, 5000);

    window.setTimeout(() => {
      magicRef.current?.triggerIncursionClash(new THREE.Vector3(0, 0, 0.5));
      uvMaskRef.current?.triggerAstralEcho();
      beatChromaticRef.current = 1.0;
      soundEngine.playLightningCrack(1.6, 0);
    }, 7100);

    window.setTimeout(() => {
      if (recorderRef.current?.isRecording()) {
        recorderRef.current.stop();
      }
      setRecording(false);
      setDirectorActive(false);
      manualOverdriveRef.current = false;
      setOverdrive(false);
    }, 8100);
  };

  const showDomVideo = mode === 'ar' && hasLiveVideo && backdrop === 'room';
  const showDomCustomBg = backdrop !== 'room' && (!hasLiveVideo || mode === 'cursor');
  const activeBgSrc = backdrop === 'doomstadt' ? '/doomstadt-bg.png' : '/incursion-bg.png';

  const formatSecs = (s: number) => `00:${String(Math.min(59, s)).padStart(2, '0')}`;

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-[#040608]">
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*"
        onChange={handleFileChange}
        className="hidden"
      />

      {/* Backdrop: Battleworld / Doomstadt (Cursor mode) OR Dark Moody Gradient */}
      {showDomCustomBg ? (
        <img
          src={activeBgSrc}
          alt=""
          className="fixed inset-0 w-full h-full object-cover opacity-80 pointer-events-none transition-opacity duration-500"
          draggable={false}
        />
      ) : (
        <div
          className="fixed inset-0 pointer-events-none"
          style={{
            background:
              'radial-gradient(circle at 50% 42%, rgba(16, 185, 129, 0.14) 0%, rgba(4, 6, 8, 0.94) 55%, #020305 100%)',
          }}
          aria-hidden="true"
        />
      )}

      {/* Crystal-Clear Cinema-Graded Mirrored Webcam */}
      <video
        ref={videoRef}
        playsInline
        muted
        className={`fixed inset-0 w-full h-full object-cover transition-opacity duration-300 ${
          showDomVideo ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
        style={{
          transform: 'scaleX(-1)',
          filter: 'contrast(1.18) brightness(0.72) saturate(0.85)',
        }}
      />

      {showDomVideo && (
        <div
          className="fixed inset-0 pointer-events-none"
          style={{
            background:
              'radial-gradient(circle at 50% 45%, rgba(0,0,0,0) 30%, rgba(4,6,9,0.52) 68%, rgba(2,4,7,0.92) 100%)',
          }}
          aria-hidden="true"
        />
      )}

      {/* Transparent Three.js WebGL VFX Canvas */}
      <div ref={mountRef} className="fixed inset-0 w-full h-full pointer-events-none" />

      {/* Big Hands-Free 3s Countdown Overlay */}
      {countdown !== null && (
        <div className="fixed inset-0 z-30 pointer-events-none flex items-center justify-center">
          <span className="font-display text-8xl font-black text-emerald-300 drop-shadow-[0_0_40px_rgba(16,185,129,0.9)] animate-ping">
            {countdown}
          </span>
        </div>
      )}

      {/* Unhide HUD Pill */}
      {hideHud && (
        <button
          type="button"
          onClick={() => setHideHud(false)}
          className="fixed top-4 right-4 z-20 hud-glass rounded-xl px-3 py-2 text-[10px] font-mono-tech tracking-wider text-slate-200 hover:text-emerald-300 transition-colors cursor-pointer"
        >
          👁 SHOW HUD
        </button>
      )}

      {/* Minimal Translucent Creator HUD */}
      {!hideHud && (
        <div className="pointer-events-none fixed inset-0 z-10 flex flex-col justify-between p-3 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            {/* Top-Left Telemetry + Watermark Handle */}
            <div className="pointer-events-auto hud-glass rounded-xl px-3 py-2 text-[10px] font-mono-tech tracking-[0.12em] uppercase space-y-1">
              <div className="font-display text-[11px] font-bold tracking-[0.16em] text-slate-100">
                DOOMSDAY // SOVEREIGN VFX
              </div>
              <div className="flex items-center gap-2 text-slate-300">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    faceLock ? 'bg-emerald-400 shadow-[0_0_8px_#10B981]' : 'bg-amber-400'
                  }`}
                />
                <span>
                  FACE LOCK:{' '}
                  <strong className={faceLock ? 'text-emerald-300' : 'text-amber-300'}>
                    {mode === 'ar' ? (faceLock ? 'ACTIVE' : 'SCANNING') : 'CURSOR VFX'}
                  </strong>
                </span>
              </div>
              <button
                type="button"
                onClick={handleToggleOverdrive}
                className="flex items-center gap-2 text-left text-slate-300 hover:text-emerald-300 transition-colors cursor-pointer"
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    overdrive ? 'bg-emerald-400 animate-ping' : 'bg-slate-600'
                  }`}
                />
                <span>
                  OVERDRIVE:{' '}
                  <strong className={overdrive ? 'text-emerald-300' : 'text-slate-400'}>
                    {overdrive ? 'ENGAGED' : 'STANDBY'}
                  </strong>
                </span>
              </button>
              {/* Incursion Charge Bar */}
              <div className="pt-0.5">
                <div className="flex justify-between text-[8.5px] text-slate-400 mb-0.5">
                  <span>INCURSION CHARGE</span>
                  <span className="text-emerald-300">{chargePct}%</span>
                </div>
                <div className="h-1 w-full rounded-full bg-black/70 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-emerald-500 to-amber-400 transition-all duration-100"
                    style={{ width: `${chargePct}%` }}
                  />
                </div>
              </div>
              {/* Compact Editable Creator Handle */}
              <div className="flex items-center gap-1 pt-0.5">
                <span className="text-[8.5px] text-slate-500">TAG:</span>
                <input
                  type="text"
                  maxLength={22}
                  value={watermark}
                  onChange={(e) => setWatermark(e.target.value)}
                  aria-label="Creator handle watermark"
                  className="w-28 bg-black/40 border border-white/10 rounded px-1.5 py-0.5 text-[9px] text-emerald-200 uppercase outline-none focus:border-emerald-400"
                />
              </div>
              <div className="text-[8.5px] text-slate-500">{statusNote}</div>
            </div>

            {/* Top-Center: Mode Switch + Mask Preset + Backdrop Theme */}
            <div className="pointer-events-auto flex flex-col items-center gap-1.5 mx-auto sm:mx-0">
              <div className="hud-glass rounded-full p-1 flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => handleModeSwitch('ar')}
                  className={`px-3 py-1 rounded-full text-[10.5px] font-mono-tech tracking-wider transition-all cursor-pointer ${
                    mode === 'ar'
                      ? 'hud-pill-active text-emerald-200 font-semibold'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  📷 Live AR Camera
                </button>
                <button
                  type="button"
                  onClick={() => handleModeSwitch('cursor')}
                  className={`px-3 py-1 rounded-full text-[10.5px] font-mono-tech tracking-wider transition-all cursor-pointer ${
                    mode === 'cursor'
                      ? 'hud-pill-active text-emerald-200 font-semibold'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  🖱️ Cursor VFX Mode
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-1.5">
                {/* Mask & Variant Preset Pill */}
                <div className="hud-glass rounded-full p-0.5 flex items-center gap-0.5">
                  {(
                    [
                      ['pure', 'Pure VFX'],
                      ['half', 'Half-Mask'],
                      ['full', 'Full Mask'],
                      ['variant_split', 'Variant Split'],
                    ] as Array<[VfxPreset, string]>
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        soundEngine.unlock();
                        soundEngine.playFaceLock();
                        setVfxPreset(id);
                      }}
                      className={`px-2 py-1 rounded-full text-[9.5px] font-mono-tech tracking-wide transition-all cursor-pointer ${
                        vfxPreset === id
                          ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/50'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {/* Background Theme Pill */}
                <div className="hud-glass rounded-full p-0.5 flex items-center gap-0.5">
                  {(
                    [
                      ['room', 'Live Room'],
                      ['battleworld', 'Battleworld'],
                      ['doomstadt', 'Doomstadt'],
                    ] as Array<[BackdropTheme, string]>
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        soundEngine.unlock();
                        soundEngine.playFaceLock();
                        setBackdrop(id);
                      }}
                      className={`px-2 py-1 rounded-full text-[9.5px] font-mono-tech tracking-wide transition-all cursor-pointer ${
                        backdrop === id
                          ? 'bg-amber-500/25 text-amber-200 border border-amber-400/50'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Top-Right: Audio, Beat-Sync, Mic, Hide HUD */}
            <div className="pointer-events-auto flex flex-wrap items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className={`hud-glass rounded-xl px-2.5 py-1.5 text-[10px] font-mono-tech tracking-wider transition-colors cursor-pointer ${
                  trackLabel ? 'text-emerald-300 border-emerald-400/50' : 'text-slate-300 hover:text-emerald-300'
                }`}
              >
                {trackLabel ? `🎵 ${trackLabel}` : '🎵 BEAT SYNC'}
              </button>
              <button
                type="button"
                onClick={handleToggleMic}
                className={`hud-glass rounded-xl px-2.5 py-1.5 text-[10px] font-mono-tech tracking-wider transition-colors cursor-pointer ${
                  micActive ? 'text-emerald-300 border-emerald-400/50' : 'text-slate-300 hover:text-emerald-300'
                }`}
              >
                {micActive ? '🎤 MIC LIVE' : '🎤 MIC'}
              </button>
              <button
                type="button"
                onClick={handleToggleMute}
                aria-label={muted ? 'Unmute audio' : 'Mute audio'}
                className="hud-glass rounded-xl px-2.5 py-1.5 text-[10.5px] font-mono-tech tracking-wider text-slate-200 hover:text-emerald-300 transition-colors cursor-pointer"
              >
                {muted ? '🔇 MUTED' : '🔊 AUDIO'}
              </button>
              <button
                type="button"
                onClick={() => setHideHud(true)}
                aria-label="Hide HUD"
                className="hud-glass rounded-xl px-2.5 py-1.5 text-[10px] font-mono-tech tracking-wider text-slate-300 hover:text-emerald-300 transition-colors cursor-pointer"
              >
                👁 HIDE HUD
              </button>
            </div>
          </div>

          {/* Bottom Creator Bar */}
          <div className="flex flex-col items-center gap-1.5">
            {mode === 'cursor' && (
              <div className="hud-glass rounded-full px-3 py-1 text-[9.5px] font-mono-tech tracking-wider text-slate-300/90 text-center">
                L-CLICK: LIGHTNING (+SHIFT: DUAL) • R-CLICK/[S]: SHIELD (+Q/E: TIME) • [P]: RIFT • [L]: PILLARS • DBL-CLICK/[SPACE]: CLASH
              </div>
            )}

            <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={handleCaptureSnapshot}
                className="hud-glass hover:hud-pill-active rounded-full px-4 py-2.5 font-display text-[11px] sm:text-xs font-bold tracking-[0.12em] text-slate-100 uppercase transition-all active:scale-95 cursor-pointer"
              >
                {snapshotSaved ? '✓ Snapshot Saved' : '📸 Capture Snapshot'}
              </button>

              <button
                type="button"
                onClick={handleToggleRecord}
                className={`rounded-full px-4 py-2.5 font-display text-[11px] sm:text-xs font-bold tracking-[0.12em] uppercase transition-all active:scale-95 cursor-pointer ${
                  recording
                    ? 'bg-rose-600/85 border border-rose-400 text-white shadow-[0_0_24px_rgba(244,63,94,0.55)]'
                    : 'hud-glass hover:hud-pill-active text-emerald-200'
                }`}
              >
                {recording ? `⏹ Stop (${formatSecs(recordSecs)})` : '⏺ Record Reel'}
              </button>

              <button
                type="button"
                onClick={handleTimedRecord}
                disabled={recording || countdown !== null}
                className="hud-glass hover:hud-pill-active rounded-full px-3.5 py-2.5 font-mono-tech text-[10.5px] font-semibold tracking-wider text-slate-200 uppercase transition-all active:scale-95 cursor-pointer disabled:opacity-50"
              >
                ⏱ 3s Timer
              </button>

              <button
                type="button"
                onClick={handleAutoReelDirector}
                disabled={recording || directorActive}
                className={`rounded-full px-3.5 py-2.5 font-mono-tech text-[10.5px] font-semibold tracking-wider uppercase transition-all active:scale-95 cursor-pointer disabled:opacity-50 ${
                  directorActive
                    ? 'hud-pill-active text-amber-200'
                    : 'hud-glass hover:hud-pill-active text-amber-300'
                }`}
              >
                {directorActive ? '🎬 Directing...' : '🎬 Auto-Reel'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
