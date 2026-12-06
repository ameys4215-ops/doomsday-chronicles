import * as THREE from 'three';
import { FaceLandmarker } from '@mediapipe/tasks-vision';
import { createSteelMaskArmorTexture } from './proceduralTextures';
import { mapCoverPoint } from './visionTracker';

export type MaskStyle = 'half' | 'full' | 'variant_split';

const EYE_RING_INDICES = new Set([
  33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246,
  362, 382, 381, 380, 374, 373, 390, 249, 263, 466, 388, 387, 386, 385, 384, 398,
]);

const LOWER_MOUTH_OPEN_INDICES = new Set([
  0, 13, 14, 17, 37, 39, 40, 61, 78, 80, 81, 82, 84, 87, 88, 91, 95, 146,
  178, 181, 185, 191, 267, 269, 270, 291, 308, 310, 311, 312, 314, 317, 318,
  321, 324, 375, 402, 405, 409, 415, 57, 43, 106, 182, 83, 18, 313, 406, 335, 273, 287,
]);

const INNER_LIPS_ONLY = new Set([
  13, 14, 78, 191, 80, 81, 82, 312, 311, 310, 415, 308, 324, 318, 402, 317, 87, 178, 88, 95,
]);

function buildTesselationIndices(): Uint16Array {
  const conns = FaceLandmarker.FACE_LANDMARKS_TESSELATION;
  const adj: Map<number, Set<number>> = new Map();

  for (let i = 0; i < conns.length; i += 1) {
    const { start, end } = conns[i];
    if (start >= 468 || end >= 468) continue;
    if (!adj.has(start)) adj.set(start, new Set());
    if (!adj.has(end)) adj.set(end, new Set());
    adj.get(start)!.add(end);
    adj.get(end)!.add(start);
  }

  const seen = new Set<string>();
  const indices: number[] = [];

  adj.forEach((neighborsA, a) => {
    neighborsA.forEach((b) => {
      if (b <= a) return;
      const neighborsB = adj.get(b);
      if (!neighborsB) return;
      neighborsA.forEach((c) => {
        if (c <= b) return;
        if (neighborsB.has(c)) {
          const key = `${a}_${b}_${c}`;
          if (!seen.has(key)) {
            seen.add(key);
            indices.push(a, b, c);
          }
        }
      });
    });
  });

  return new Uint16Array(indices);
}

export class UvHalfMaskSystem {
  public mesh: THREE.Mesh;
  private geo: THREE.BufferGeometry;
  private mat: THREE.ShaderMaterial;
  private steelTex: THREE.DataTexture;
  private positions: Float32Array;
  private uvs: Float32Array;
  private halfMaskAttr: Float32Array;
  private fullMaskAttr: Float32Array;

  // Nanotech suit-up wipe progress
  private wipeProgress = 0;
  private wasEnabled = false;

  // Astral Knockback Echo Mesh (launched forward along +Z on Incursion Clash)
  private echoMesh: THREE.Mesh;
  private echoGeo: THREE.BufferGeometry;
  private echoMat: THREE.MeshBasicMaterial;
  private echoLife = 0;

  constructor(scene: THREE.Scene) {
    const vertCount = 468;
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

    const indices = buildTesselationIndices();
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geo.setAttribute('uv', new THREE.BufferAttribute(this.uvs, 2));
    this.geo.setAttribute('aHalfMask', new THREE.BufferAttribute(this.halfMaskAttr, 1));
    this.geo.setAttribute('aFullMask', new THREE.BufferAttribute(this.fullMaskAttr, 1));
    this.geo.setIndex(new THREE.BufferAttribute(indices, 1));

    this.steelTex = createSteelMaskArmorTexture();
    this.mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: true,
      side: THREE.DoubleSide,
      uniforms: {
        uSteelTex: { value: this.steelTex },
        uOpacity: { value: 0.92 },
        uHandLightPos: { value: new THREE.Vector3(1.5, 0, 1.0) },
        uHandLightIntensity: { value: 0.0 },
        uOverdrive: { value: 0.0 },
        uWipe: { value: 1.0 },
        uFullMode: { value: 0.0 },
        uVariantSplit: { value: 0.0 },
        uTime: { value: 0.0 },
      },
      vertexShader: `
        attribute float aHalfMask;
        attribute float aFullMask;
        varying vec2 vUv;
        varying vec3 vNormalView;
        varying vec3 vWorldPos;
        varying float vHalfMask;
        varying float vFullMask;

        void main() {
          vUv = uv;
          vHalfMask = aHalfMask;
          vFullMask = aFullMask;
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vWorldPos = worldPos.xyz;
          vNormalView = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: `
        uniform sampler2D uSteelTex;
        uniform float uOpacity;
        uniform vec3 uHandLightPos;
        uniform float uHandLightIntensity;
        uniform float uOverdrive;
        uniform float uWipe;
        uniform float uFullMode;
        uniform float uVariantSplit;
        uniform float uTime;

        varying vec2 vUv;
        varying vec3 vNormalView;
        varying vec3 vWorldPos;
        varying float vHalfMask;
        varying float vFullMask;

        void main() {
          float rawMask = mix(vHalfMask, vFullMask, uFullMode);
          float mask = smoothstep(0.28, 0.85, rawMask);
          if (mask < 0.02) discard;

          // Nanotech Suit-Up Wipe from outer temples inward across nose bridge
          float distFromCenter = abs(vUv.x - 0.5) * 2.0; // 0 at center, 1 at temples
          float wipeFront = mix(1.18, -0.05, uWipe);
          if (distFromCenter < wipeFront) discard;
          float wipeGlow = exp(-abs(distFromCenter - wipeFront) * 22.0) * (1.0 - smoothstep(0.88, 1.0, uWipe));

          // Half-Face Variant Split-Reality Tear (left side Stark cyan wireframe, right side Doom steel)
          if (uVariantSplit > 0.5 && vWorldPos.x < 0.0) {
            float hexWire = step(0.86, sin(vUv.x * 48.0)) + step(0.86, sin(vUv.y * 48.0));
            float tearRim = exp(-abs(vWorldPos.x) * 24.0);
            vec3 starkCol = vec3(0.22, 0.78, 0.98) * (0.28 + hexWire * 0.45) + vec3(0.98, 0.82, 0.3) * tearRim;
            gl_FragColor = vec4(starkCol, mask * (0.26 + hexWire * 0.35 + tearRim * 0.8));
            return;
          }

          vec3 N = normalize(vNormalView);
          if (!gl_FrontFacing) N = -N;

          vec3 steel = texture2D(uSteelTex, vUv * 2.2).rgb;

          vec3 keyDir = normalize(vec3(0.45, 0.65, 0.75));
          vec3 viewDir = normalize(vec3(0.0, 0.0, 1.0));

          float diff = max(dot(N, keyDir), 0.0);
          vec3 halfVec = normalize(keyDir + viewDir);
          float spec = pow(max(dot(N, halfVec), 0.0), 28.0);
          float fresnel = pow(1.0 - max(dot(N, viewDir), 0.0), 2.5);

          // Fractured Overdrive Energy Cracks through steel seams
          float crackPattern = abs(sin(vUv.x * 22.0 + sin(vUv.y * 18.0 + uTime * 2.0)));
          float overdriveCracks = smoothstep(0.06, 0.0, crackPattern) * uOverdrive * 1.4;

          vec3 handVec = uHandLightPos - vWorldPos;
          float handDist = length(handVec) + 0.35;
          vec3 handDir = normalize(handVec);
          float handDiff = max(dot(N, handDir), 0.0);
          vec3 handHalf = normalize(handDir + viewDir);
          float handSpec = pow(max(dot(N, handHalf), 0.0), 18.0);
          float handAtten = uHandLightIntensity / (handDist * handDist);

          vec3 col = steel * (0.28 + diff * 0.72) + vec3(0.85, 0.9, 0.96) * spec * 0.55;
          col += vec3(0.06, 0.72, 0.5) * fresnel * (0.35 + uOverdrive * 0.65);
          col += vec3(0.08, 0.92, 0.55) * (handDiff * 0.45 + handSpec * 0.85) * handAtten;
          col += vec3(0.1, 0.95, 0.6) * (wipeGlow * 2.0 + overdriveCracks);

          // Glowing emerald/gold tear rim in Variant Split mode
          if (uVariantSplit > 0.5) {
            float tearRim = exp(-abs(vWorldPos.x) * 22.0);
            col += vec3(0.98, 0.85, 0.35) * tearRim * 1.5;
          }

          float rimDark = smoothstep(0.28, 0.62, rawMask);
          col *= mix(0.42, 1.0, rimDark);

          gl_FragColor = vec4(col, mask * uOpacity);
        }
      `,
    });

    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.visible = false;
    scene.add(this.mesh);

    // Astral Knockback Echo Mesh
    this.echoGeo = new THREE.BufferGeometry();
    this.echoGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(vertCount * 3), 3));
    this.echoGeo.setIndex(new THREE.BufferAttribute(indices, 1));
    this.echoMat = new THREE.MeshBasicMaterial({
      color: 0x10b981,
      wireframe: true,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.echoMesh = new THREE.Mesh(this.echoGeo, this.echoMat);
    this.echoMesh.visible = false;
    scene.add(this.echoMesh);
  }

  public triggerAstralEcho(): void {
    const srcPos = this.positions;
    const dstAttr = this.echoGeo.attributes.position as THREE.BufferAttribute;
    const dst = dstAttr.array as Float32Array;
    // Copy current tracked face landmarks (or fallback canonical ring if no AR face)
    let hasCoords = false;
    for (let i = 0; i < srcPos.length; i += 1) {
      if (srcPos[i] !== 0) hasCoords = true;
      dst[i] = srcPos[i];
    }
    if (!hasCoords) return;

    dstAttr.needsUpdate = true;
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
    timeSec: number,
    dt: number
  ): void {
    // Animate Astral Knockback Echo even if mask is hidden
    if (this.echoLife > 0) {
      this.echoLife = Math.max(0, this.echoLife - dt * 1.15);
      this.echoMesh.position.z += dt * 3.2;
      this.echoMesh.scale.addScalar(dt * 0.45);
      this.echoMat.opacity = this.echoLife * 0.55;
      if (this.echoLife <= 0) {
        this.echoMesh.visible = false;
      }
    }

    if (enabled && !this.wasEnabled) {
      this.wipeProgress = 0; // Trigger nanotech suit-up wipe animation!
    }
    this.wasEnabled = enabled;

    if (enabled) {
      this.wipeProgress = Math.min(1.0, this.wipeProgress + dt * 1.1);
    }

    if (!enabled || !rawLandmarks || rawLandmarks.length < 468) {
      this.mesh.visible = false;
      return;
    }

    this.mesh.visible = true;
    const nose = rawLandmarks[1];
    const leftCheek = rawLandmarks[234];
    const rightCheek = rawLandmarks[454];
    const faceWidth = Math.max(
      0.1,
      Math.hypot(rightCheek.x - leftCheek.x, rightCheek.y - leftCheek.y)
    );

    for (let i = 0; i < 468; i += 1) {
      const lm = rawLandmarks[i];
      const pt = mapCoverPoint(
        lm.x,
        lm.y,
        lm.z || 0,
        videoAspect,
        viewAspect,
        spanX,
        spanY,
        0.11
      );
      this.positions[i * 3] = pt.x;
      this.positions[i * 3 + 1] = pt.y;
      this.positions[i * 3 + 2] = pt.z;

      this.uvs[i * 2] = (lm.x - nose.x) / faceWidth + 0.5;
      this.uvs[i * 2 + 1] = (lm.y - nose.y) / faceWidth + 0.5;
    }

    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.uv.needsUpdate = true;
    this.geo.computeVertexNormals();

    this.mat.uniforms.uHandLightPos.value.copy(handLightPos);
    this.mat.uniforms.uHandLightIntensity.value = handLightIntensity;
    this.mat.uniforms.uOverdrive.value = overdriveStrength;
    this.mat.uniforms.uWipe.value = this.wipeProgress;
    this.mat.uniforms.uFullMode.value = style === 'full' ? 1.0 : 0.0;
    this.mat.uniforms.uVariantSplit.value = style === 'variant_split' ? 1.0 : 0.0;
    this.mat.uniforms.uTime.value = timeSec;
  }

  public dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
    this.steelTex.dispose();
    this.echoGeo.dispose();
    this.echoMat.dispose();
  }
}
