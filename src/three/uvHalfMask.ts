import * as THREE from 'three';
import { FaceLandmarker } from '@mediapipe/tasks-vision';
import { createGlowSpriteTexture, createSteelMaskArmorTexture } from './proceduralTextures';
import { mapCoverPointInto } from './visionTracker';

export type MaskStyle = 'half' | 'full' | 'variant_split';

const EYE_RING_INDICES = new Set([
  33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246,
  362, 382, 381, 380, 374, 373, 390, 249, 263, 466, 388, 387, 386, 385, 384, 398,
  130, 243, 112, 26, 22, 23, 24, 110, 25,
  359, 463, 341, 256, 252, 253, 254, 339, 255,
]);

// Clean anatomical mouth opening (complete lip contour — preserves continuous chin & jawline armor)
const LOWER_MOUTH_OPEN_INDICES = new Set([
  0, 11, 12, 13, 14, 15, 16, 17, 37, 39, 40, 42, 61, 72, 73, 74, 78, 80, 81, 82,
  84, 85, 86, 87, 88, 91, 95, 146, 178, 179, 180, 181, 183, 185, 191, 267, 269,
  270, 272, 291, 302, 303, 304, 308, 310, 311, 312, 314, 315, 316, 317, 318,
  321, 324, 375, 402, 403, 404, 405, 408, 409, 415, 38, 41, 268, 271, 62, 76, 77,
  90, 96, 292, 306, 307, 320, 325,
]);

const INNER_LIPS_ONLY = new Set([
  13, 14, 78, 191, 80, 81, 82, 312, 311, 310, 415, 308, 324, 318, 402, 317, 87, 178, 88, 95,
]);

const FACE_OVAL_INDICES = new Set([
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379,
  378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127,
  162, 21, 54, 103, 67, 109,
]);

const NOSE_ARMOR_INDICES = new Set([
  168, 6, 197, 195, 5, 4, 1, 19, 94,
]);
const NOSE_FLANK_INDICES = new Set([
  122, 351, 188, 412, 174, 399, 198, 420, 131, 360, 49, 279,
]);

const BROW_ARMOR_INDICES = new Set([
  9, 8, 107, 66, 105, 63, 70, 336, 296, 334, 293, 300, 151, 108, 69, 104, 68,
  337, 299, 333, 298, 301, 55, 285,
]);

const CHEEK_ARMOR_INDICES = new Set([
  116, 123, 147, 213, 192, 50, 101, 36, 205, 117, 118, 119, 120, 121,
  345, 352, 376, 433, 416, 280, 330, 266, 425, 346, 347, 348, 349, 350,
]);

const JAW_CHIN_ARMOR_INDICES = new Set([
  152, 175, 199, 200, 171, 396, 148, 176, 377, 400, 172, 136, 150, 149,
  397, 365, 379, 378, 138, 135, 169, 367, 364, 394,
]);

function createProceduralStudioEnvTexture(): THREE.DataTexture {
  const width = 128;
  const height = 64;
  const data = new Uint8Array(width * height * 4);

  for (let y = 0; y < height; y += 1) {
    const v = y / (height - 1); // 0 bottom .. 1 top
    const theta = (1 - v) * Math.PI;
    for (let x = 0; x < width; x += 1) {
      const u = x / (width - 1);
      const phi = (u - 0.5) * Math.PI * 2;

      const dx = Math.sin(theta) * Math.sin(phi);
      const dy = Math.cos(theta);
      const dz = Math.sin(theta) * Math.cos(phi);

      // Dark moody studio interior + crisp softbox key strip + cool silver rim + subtle emerald bounce
      const skyFill = Math.max(0, dy * 0.5 + 0.5);
      let r = 10 + skyFill * 24;
      let g = 12 + skyFill * 28;
      let b = 16 + skyFill * 34;

      // Primary upper-right softbox reflector
      const keyAlign = Math.max(0, dx * 0.42 + dy * 0.68 + dz * 0.6);
      const keyPanel = Math.pow(keyAlign, 8) * 195 + Math.pow(keyAlign, 28) * 60;
      r += keyPanel * 0.96;
      g += keyPanel * 0.99;
      b += keyPanel * 1.05;

      // Cool steel-blue rim reflector on left
      const rimAlign = Math.max(0, -dx * 0.8 + dy * 0.25 + dz * 0.54);
      const rimPanel = Math.pow(rimAlign, 10) * 115;
      r += rimPanel * 0.72;
      g += rimPanel * 0.84;
      b += rimPanel * 1.0;

      // Subtle low emerald floor reflection for Doom armor integration
      const lowEmerald = Math.max(0, -dy * 0.7 + dz * 0.4);
      const emVal = Math.pow(lowEmerald, 4) * 32;
      r += emVal * 0.12;
      g += emVal * 0.9;
      b += emVal * 0.55;

      const idx = (y * width + x) * 4;
      data[idx] = Math.min(255, Math.round(r));
      data[idx + 1] = Math.min(255, Math.round(g));
      data[idx + 2] = Math.min(255, Math.round(b));
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

interface TesselationData {
  indices: Uint16Array;
  neighbors: number[][];
  eyeProximity: Float32Array;
  edgeFade: Float32Array;
  reliefDepth: Float32Array;
}

function buildTesselationData(): TesselationData {
  const vertCount = 468;
  const conns = FaceLandmarker.FACE_LANDMARKS_TESSELATION;
  const adj: Array<Set<number>> = Array.from({ length: vertCount }, () => new Set<number>());

  for (let i = 0; i < conns.length; i += 1) {
    const { start, end } = conns[i];
    if (start >= vertCount || end >= vertCount) continue;
    adj[start].add(end);
    adj[end].add(start);
  }

  const seen = new Set<string>();
  const indices: number[] = [];

  for (let a = 0; a < vertCount; a += 1) {
    adj[a].forEach((b) => {
      if (b <= a) return;
      adj[b].forEach((c) => {
        if (c <= b) return;
        if (adj[a].has(c)) {
          const key = `${a}_${b}_${c}`;
          if (!seen.has(key)) {
            seen.add(key);
            indices.push(a, b, c);
          }
        }
      });
    });
  }

  const eyeDist = new Int16Array(vertCount).fill(99);
  const queue: number[] = [];
  EYE_RING_INDICES.forEach((idx) => {
    if (idx < vertCount) {
      eyeDist[idx] = 0;
      queue.push(idx);
    }
  });
  for (let q = 0; q < queue.length; q += 1) {
    const cur = queue[q];
    const nextD = eyeDist[cur] + 1;
    if (nextD > 4) continue;
    adj[cur].forEach((nb) => {
      if (eyeDist[nb] > nextD) {
        eyeDist[nb] = nextD;
        queue.push(nb);
      }
    });
  }

  const eyeProximity = new Float32Array(vertCount);
  const edgeFade = new Float32Array(vertCount);
  const reliefDepth = new Float32Array(vertCount);
  const neighbors: number[][] = Array.from({ length: vertCount }, () => []);

  for (let i = 0; i < vertCount; i += 1) {
    neighbors[i] = Array.from(adj[i]);
    eyeProximity[i] = Math.max(0, 1.0 - eyeDist[i] / 3.5);

    if (FACE_OVAL_INDICES.has(i)) {
      edgeFade[i] = 0.0;
    } else {
      let touchesOval = false;
      adj[i].forEach((nb) => {
        if (FACE_OVAL_INDICES.has(nb)) touchesOval = true;
      });
      edgeFade[i] = touchesOval ? 0.65 : 1.0;
    }

    // 3D Sculpted Plate Relief Profile (inward eye/mouth edge bevels + proud armor plates)
    if (EYE_RING_INDICES.has(i)) {
      reliefDepth[i] = -0.02; // Recessed armored eye socket bevel wall
    } else if (LOWER_MOUTH_OPEN_INDICES.has(i)) {
      reliefDepth[i] = -0.012; // Chamfered metallic mouth edge thickness
    } else if (NOSE_ARMOR_INDICES.has(i)) {
      reliefDepth[i] = 0.026; // Smooth sculpted nasal bridge armor
    } else if (NOSE_FLANK_INDICES.has(i)) {
      reliefDepth[i] = 0.018; // Feathered nose flank transition
    } else if (BROW_ARMOR_INDICES.has(i)) {
      reliefDepth[i] = 0.024; // Raised brow cowl overhang
    } else if (eyeDist[i] === 1) {
      reliefDepth[i] = 0.018; // Orbital rim armor ridge around socket
    } else if (CHEEK_ARMOR_INDICES.has(i)) {
      reliefDepth[i] = 0.02; // Protruding cheek armor plates
    } else if (JAW_CHIN_ARMOR_INDICES.has(i)) {
      reliefDepth[i] = 0.018; // Defined jaw & chin plate silhouette
    } else if (FACE_OVAL_INDICES.has(i)) {
      reliefDepth[i] = -0.006; // Tapered outer border thickness
    } else {
      reliefDepth[i] = 0.012;
    }
  }

  return {
    indices: new Uint16Array(indices),
    neighbors,
    eyeProximity,
    edgeFade,
    reliefDepth,
  };
}

export class UvHalfMaskSystem {
  public mesh: THREE.Mesh;
  private geo: THREE.BufferGeometry;
  private mat: THREE.MeshStandardMaterial;
  private steelTex: THREE.DataTexture;
  private envTex: THREE.DataTexture;
  private pmremTex: THREE.Texture | null = null;

  // Dedicated studio & energy lighting rig for PBR metal response
  private keyLight: THREE.DirectionalLight;
  private rimLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private handPointLight: THREE.PointLight;

  private rawPositions: Float32Array;
  private smoothPositions: Float32Array;
  private positions: Float32Array;
  private uvs: Float32Array;
  private neighbors: number[][];
  private reliefDepth: Float32Array;
  private halfMaskAttr: Float32Array;
  private fullMaskAttr: Float32Array;
  private hasHistory = false;
  private windingNormalized = false;
  private tmpVec = new THREE.Vector3();

  // 7-Stage Nanotech Transformation sequence (0.0 -> 1.0)
  private wipeProgress = 0;
  private wasEnabled = false;
  private nanoCount = 44;
  private nanoGeo: THREE.BufferGeometry;
  private nanoPos: Float32Array;
  private nanoCol: Float32Array;
  private nanoTex: THREE.DataTexture;
  private nanoPoints: THREE.Points;

  // Smooth Holographic Fresnel Energy Echo (NO visible wireframe in production)
  private echoMesh: THREE.Mesh;
  private echoGeo: THREE.BufferGeometry;
  private echoMat: THREE.ShaderMaterial;
  private echoLife = 0;
  private frameParity = 0;
  private qualityScale = 1.0;

  private customUniforms = {
    uSteelTex: { value: null as THREE.DataTexture | null },
    uWipe: { value: 1.0 },
    uOverdrive: { value: 0.0 },
    uMouthSurge: { value: 0.0 },
    uFullMode: { value: 0.0 },
    uTime: { value: 0.0 },
  };

  public setQualityScale(scale: number): void {
    this.qualityScale = THREE.MathUtils.clamp(scale, 0.4, 1.0);
  }

  public getAssemblyProgress(): number {
    return this.wipeProgress;
  }

  public initEnvironment(renderer: THREE.WebGLRenderer): void {
    if (this.pmremTex) return;
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    const rt = pmrem.fromEquirectangular(this.envTex);
    this.pmremTex = rt.texture;
    this.mat.envMap = this.pmremTex;
    this.mat.needsUpdate = true;
    pmrem.dispose();
  }

  constructor(scene: THREE.Scene) {
    const vertCount = 468;
    const topo = buildTesselationData();
    this.neighbors = topo.neighbors;
    this.reliefDepth = topo.reliefDepth;

    this.rawPositions = new Float32Array(vertCount * 3);
    this.smoothPositions = new Float32Array(vertCount * 3);
    this.positions = new Float32Array(vertCount * 3);
    this.uvs = new Float32Array(vertCount * 2);
    this.halfMaskAttr = new Float32Array(vertCount);
    this.fullMaskAttr = new Float32Array(vertCount);

    for (let i = 0; i < vertCount; i += 1) {
      this.halfMaskAttr[i] =
        EYE_RING_INDICES.has(i) || LOWER_MOUTH_OPEN_INDICES.has(i) ? 0.0 : 1.0;
      this.fullMaskAttr[i] =
        EYE_RING_INDICES.has(i) || INNER_LIPS_ONLY.has(i) ? 0.0 : 1.0;
    }

    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geo.setAttribute('uv', new THREE.BufferAttribute(this.uvs, 2));
    this.geo.setAttribute('aHalfMask', new THREE.BufferAttribute(this.halfMaskAttr, 1));
    this.geo.setAttribute('aFullMask', new THREE.BufferAttribute(this.fullMaskAttr, 1));
    this.geo.setAttribute('aEyeProx', new THREE.BufferAttribute(topo.eyeProximity, 1));
    this.geo.setAttribute('aEdgeFade', new THREE.BufferAttribute(topo.edgeFade, 1));
    this.geo.setAttribute('aRelief', new THREE.BufferAttribute(topo.reliefDepth, 1));
    this.geo.setIndex(new THREE.BufferAttribute(topo.indices, 1));

    this.steelTex = createSteelMaskArmorTexture();
    this.envTex = createProceduralStudioEnvTexture();
    this.customUniforms.uSteelTex.value = this.steelTex;

    // Controlled Three.js Lighting Rig for Physical Metal Response
    this.keyLight = new THREE.DirectionalLight('#f1f5f9', 1.85);
    this.keyLight.position.set(2.2, 3.0, 4.2);
    this.rimLight = new THREE.DirectionalLight('#94a3b8', 0.9);
    this.rimLight.position.set(-3.0, 1.2, 2.2);
    this.hemiLight = new THREE.HemisphereLight('#cbd5e1', '#080b0f', 0.48);
    this.handPointLight = new THREE.PointLight('#10b981', 0.0, 4.2, 1.6);
    scene.add(this.keyLight, this.rimLight, this.hemiLight, this.handPointLight);

    // Real Cook-Torrance GGX PBR Material with Studio IBL + Multi-Plate Shader Injection
    this.mat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      metalness: 0.92,
      roughness: 0.36,
      envMap: this.envTex,
      envMapIntensity: 1.32,
      transparent: true,
      opacity: 0.97,
      depthWrite: true,
      side: THREE.DoubleSide,
    });

    this.mat.onBeforeCompile = (shader) => {
      shader.uniforms.uSteelTex = this.customUniforms.uSteelTex;
      shader.uniforms.uWipe = this.customUniforms.uWipe;
      shader.uniforms.uOverdrive = this.customUniforms.uOverdrive;
      shader.uniforms.uMouthSurge = this.customUniforms.uMouthSurge;
      shader.uniforms.uFullMode = this.customUniforms.uFullMode;
      shader.uniforms.uTime = this.customUniforms.uTime;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `
          #include <common>
          attribute float aHalfMask;
          attribute float aFullMask;
          attribute float aEyeProx;
          attribute float aEdgeFade;
          attribute float aRelief;
          varying vec2 vFaceUv;
          varying float vHalfMask;
          varying float vFullMask;
          varying float vEyeProx;
          varying float vEdgeFade;
          varying float vRelief;
          `
        )
        .replace(
          '#include <uv_vertex>',
          `
          #include <uv_vertex>
          vFaceUv = uv;
          vHalfMask = aHalfMask;
          vFullMask = aFullMask;
          vEyeProx = aEyeProx;
          vEdgeFade = aEdgeFade;
          vRelief = aRelief;
          `
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `
          #include <common>
          uniform sampler2D uSteelTex;
          uniform float uWipe;
          uniform float uOverdrive;
          uniform float uMouthSurge;
          uniform float uFullMode;
          uniform float uTime;
          varying vec2 vFaceUv;
          varying float vHalfMask;
          varying float vFullMask;
          varying float vEyeProx;
          varying float vEdgeFade;
          varying float vRelief;
          `
        )
        .replace(
          '#include <map_fragment>',
          `
          #include <map_fragment>
          float cutoutMask = mix(vHalfMask, vFullMask, uFullMode);
          float cutoutAlpha = smoothstep(0.22, 0.78, cutoutMask);
          float silhouetteAlpha = smoothstep(0.04, 0.72, vEdgeFade);
          float maskAlpha = cutoutAlpha * silhouetteAlpha;
          if (maskAlpha < 0.02) discard;

          // 7-Stage Progressive Nanotechnology Suit-Up Sequence:
          // Forehead/Temples (0.12-0.40) -> Nose & Cheeks (0.32-0.68) -> Jaw & Chin (0.56-0.84)
          float dx = vFaceUv.x - 0.5;
          float ax = abs(dx);
          float topToBottom = clamp(1.0 - (vFaceUv.y - 0.08) / 0.85, 0.0, 1.0);
          float centerPull = clamp(1.0 - ax * 1.9, 0.0, 1.0);
          float plateOrder = topToBottom * 0.62 + centerPull * 0.38;
          float assemblyGate = mix(-0.08, 1.06, smoothstep(0.08, 0.86, uWipe));
          if (plateOrder > assemblyGate) discard;

          float assemblySeam = exp(-abs(plateOrder - assemblyGate) * 36.0) * (1.0 - smoothstep(0.84, 0.94, uWipe));

          // Multi-channel brushed gunmetal texture (R: brushed albedo, G: scratches, B: roughness)
          vec3 steelTexData = texture2D(uSteelTex, vFaceUv * vec2(2.3, 1.95)).rgb;
          float brushedAlbedo = steelTexData.r;
          float scratchDetail = steelTexData.g;
          float microRough = clamp(steelTexData.b, 0.16, 0.72);

          // Engineered Doctor Doom Faceplate Contours (razor-thin machined seams, curved anatomy)
          float axSmooth = sqrt(dx * dx + 0.0018); // Eliminates sharp V-crease at nose/forehead centerline

          // 1) Sculpted Nasal Bridge Armor (tapers around the nose only — never cuts into cheeks/lip)
          float noseFlankSdf = axSmooth - (0.048 + smoothstep(0.45, 0.72, vFaceUv.y) * 0.018);
          float noseBounds = smoothstep(0.42, 0.47, vFaceUv.y) * smoothstep(0.73, 0.67, vFaceUv.y);
          float noseSeam = smoothstep(0.0032, 0.0005, abs(noseFlankSdf)) * noseBounds;

          // 2) Forehead Brow Cowl Plate (gentle smooth arc above eye sockets)
          float browLineY = 0.75 - axSmooth * axSmooth * 0.45;
          float browSdf = vFaceUv.y - browLineY;
          float browSeam = smoothstep(0.0035, 0.0005, abs(browSdf)) * smoothstep(0.44, 0.08, ax);

          // 3) Swept Cheekbone-to-Temple Armor Seam (starts outside eye socket corner, sweeps toward jaw hinge)
          float cheekCurveX = 0.21 + smoothstep(0.58, 0.30, vFaceUv.y) * 0.11;
          float cheekSdf = axSmooth - cheekCurveX;
          float cheekBounds = smoothstep(0.24, 0.30, vFaceUv.y) * smoothstep(0.68, 0.60, vFaceUv.y);
          float cheekSeam = smoothstep(0.0034, 0.0005, abs(cheekSdf)) * cheekBounds;

          // 4) Articulated Chin / Jawline Hinge Seam (subtle lower jaw contour)
          float jawLineY = 0.27 + smoothstep(0.10, 0.34, axSmooth) * 0.14;
          float jawSdf = vFaceUv.y - jawLineY;
          float jawSeam = smoothstep(0.0032, 0.0005, abs(jawSdf)) * smoothstep(0.36, 0.09, ax);

          float allSeams = clamp(noseSeam + browSeam + cheekSeam + jawSeam, 0.0, 1.0);
          float seamBevel = (
            smoothstep(0.007, 0.001, abs(browSdf - 0.0035)) * smoothstep(0.44, 0.08, ax) +
            smoothstep(0.007, 0.001, abs(jawSdf - 0.0035)) * smoothstep(0.36, 0.09, ax) +
            smoothstep(0.007, 0.001, abs(cheekSdf - 0.0035)) * cheekBounds
          ) * 0.38;

          // Precision temple hinge fastener (subtle machined aged brass & gunmetal rivet)
          float pinDist = length(vec2(ax - 0.33, vFaceUv.y - 0.62) * vec2(1.0, 1.25));
          float pinRing = smoothstep(0.0028, 0.0, abs(pinDist - 0.015)) * 0.8;
          float pinCore = smoothstep(0.007, 0.004, pinDist) * 0.75;
          float pinRecess = smoothstep(0.021, 0.012, pinDist) * (1.0 - pinCore);
          float goldInlay = smoothstep(0.0022, 0.0, abs(cheekSdf - 0.004)) * cheekBounds * 0.28;
          float goldMask = clamp(pinRing + pinCore + goldInlay, 0.0, 1.0);

          // Base Material Blending: Dark Brushed Gunmetal + Aged Silver on Raised Contours + Oxidized Crevices
          vec3 darkGunmetal = vec3(0.09, 0.105, 0.12);
          vec3 agedSilver = vec3(0.44, 0.47, 0.51);
          float raisedFactor = clamp(smoothstep(0.012, 0.032, vRelief) * 0.65 + seamBevel * 0.55, 0.0, 1.0);
          vec3 metalAlbedo = mix(darkGunmetal, agedSilver, clamp(brushedAlbedo * 0.65 + raisedFactor * 0.48, 0.0, 1.0));
          metalAlbedo *= 1.0 - pinRecess * 0.45;
          metalAlbedo *= 1.0 - allSeams * 0.82; // Razor-sharp dark oxidized mechanical crevices

          // Mix subtle aged brass/gold mechanical details
          vec3 agedGold = vec3(0.66, 0.49, 0.18);
          metalAlbedo = mix(metalAlbedo, agedGold, goldMask * 0.78);

          // Deep dark eye socket & lip edge ambient darkening
          float socketDarken = 1.0 - vEyeProx * 0.68;
          float rimAO = smoothstep(0.22, 0.68, cutoutMask);
          float cavityAO = socketDarken * mix(0.42, 1.0, rimAO);

          diffuseColor.rgb = metalAlbedo * cavityAO;
          diffuseColor.a *= maskAlpha;
          `
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `
          #include <roughnessmap_fragment>
          // Smooth raised armor edges reflect cleaner; recessed seams & oxidized crevices stay rougher
          roughnessFactor = clamp(microRough * 0.68 + (1.0 - raisedFactor) * 0.14 + allSeams * 0.3, 0.16, 0.78);
          `
        )
        .replace(
          '#include <metalnessmap_fragment>',
          `
          #include <metalnessmap_fragment>
          metalnessFactor = mix(0.95, 0.62, allSeams);
          `
        )
        .replace(
          '#include <normal_fragment_maps>',
          `
          #include <normal_fragment_maps>
          // Crisp micro-bevel normal step along machined seams & fine scratches
          float seamGradX = sign(dx) * (cheekSeam * 0.48 + noseSeam * 0.42);
          float seamGradY = browSeam * 0.42 + jawSeam * 0.38;
          vec3 microBump = vec3((scratchDetail - 0.5) * 0.12 + seamGradX, (brushedAlbedo - 0.42) * 0.08 + seamGradY, 0.0);
          normal = normalize(normal + microBump * 0.34);
          `
        )
        .replace(
          '#include <emissivemap_fragment>',
          `
          #include <emissivemap_fragment>
          // Stage 5: Seam Lock Pulse (0.76 -> 0.92), Stage 7: Final Scan Pulse (0.88 -> 1.0)
          float lockPulse = exp(-pow((uWipe - 0.84) * 14.0, 2.0)) * allSeams * 0.85;
          float sweepY = mix(1.05, -0.1, smoothstep(0.88, 1.0, uWipe));
          float finalSweep = exp(-abs(vFaceUv.y - sweepY) * 24.0) * step(0.88, uWipe) * (1.0 - step(0.995, uWipe)) * 0.45;
          // Restrained emerald seam ignition during mouth energy surge / Sovereign Overdrive
          float seamEnergy = allSeams * (uMouthSurge * 0.38 + uOverdrive * 0.85);
          // Subtle green reflection inside deep eye sockets
          float eyeSocketGlow = pow(vEyeProx, 2.2) * (0.08 + uOverdrive * 0.22);

          totalEmissiveRadiance += vec3(0.06, 0.88, 0.52) * (assemblySeam * 1.2 + lockPulse + finalSweep + seamEnergy + eyeSocketGlow);
          `
        );
    };

    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.visible = false;
    this.mesh.renderOrder = 2;
    scene.add(this.mesh);

    // Stage 1-4 Metallic Nano-Particles forming around forehead, temples, cheeks & jaw during suit-up
    this.nanoPos = new Float32Array(this.nanoCount * 3);
    this.nanoCol = new Float32Array(this.nanoCount * 3);
    const emerald = new THREE.Color('#10B981');
    const silver = new THREE.Color('#CBD5E1');
    for (let i = 0; i < this.nanoCount; i += 1) {
      const c = i % 2 === 0 ? silver : emerald;
      this.nanoCol[i * 3] = c.r;
      this.nanoCol[i * 3 + 1] = c.g;
      this.nanoCol[i * 3 + 2] = c.b;
    }
    this.nanoGeo = new THREE.BufferGeometry();
    this.nanoGeo.setAttribute('position', new THREE.BufferAttribute(this.nanoPos, 3));
    this.nanoGeo.setAttribute('color', new THREE.BufferAttribute(this.nanoCol, 3));
    this.nanoTex = createGlowSpriteTexture();
    const nanoMat = new THREE.PointsMaterial({
      size: 0.055,
      map: this.nanoTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.nanoPoints = new THREE.Points(this.nanoGeo, nanoMat);
    this.nanoPoints.visible = false;
    this.nanoPoints.renderOrder = 3;
    scene.add(this.nanoPoints);

    // Smooth Holographic Fresnel Energy Echo (NO wireframe in production)
    this.echoGeo = new THREE.BufferGeometry();
    this.echoGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(vertCount * 3), 3));
    this.echoGeo.setIndex(new THREE.BufferAttribute(topo.indices, 1));
    this.echoMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uLife: { value: 0 },
      },
      vertexShader: `
        varying vec3 vNormalView;
        void main() {
          vNormalView = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec3 vNormalView;
        uniform float uLife;
        void main() {
          float fresnel = pow(1.0 - abs(vNormalView.z), 2.6);
          vec3 col = mix(vec3(0.05, 0.8, 0.48), vec3(0.92, 0.72, 0.24), fresnel * 0.3);
          float alpha = fresnel * uLife * 0.36;
          gl_FragColor = vec4(col * alpha, alpha);
        }
      `,
    });
    this.echoMesh = new THREE.Mesh(this.echoGeo, this.echoMat);
    this.echoMesh.visible = false;
    scene.add(this.echoMesh);
  }

  public setDebugWireframe(enabled: boolean): void {
    this.mat.wireframe = enabled;
  }

  public triggerAstralEcho(): void {
    const srcPos = this.positions;
    const dstAttr = this.echoGeo.attributes.position as THREE.BufferAttribute;
    const dst = dstAttr.array as Float32Array;
    let hasCoords = false;
    for (let i = 0; i < srcPos.length; i += 1) {
      if (srcPos[i] !== 0) hasCoords = true;
      dst[i] = srcPos[i];
    }
    if (!hasCoords) return;

    dstAttr.needsUpdate = true;
    this.echoGeo.computeVertexNormals();
    this.echoMesh.position.set(0, 0, 0.05);
    this.echoMesh.scale.setScalar(1.0);
    this.echoMesh.visible = true;
    this.echoLife = 1.0;
  }

  public update(
    rawLandmarks: Array<{ x: number; y: number; z?: number }> | null,
    videoAspect: number,
    viewAspect: number,
    spanX: number,
    spanY: number,
    enabled: boolean,
    style: MaskStyle,
    handLightPos: THREE.Vector3,
    handLightIntensity: number,
    overdriveStrength: number,
    mouthSurge: number,
    timeSec: number,
    dt: number
  ): void {
    if (this.echoLife > 0) {
      this.echoLife = Math.max(0, this.echoLife - dt * 1.25);
      this.echoMesh.position.z += dt * 2.6;
      this.echoMesh.scale.addScalar(dt * 0.35);
      this.echoMat.uniforms.uLife.value = this.echoLife;
      if (this.echoLife <= 0) {
        this.echoMesh.visible = false;
      }
    }

    if (enabled && !this.wasEnabled) {
      this.wipeProgress = 0;
      this.hasHistory = false;
    }
    this.wasEnabled = enabled;

    if (enabled) {
      // Smooth ~1.7s 7-stage nanotech assembly progression
      this.wipeProgress = Math.min(1.0, this.wipeProgress + dt * 0.6);
    }

    if (!enabled || !rawLandmarks || rawLandmarks.length < 468) {
      this.mesh.visible = false;
      this.nanoPoints.visible = false;
      this.handPointLight.intensity = 0;
      this.hasHistory = false;
      return;
    }

    this.mesh.visible = true;

    // 1. Perspective-exact coordinate conversion (zero allocations)
    let avgMotion = 0;
    for (let i = 0; i < 468; i += 1) {
      const lm = rawLandmarks[i];
      mapCoverPointInto(
        this.tmpVec,
        lm.x,
        lm.y,
        lm.z || 0,
        videoAspect,
        viewAspect,
        spanX,
        spanY,
        0.1,
        0.85
      );
      const i3 = i * 3;
      this.rawPositions[i3] = this.tmpVec.x;
      this.rawPositions[i3 + 1] = this.tmpVec.y;
      this.rawPositions[i3 + 2] = this.tmpVec.z;
      if (this.hasHistory) {
        avgMotion +=
          Math.abs(this.tmpVec.x - this.smoothPositions[i3]) +
          Math.abs(this.tmpVec.y - this.smoothPositions[i3 + 1]);
      }
    }

    // 2. Adaptive temporal EMA jitter smoothing (rock-solid stillness, immediate head turn response)
    if (!this.hasHistory) {
      this.smoothPositions.set(this.rawPositions);
      this.hasHistory = true;
    } else {
      const meanDelta = avgMotion / 468;
      const emaAlpha = THREE.MathUtils.clamp(0.36 + meanDelta * 14.0, 0.36, 0.94);
      const invAlpha = 1 - emaAlpha;
      for (let k = 0; k < 468 * 3; k += 1) {
        this.smoothPositions[k] = this.smoothPositions[k] * invAlpha + this.rawPositions[k] * emaAlpha;
      }
    }

    // 3. Lightweight interior Laplacian smoothing (eliminates raw triangle ridges)
    for (let i = 0; i < 468; i += 1) {
      const i3 = i * 3;
      const nbs = this.neighbors[i];
      if (
        EYE_RING_INDICES.has(i) ||
        LOWER_MOUTH_OPEN_INDICES.has(i) ||
        FACE_OVAL_INDICES.has(i) ||
        nbs.length === 0
      ) {
        this.positions[i3] = this.smoothPositions[i3];
        this.positions[i3 + 1] = this.smoothPositions[i3 + 1];
        this.positions[i3 + 2] = this.smoothPositions[i3 + 2];
      } else {
        let sx = 0;
        let sy = 0;
        let sz = 0;
        for (let n = 0; n < nbs.length; n += 1) {
          const nb3 = nbs[n] * 3;
          sx += this.smoothPositions[nb3];
          sy += this.smoothPositions[nb3 + 1];
          sz += this.smoothPositions[nb3 + 2];
        }
        const inv = 1 / nbs.length;
        this.positions[i3] = this.smoothPositions[i3] * 0.72 + sx * inv * 0.28;
        this.positions[i3 + 1] = this.smoothPositions[i3 + 1] * 0.72 + sy * inv * 0.28;
        this.positions[i3 + 2] = this.smoothPositions[i3 + 2] * 0.74 + sz * inv * 0.26;
      }
    }

    // 4. Rigid skull-anchored canonical frame (unaffected by mouth open / jaw drop!)
    const bridgeIdx = 6 * 3;
    const lCheekIdx = 234 * 3;
    const rCheekIdx = 454 * 3;
    const lEyeIdx = 33 * 3;
    const rEyeIdx = 263 * 3;
    const topIdx = 10 * 3;

    const bx = this.positions[bridgeIdx];
    const by = this.positions[bridgeIdx + 1];
    const bz = this.positions[bridgeIdx + 2];

    let rx = this.positions[rCheekIdx] - this.positions[lCheekIdx];
    let ry = this.positions[rCheekIdx + 1] - this.positions[lCheekIdx + 1];
    const faceW = Math.hypot(rx, ry) || 1;
    rx /= faceW;
    ry /= faceW;

    // Rigid skull height vector from nose bridge -> forehead (zero jaw deformation stretch!)
    let ux = this.positions[topIdx] - bx;
    let uy = this.positions[topIdx + 1] - by;
    const upperH = Math.hypot(ux, uy) || 1;
    ux /= upperH;
    uy /= upperH;

    const eyeSpanWorld = Math.hypot(
      this.positions[rEyeIdx] - this.positions[lEyeIdx],
      this.positions[rEyeIdx + 1] - this.positions[lEyeIdx + 1]
    );
    const faceScale = THREE.MathUtils.clamp(faceW * 0.9, 0.55, 2.2);
    const rigidHeightRef = Math.max(faceW * 1.18, eyeSpanWorld * 1.95);

    // 5. Apply 3D Physical Armor Plate Relief along smooth outward head vector
    const headCx = bx;
    const headCy = by - faceW * 0.08;
    const headCz = bz - faceW * 0.58;
    for (let i = 0; i < 468; i += 1) {
      const i3 = i * 3;
      const rel = this.reliefDepth[i] * faceScale;
      const vx = this.positions[i3] - headCx;
      const vy = this.positions[i3 + 1] - headCy;
      const vz = this.positions[i3 + 2] - headCz;
      const vLen = Math.hypot(vx, vy, vz) || 1;
      this.positions[i3] += (vx / vLen) * rel;
      this.positions[i3 + 1] += (vy / vLen) * rel;
      this.positions[i3 + 2] += (vz / vLen) * rel;

      // Rigid skull UVs (forehead, nose, cheeks never stretch when speaking!)
      const dx = this.positions[i3] - bx;
      const dy = this.positions[i3 + 1] - by;
      const projX = (dx * rx + dy * ry) / faceW;
      const projY = (dx * ux + dy * uy) / rigidHeightRef;
      this.uvs[i * 2] = projX + 0.5;
      this.uvs[i * 2 + 1] = projY + 0.58;
    }

    // 6. Ensure 100% consistent outward triangle winding once
    if (!this.windingNormalized) {
      this.windingNormalized = true;
      const idxAttr = this.geo.getIndex();
      if (idxAttr) {
        const arr = idxAttr.array as Uint16Array;
        for (let t = 0; t < arr.length; t += 3) {
          const ia = arr[t] * 3;
          const ib = arr[t + 1] * 3;
          const ic = arr[t + 2] * 3;
          const ax = this.positions[ia];
          const ay = this.positions[ia + 1];
          const az = this.positions[ia + 2];
          const ux1 = this.positions[ib] - ax;
          const uy1 = this.positions[ib + 1] - ay;
          const uz1 = this.positions[ib + 2] - az;
          const vx1 = this.positions[ic] - ax;
          const vy1 = this.positions[ic + 1] - ay;
          const vz1 = this.positions[ic + 2] - az;
          const nx = uy1 * vz1 - uz1 * vy1;
          const ny = uz1 * vx1 - ux1 * vz1;
          const nz = ux1 * vy1 - uy1 * vx1;
          const ox = (ax + this.positions[ib] + this.positions[ic]) / 3 - headCx;
          const oy = (ay + this.positions[ib + 1] + this.positions[ic + 1]) / 3 - headCy;
          const oz = (az + this.positions[ib + 2] + this.positions[ic + 2]) / 3 - headCz;
          if (nx * ox + ny * oy + nz * oz < 0) {
            const tmp = arr[t + 1];
            arr[t + 1] = arr[t + 2];
            arr[t + 2] = tmp;
          }
        }
        idxAttr.needsUpdate = true;
        const echoIdxAttr = this.echoGeo.getIndex();
        if (echoIdxAttr) {
          (echoIdxAttr.array as Uint16Array).set(arr);
          echoIdxAttr.needsUpdate = true;
        }
      }
    }

    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.uv.needsUpdate = true;
    this.frameParity = (this.frameParity + 1) % 2;
    if (this.qualityScale >= 0.75 || this.frameParity === 0) {
      this.geo.computeVertexNormals();
    }

    // 7. Nanotech assembly particles concentrated along forehead/temples first, sweeping downward
    if (this.wipeProgress < 0.88) {
      this.nanoPoints.visible = true;
      (this.nanoPoints.material as THREE.PointsMaterial).opacity =
        Math.min(1, this.wipeProgress * 6) * (1 - this.wipeProgress / 0.88) * 0.78;
      const spread = (1 - this.wipeProgress) * 0.24 * faceScale;
      const bandTop = Math.max(0, Math.floor((1 - this.wipeProgress) * 140));
      for (let p = 0; p < this.nanoCount; p += 1) {
        const sampleIdx = ((bandTop + p * 9) % 468) * 3;
        const angle = timeSec * 5.0 + p * 0.85;
        this.nanoPos[p * 3] = this.positions[sampleIdx] + Math.cos(angle) * spread;
        this.nanoPos[p * 3 + 1] = this.positions[sampleIdx + 1] + Math.sin(angle) * spread * 0.7;
        this.nanoPos[p * 3 + 2] = this.positions[sampleIdx + 2] + 0.035;
      }
      this.nanoGeo.attributes.position.needsUpdate = true;
    } else {
      this.nanoPoints.visible = false;
    }

    // Real-time hand emerald bounce PointLight illuminating metallic plates
    this.handPointLight.position.copy(handLightPos);
    this.handPointLight.intensity = handLightIntensity * 1.45 + overdriveStrength * 0.65;

    this.customUniforms.uOverdrive.value = overdriveStrength;
    this.customUniforms.uMouthSurge.value = mouthSurge;
    this.customUniforms.uWipe.value = this.wipeProgress;
    this.customUniforms.uFullMode.value = style === 'full' ? 1.0 : 0.0;
    this.customUniforms.uTime.value = timeSec;
  }

  public dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
    this.steelTex.dispose();
    this.envTex.dispose();
    this.pmremTex?.dispose();
    this.nanoGeo.dispose();
    (this.nanoPoints.material as THREE.Material).dispose();
    this.nanoTex.dispose();
    this.echoGeo.dispose();
    this.echoMat.dispose();
  }
}
