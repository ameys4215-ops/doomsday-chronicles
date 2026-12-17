import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { BookTome, CLONE_H, CLONE_W, MAX_CLONES, type CapturedClone } from './BookTome';
import {
  ACT1_GHOST_FRAG,
  ACT1_ROOM_FRAG,
  CONVERGENCE_PARTICLE_FRAG,
  CONVERGENCE_PARTICLE_VERT,
  QUAD_VERT,
  SANCTUM_MIST_FRAG,
  SANCTUM_RING_FRAG,
} from './shaders';

export type ExperienceAct = 1 | 2 | 3 | 4;

export class ChroniclesScene {
  private renderer: THREE.WebGLRenderer;

  // Act 1: Live Room + Ghosted Clones
  private act1Scene: THREE.Scene;
  private act1Camera: THREE.OrthographicCamera;
  private roomMat: THREE.ShaderMaterial;
  private videoTexture: THREE.VideoTexture | null = null;
  private ghostMeshes: THREE.Mesh[] = [];
  private ghostMats: THREE.ShaderMaterial[] = [];
  private ghostTextures: THREE.DataTexture[] = [];

  private captureCanvas: HTMLCanvasElement;
  private captureCtx: CanvasRenderingContext2D;

  // Act 2–4: Dark Multiverse Void + 3D Hardcover Tome + Post-Processing Bloom
  private tomeScene: THREE.Scene;
  private tomeCamera: THREE.PerspectiveCamera;
  private composer: EffectComposer;
  private bloomPass: UnrealBloomPass;
  private bookTome: BookTome;
  private particleMat: THREE.ShaderMaterial;
  private particlePoints: THREE.Points;
  private voidDust: THREE.Points;
  private sanctumMistMats: THREE.ShaderMaterial[] = [];
  private sanctumRingMats: THREE.ShaderMaterial[] = [];

  private clock = new THREE.Clock();
  private flashIntensity = 0;
  private burstProgress = 1;
  private width = 1;
  private height = 1;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement) {
    this.width = Math.max(1, canvas.clientWidth || window.innerWidth);
    this.height = Math.max(1, canvas.clientHeight || window.innerHeight);

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(this.width, this.height, false);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    // 1. Act 1 Scene
    this.act1Scene = new THREE.Scene();
    this.act1Camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    const dummyTex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, THREE.RGBAFormat);
    dummyTex.needsUpdate = true;

    this.roomMat = new THREE.ShaderMaterial({
      vertexShader: QUAD_VERT,
      fragmentShader: ACT1_ROOM_FRAG,
      uniforms: {
        uVideoTex: { value: dummyTex },
        uResolution: { value: new THREE.Vector2(this.width, this.height) },
        uVideoResolution: { value: new THREE.Vector2(1280, 720) },
        uHasWebcam: { value: 0 },
        uDemoMode: { value: 0 },
        uFlash: { value: 0 },
      },
      depthWrite: false,
      depthTest: false,
    });
    const quadGeo = new THREE.PlaneGeometry(2, 2);
    this.act1Scene.add(new THREE.Mesh(quadGeo, this.roomMat));

    for (let i = 0; i < MAX_CLONES; i++) {
      const buf = new Uint8Array(CLONE_W * CLONE_H * 4);
      const tex = new THREE.DataTexture(
        buf,
        CLONE_W,
        CLONE_H,
        THREE.RGBAFormat,
        THREE.UnsignedByteType
      );
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.needsUpdate = true;

      const mat = new THREE.ShaderMaterial({
        vertexShader: QUAD_VERT,
        fragmentShader: ACT1_GHOST_FRAG,
        uniforms: {
          uCloneTex: { value: tex },
          uCloneTexel: { value: new THREE.Vector2(1 / CLONE_W, 1 / CLONE_H) },
          uTime: { value: 0 },
        },
        transparent: true,
        depthWrite: false,
        depthTest: false,
      });

      const mesh = new THREE.Mesh(quadGeo, mat);
      mesh.visible = false;
      mesh.renderOrder = i + 1;
      this.act1Scene.add(mesh);

      this.ghostTextures.push(tex);
      this.ghostMats.push(mat);
      this.ghostMeshes.push(mesh);
    }

    this.captureCanvas = document.createElement('canvas');
    this.captureCanvas.width = CLONE_W;
    this.captureCanvas.height = CLONE_H;
    this.captureCtx = this.captureCanvas.getContext('2d', { willReadFrequently: true })!;

    // 2. Act 2-4 Tome Scene
    this.tomeScene = new THREE.Scene();
    this.tomeScene.background = new THREE.Color('#030605');
    this.tomeScene.fog = new THREE.FogExp2('#030806', 0.042);

    this.tomeCamera = new THREE.PerspectiveCamera(44, this.width / this.height, 0.1, 60);
    this.tomeCamera.position.set(0, -0.35, 6.4);

    this.tomeScene.add(new THREE.AmbientLight('#1f3d31', 1.4));
    const keyLight = new THREE.DirectionalLight('#ecfdf5', 2.4);
    keyLight.position.set(3, 5, 7);
    this.tomeScene.add(keyLight);

    const emeraldRim = new THREE.PointLight('#10B981', 18, 20);
    emeraldRim.position.set(0, 2.5, -2.5);
    this.tomeScene.add(emeraldRim);

    const goldAccent = new THREE.PointLight('#F59E0B', 10, 16);
    goldAccent.position.set(-3.5, 1.5, 3.0);
    this.tomeScene.add(goldAccent);

    // Dedicated warm-silver & emerald SpotLight aimed directly at the front cover
    const coverSpot = new THREE.SpotLight('#e2e8f0', 42, 18, Math.PI / 4, 0.45, 1.2);
    coverSpot.position.set(1.2, 3.8, 4.8);
    coverSpot.target.position.set(0, 0.1, 0);
    this.tomeScene.add(coverSpot);
    this.tomeScene.add(coverSpot.target);

    this.bookTome = new BookTome();
    this.tomeScene.add(this.bookTome.group);

    // Swirling Convergence & Clasp Burst Particle System
    const pCount = 900;
    const pAngles = new Float32Array(pCount);
    const pRadii = new Float32Array(pCount);
    const pHeights = new Float32Array(pCount);
    const pColors = new Float32Array(pCount * 3);
    const pDummy = new Float32Array(pCount * 3);

    const emerald = new THREE.Color('#10B981');
    const gold = new THREE.Color('#F59E0B');

    for (let i = 0; i < pCount; i++) {
      pAngles[i] = Math.random() * Math.PI * 2;
      pRadii[i] = 1.2 + Math.random() * 4.5;
      pHeights[i] = (Math.random() - 0.5) * 4.0;
      const c = Math.random() > 0.35 ? emerald : gold;
      pColors[i * 3] = c.r;
      pColors[i * 3 + 1] = c.g;
      pColors[i * 3 + 2] = c.b;
    }

    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(pDummy, 3));
    pGeo.setAttribute('aAngle', new THREE.BufferAttribute(pAngles, 1));
    pGeo.setAttribute('aRadius', new THREE.BufferAttribute(pRadii, 1));
    pGeo.setAttribute('aHeight', new THREE.BufferAttribute(pHeights, 1));
    pGeo.setAttribute('aColor', new THREE.BufferAttribute(pColors, 3));

    this.particleMat = new THREE.ShaderMaterial({
      vertexShader: CONVERGENCE_PARTICLE_VERT,
      fragmentShader: CONVERGENCE_PARTICLE_FRAG,
      uniforms: {
        uProgress: { value: 0 },
        uBurstMode: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.particlePoints = new THREE.Points(pGeo, this.particleMat);
    this.particlePoints.frustumCulled = false;
    this.particlePoints.visible = false;
    this.tomeScene.add(this.particlePoints);

    // 4. Latverian Arcane Sanctum Environment (Obsidian Altar, Tilted Rune Rings & Volumetric Mist)
    const altarTex = this.createAltarStoneTexture();
    const altarMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(4.6, 5.1, 0.36, 48),
      new THREE.MeshStandardMaterial({
        map: altarTex,
        color: '#11221b',
        metalness: 0.45,
        roughness: 0.34,
      })
    );
    altarMesh.position.set(0, -1.65, -0.35);
    this.tomeScene.add(altarMesh);

    const ringConfigs = [
      { z: -7.5, size: 11.5, rotX: 0.28, rotY: -0.22, dir: 1 },
      { z: -10.8, size: 15.0, rotX: -0.22, rotY: 0.32, dir: -1 },
    ];
    for (const rc of ringConfigs) {
      const rMat = new THREE.ShaderMaterial({
        vertexShader: QUAD_VERT.replace('vec4(position.xy, 0.0, 1.0)', 'projectionMatrix * modelViewMatrix * vec4(position, 1.0)'),
        fragmentShader: SANCTUM_RING_FRAG,
        uniforms: { uTime: { value: 0 }, uDir: { value: rc.dir } },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });
      const rMesh = new THREE.Mesh(new THREE.PlaneGeometry(rc.size, rc.size), rMat);
      rMesh.position.set(0, 0.8, rc.z);
      rMesh.rotation.set(rc.rotX, rc.rotY, 0);
      this.tomeScene.add(rMesh);
      this.sanctumRingMats.push(rMat);
    }

    const mistConfigs = [
      { z: -4.2, y: -1.1, speed: 0.04 },
      { z: -8.6, y: 0.4, speed: -0.03 },
    ];
    for (const mc of mistConfigs) {
      const mMat = new THREE.ShaderMaterial({
        vertexShader: QUAD_VERT.replace('vec4(position.xy, 0.0, 1.0)', 'projectionMatrix * modelViewMatrix * vec4(position, 1.0)'),
        fragmentShader: SANCTUM_MIST_FRAG,
        uniforms: { uTime: { value: 0 }, uSpeed: { value: mc.speed } },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const mMesh = new THREE.Mesh(new THREE.PlaneGeometry(22, 11), mMat);
      mMesh.position.set(0, mc.y, mc.z);
      this.tomeScene.add(mMesh);
      this.sanctumMistMats.push(mMat);
    }

    // Subtle background floating emerald & gold embers
    const dCount = 180;
    const dPos = new Float32Array(dCount * 3);
    for (let i = 0; i < dCount; i++) {
      dPos[i * 3] = (Math.random() - 0.5) * 14;
      dPos[i * 3 + 1] = (Math.random() - 0.5) * 9;
      dPos[i * 3 + 2] = -6 + Math.random() * 8;
    }
    const dGeo = new THREE.BufferGeometry();
    dGeo.setAttribute('position', new THREE.BufferAttribute(dPos, 3));
    this.voidDust = new THREE.Points(
      dGeo,
      new THREE.PointsMaterial({
        color: '#34d399',
        size: 0.055,
        transparent: true,
        opacity: 0.55,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.tomeScene.add(this.voidDust);

    // Post-processing with UnrealBloomPass (threshold 0.94, strength 0.28, radius 0.3)
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.tomeScene, this.tomeCamera));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(this.width, this.height),
      0.28,
      0.3,
      0.94
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());
  }

  private createAltarStoneTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 512;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#0a120f';
    ctx.fillRect(0, 0, 512, 512);
    ctx.strokeStyle = 'rgba(16, 185, 129, 0.25)';
    ctx.lineWidth = 3;
    for (let r = 80; r <= 230; r += 50) {
      ctx.beginPath();
      ctx.arc(256, 256, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  public triggerFlash(): void {
    this.flashIntensity = 1.0;
  }

  public triggerPageTurn(fromPage: number, toPage: number): void {
    this.bookTome.triggerPageTurn(fromPage, toPage);
  }

  public triggerClaspBurst(): void {
    this.burstProgress = 0;
  }

  public captureCloneFrame(
    video: HTMLVideoElement | null,
    maskData: Float32Array | null,
    maskW: number,
    maskH: number,
    demoMode: boolean,
    phase: number,
    slotIndex: number
  ): Uint8Array {
    const out = new Uint8Array(CLONE_W * CLONE_H * 4);

    if (!demoMode && video && video.readyState >= 2) {
      const vw = video.videoWidth || 1280;
      const vh = video.videoHeight || 720;
      const dstAspect = CLONE_W / CLONE_H;
      const srcAspect = vw / vh;

      let sx = 0;
      let sy = 0;
      let sw = vw;
      let sh = vh;
      if (srcAspect > dstAspect) {
        sw = vh * dstAspect;
        sx = (vw - sw) * 0.5;
      } else {
        sh = vw / dstAspect;
        sy = (vh - sh) * 0.5;
      }

      this.captureCtx.save();
      this.captureCtx.translate(CLONE_W, 0);
      this.captureCtx.scale(-1, 1);
      this.captureCtx.drawImage(video, sx, sy, sw, sh, 0, 0, CLONE_W, CLONE_H);
      this.captureCtx.restore();

      const img = this.captureCtx.getImageData(0, 0, CLONE_W, CLONE_H).data;

      let fgCount = 0;
      for (let y = 0; y < CLONE_H; y++) {
        const flippedY = CLONE_H - 1 - y;
        // Map y through the exact same (sy, sh) crop used by drawImage so mask & RGB align 1:1
        const srcNormY = (sy + (y / CLONE_H) * sh) / vh;
        const my = maskH > 0 ? Math.min(maskH - 1, Math.max(0, Math.floor(srcNormY * maskH))) : 0;

        for (let x = 0; x < CLONE_W; x++) {
          const srcIdx = (y * CLONE_W + x) * 4;
          const dstIdx = (flippedY * CLONE_W + x) * 4;

          out[dstIdx] = img[srcIdx];
          out[dstIdx + 1] = img[srcIdx + 1];
          out[dstIdx + 2] = img[srcIdx + 2];

          if (maskData && maskW > 0 && maskH > 0) {
            // Map mirrored x through the exact same (sx, sw) crop used by drawImage
            const mirroredNormX = (sx + (1 - x / CLONE_W) * sw) / vw;
            const mx = Math.min(maskW - 1, Math.max(0, Math.floor(mirroredNormX * maskW)));
            const conf = maskData[my * maskW + mx];
            if (conf > 0.35) fgCount++;
            out[dstIdx + 3] = Math.max(0, Math.min(255, Math.round(conf * 255)));
          } else {
            fgCount++;
            out[dstIdx + 3] = 255;
          }
        }
      }

      // Fallback to center-cropped torso/face oval if MediaPipe confidence dropped
      if (fgCount < CLONE_W * CLONE_H * 0.035) {
        for (let y = 0; y < CLONE_H; y++) {
          const ny = y / CLONE_H;
          for (let x = 0; x < CLONE_W; x++) {
            const nx = x / CLONE_W;
            const d = Math.hypot((nx - 0.5) * 1.55, (ny - 0.45) * 1.15);
            const fallbackAlpha = Math.max(0, Math.min(1, (0.55 - d) * 3.2));
            out[(y * CLONE_W + x) * 4 + 3] = Math.round(fallbackAlpha * 255);
          }
        }
      }
    } else {
      // Studio-lit demo figure for Quick Demo Fill / No-Webcam testing
      const slotX = 0.5 + (slotIndex - 2) * 0.14;
      const cx = slotX + Math.sin(phase * Math.PI * 2 + slotIndex) * 0.04;
      const bob = Math.sin(phase * Math.PI * 2) * 0.015;

      for (let y = 0; y < CLONE_H; y++) {
        const ny = y / CLONE_H;
        for (let x = 0; x < CLONE_W; x++) {
          const nx = x / CLONE_W;
          const dx = nx - cx;
          const head = Math.hypot(dx * 1.75, (ny - (0.64 + bob)) * 1.15);
          const torso = Math.hypot(dx * 0.95, (ny - (0.28 + bob)) * 0.65);
          const arm = Math.hypot(
            (nx - (cx + 0.12)) * 1.8,
            (ny - (0.44 + Math.sin(phase * Math.PI * 2) * 0.06)) * 2.1
          );
          const body = Math.max(
            Math.max(0, 1 - head / 0.115),
            Math.max(0, 1 - torso / 0.21),
            Math.max(0, 1 - arm / 0.075)
          );
          const conf = Math.min(1, body * 3.4);
          const idx = (y * CLONE_W + x) * 4;
          const shade = 0.5 + 0.5 * Math.max(0, 1 - Math.abs(dx) * 4.2);
          const isHead = head < 0.115;
          out[idx] = Math.round((isHead ? 195 : 48) * shade);
          out[idx + 1] = Math.round((isHead ? 158 : 72) * shade);
          out[idx + 2] = Math.round((isHead ? 138 : 66) * shade);
          out[idx + 3] = Math.round(conf * 255);
        }
      }
    }

    return out;
  }

  /** Instant 5-clone demo fill for testing Acts 2-4 without waiting 15 seconds */
  public generateQuickDemoClones(
    video: HTMLVideoElement | null,
    maskData: Float32Array | null,
    maskW: number,
    maskH: number,
    hasWebcam: boolean,
    demoMode: boolean,
    nowMs: number
  ): CapturedClone[] {
    const clones: CapturedClone[] = [];
    const useLive = hasWebcam && !demoMode && video && video.readyState >= 2;
    for (let s = 0; s < MAX_CLONES; s++) {
      const frames: Uint8Array[] = [];
      for (let f = 0; f < 24; f++) {
        const phase = f / 23;
        frames.push(
          this.captureCloneFrame(
            useLive ? video : null,
            useLive ? maskData : null,
            maskW,
            maskH,
            !useLive,
            phase,
            s
          )
        );
      }
      clones.push({ id: nowMs + s, frames, createdAt: nowMs });
    }
    return clones;
  }

  public resize(width: number, height: number): void {
    if (this.disposed) return;
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(this.width, this.height, false);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(this.width, this.height);
    this.bloomPass.setSize(this.width, this.height);

    this.roomMat.uniforms.uResolution.value.set(this.width, this.height);
    const aspect = this.width / this.height;
    this.tomeCamera.fov = aspect < 1 ? 52 : 44;
    this.tomeCamera.aspect = aspect;
    this.tomeCamera.updateProjectionMatrix();
  }

  public update(
    act: ExperienceAct,
    pageIndex: number,
    convergenceProgress: number, // [0..1] during Act 2
    video: HTMLVideoElement | null,
    hasWebcam: boolean,
    demoMode: boolean,
    clones: CapturedClone[],
    parallaxX: number,
    parallaxY: number,
    nowMs: number,
    fitReel916 = false
  ): void {
    if (this.disposed) return;
    const dt = Math.min(0.05, this.clock.getDelta());
    const elapsed = this.clock.elapsedTime;

    this.flashIntensity = Math.max(0, this.flashIntensity - dt * 1.4);

    if (act === 1) {
      // ACT 1: Real room + ghosted clones
      if (hasWebcam && !demoMode && video && video.readyState >= 2) {
        if (!this.videoTexture) {
          this.videoTexture = new THREE.VideoTexture(video);
          this.videoTexture.colorSpace = THREE.SRGBColorSpace;
          this.videoTexture.minFilter = THREE.LinearFilter;
          this.videoTexture.magFilter = THREE.LinearFilter;
        }
        this.videoTexture.needsUpdate = true;
        this.roomMat.uniforms.uVideoTex.value = this.videoTexture;
        this.roomMat.uniforms.uVideoResolution.value.set(
          video.videoWidth || 1280,
          video.videoHeight || 720
        );
        this.roomMat.uniforms.uHasWebcam.value = 1;
      } else {
        this.roomMat.uniforms.uHasWebcam.value = 0;
      }
      this.roomMat.uniforms.uDemoMode.value = demoMode ? 1 : 0;
      this.roomMat.uniforms.uFlash.value = this.flashIntensity;

      for (let i = 0; i < MAX_CLONES; i++) {
        const clone = clones[i];
        const mesh = this.ghostMeshes[i];
        if (!clone || clone.frames.length === 0) {
          mesh.visible = false;
          continue;
        }
        mesh.visible = true;
        const ageSec = Math.max(0, (nowMs - clone.createdAt) / 1000);
        const cycle = (ageSec / 3.0) % 2.0;
        const pingPong = cycle <= 1.0 ? cycle : 2.0 - cycle;
        const idx = Math.min(
          clone.frames.length - 1,
          Math.max(0, Math.round(pingPong * (clone.frames.length - 1)))
        );
        this.ghostTextures[i].image.data = clone.frames[idx];
        this.ghostTextures[i].needsUpdate = true;
        this.ghostMats[i].uniforms.uTime.value = elapsed;
      }

      this.renderer.render(this.act1Scene, this.act1Camera);
      return;
    }

    // ACT 2, 3, 4: Latverian Arcane Sanctum + 3D Hardcover Tome
    this.voidDust.rotation.y = elapsed * 0.03;
    for (const rm of this.sanctumRingMats) rm.uniforms.uTime.value = elapsed;
    for (const mm of this.sanctumMistMats) mm.uniforms.uTime.value = elapsed;

    if (act === 2) {
      // 1.8s Arcane Convergence Transition -> Tome scales in as particles spiral inward
      this.particlePoints.visible = true;
      this.particleMat.uniforms.uBurstMode.value = 0;
      this.particleMat.uniforms.uProgress.value = convergenceProgress;
      const tomeScale = THREE.MathUtils.smoothstep(convergenceProgress, 0.35, 1.0);
      this.bookTome.group.scale.setScalar(Math.max(0.001, tomeScale));
    } else if (this.burstProgress < 1) {
      // Act 4 clasp-snap emerald spark burst
      this.burstProgress = Math.min(1, this.burstProgress + dt * 1.6);
      this.particlePoints.visible = true;
      this.particleMat.uniforms.uBurstMode.value = 1;
      this.particleMat.uniforms.uProgress.value = this.burstProgress;
      this.bookTome.group.scale.setScalar(1);
    } else {
      this.particlePoints.visible = false;
      this.bookTome.group.scale.setScalar(1);
    }

    this.bookTome.update(pageIndex, clones, dt, elapsed, nowMs);

    // 20-degree elevation camera orbit + 9:16 Reel Auto-Fit FOV math (zero page-edge clipping)
    const aspect = this.width / Math.max(1, this.height);
    const effectiveAspect = fitReel916 ? Math.min(aspect, 9 / 16) : aspect;
    const isBookOpen = pageIndex >= 1 && pageIndex <= 6;

    let targetZ = pageIndex === 6 ? 7.1 : 6.45;
    if (effectiveAspect < 0.85 && isBookOpen) {
      // Fit full open book width (~5.2 units including margin) inside the vertical 9:16 frustum
      const halfWidthNeeded = 2.68;
      const halfHeightNeeded = halfWidthNeeded / Math.max(0.45, effectiveAspect);
      const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(this.tomeCamera.fov * 0.5));
      targetZ = Math.max(targetZ, halfHeightNeeded / tanHalfFov);
    } else if (effectiveAspect < 0.85) {
      targetZ = 8.4;
    }

    this.tomeCamera.position.z = THREE.MathUtils.lerp(this.tomeCamera.position.z, targetZ, dt * 4);
    this.tomeCamera.position.x = THREE.MathUtils.lerp(
      this.tomeCamera.position.x,
      parallaxX * (fitReel916 ? 0.55 : 0.95),
      dt * 4.5
    );
    this.tomeCamera.position.y = THREE.MathUtils.lerp(
      this.tomeCamera.position.y,
      (fitReel916 && isBookOpen ? 2.15 : 1.35) + parallaxY * 0.45,
      dt * 4.5
    );
    this.tomeCamera.lookAt(0, fitReel916 && isBookOpen ? 0.65 : 0.85, 0);

    this.composer.render();
  }

  public dispose(): void {
    this.disposed = true;
    this.videoTexture?.dispose();
    for (const tex of this.ghostTextures) tex.dispose();
    this.bookTome.dispose();
    this.composer.dispose();
    this.renderer.dispose();
  }
}
