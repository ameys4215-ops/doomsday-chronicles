import * as THREE from 'three';
import { createGlowSpriteTexture } from './proceduralTextures';
import { HandGesture } from './visionTracker';

function createMandalaShaderMaterial(isInnerLayer: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uPrimary: { value: new THREE.Color(isInnerLayer ? '#FDE68A' : '#F59E0B') },
      uSecondary: { value: new THREE.Color(isInnerLayer ? '#34D399' : '#D97706') },
      uDir: { value: isInnerLayer ? -1.0 : 1.0 },
      uTimeTwist: { value: 0 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec2 vUv;
      uniform float uTime;
      uniform float uOpacity;
      uniform vec3 uPrimary;
      uniform vec3 uSecondary;
      uniform float uDir;
      uniform float uTimeTwist;

      mat2 rot(float a) {
        float c = cos(a);
        float s = sin(a);
        return mat2(c, -s, s, c);
      }

      float sdBox(vec2 p, vec2 b) {
        vec2 d = abs(p) - b;
        return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
      }

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.0) discard;

        float a = atan(p.y, p.x);
        float spinTime = uTime + uTimeTwist * 2.2;

        float ringOuter = smoothstep(0.018, 0.0, abs(r - 0.93));
        float ringRim = smoothstep(0.012, 0.0, abs(r - 0.88));
        float ringMid = smoothstep(0.016, 0.0, abs(r - 0.74));
        float ringInner = smoothstep(0.014, 0.0, abs(r - 0.48));
        float ringCore = smoothstep(0.012, 0.0, abs(r - 0.22));

        vec2 p1 = rot(spinTime * 0.72 * uDir) * p;
        vec2 p2 = rot(spinTime * 0.72 * uDir + 0.785398) * p;
        float sq1 = smoothstep(0.016, 0.0, abs(sdBox(p1, vec2(0.53))));
        float sq2 = smoothstep(0.016, 0.0, abs(sdBox(p2, vec2(0.53))));

        // 12-hour Time-Stone clock ticks when wrist twists
        float clockTicks = step(0.86, cos((a - uTimeTwist) * 12.0)) *
                           smoothstep(0.58, 0.6, r) * smoothstep(0.72, 0.7, r) *
                           clamp(abs(uTimeTwist) * 1.4, 0.0, 1.0);

        float runeAngle = a + spinTime * 0.45 * uDir;
        float runeBand = smoothstep(0.74, 0.76, r) * smoothstep(0.88, 0.86, r);
        float runeGlyph = step(0.42, sin(runeAngle * 28.0)) * step(0.2, cos(runeAngle * 10.0 + r * 30.0));
        float runes = runeBand * runeGlyph * 0.95;

        float rays = pow(abs(cos((a - spinTime * 0.4 * uDir) * 6.0)), 16.0) * smoothstep(0.92, 0.22, r) * 0.6;

        float goldMask = ringOuter + ringRim * 0.85 + sq1 + sq2 + runes + rays * 0.72;
        float innerMask = ringMid + ringInner + ringCore + clockTicks * 1.15;

        vec3 color = uPrimary * goldMask * 1.15 + uSecondary * innerMask * 0.95;
        float coreGlow = exp(-r * 5.2) * 0.22;
        color += mix(uPrimary, vec3(1.0, 0.95, 0.82), 0.35) * coreGlow;

        float alpha = clamp((goldMask + innerMask + coreGlow) * uOpacity, 0.0, 0.95);
        gl_FragColor = vec4(color * alpha * 1.05, alpha);
      }
    `,
  });
}

function createClawCoreShaderMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec2 vUv;
      uniform float uTime;
      uniform float uOpacity;

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.0) discard;

        float a = atan(p.y, p.x);
        float vortex = sin(a * 5.0 - r * 14.0 + uTime * 9.0) * 0.5 + 0.5;
        float core = exp(-r * r * 14.0) * 1.35;
        float corona = exp(-r * 3.8) * (0.6 + vortex * 0.65);
        float compressedRing = smoothstep(0.055, 0.0, abs(r - 0.52 + sin(a * 4.0 + uTime * 6.0) * 0.04)) * 0.9;
        float fade = smoothstep(1.0, 0.35, r);

        vec3 col = vec3(0.06, 0.92, 0.55) * (corona + compressedRing)
                 + vec3(0.86, 1.0, 0.93) * core
                 + vec3(0.96, 0.72, 0.2) * compressedRing * 0.35;

        float alpha = clamp((core + corona + compressedRing) * fade * uOpacity, 0.0, 1.0);
        gl_FragColor = vec4(col * alpha * 1.45, alpha);
      }
    `,
  });
}

function createRiftPortalMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 1.0 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec2 vUv;
      uniform float uTime;
      uniform float uOpacity;

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        vec2 ep = p * vec2(1.45, 0.85);
        float r = length(ep);
        if (r > 1.0) discard;

        float a = atan(ep.y, ep.x);
        float swirl = sin(a * 6.0 - r * 14.0 + uTime * 5.0) * 0.5 + 0.5;
        float rim = smoothstep(0.18, 0.0, abs(r - 0.72 + swirl * 0.07));
        float voidCore = smoothstep(0.75, 0.15, r) * 0.35;
        float filaments = pow(swirl, 3.0) * smoothstep(0.92, 0.2, r) * 0.7;

        vec3 col = vec3(0.06, 0.85, 0.52) * (rim * 1.6 + filaments) +
                   vec3(0.98, 0.82, 0.28) * rim * 0.45 +
                   vec3(0.02, 0.22, 0.14) * voidCore;
        float alpha = clamp((rim + filaments * 0.75 + voidCore) * uOpacity, 0.0, 1.0);
        gl_FragColor = vec4(col * alpha, alpha);
      }
    `,
  });
}

function createShockwaveMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uProgress: { value: 1.0 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec2 vUv;
      uniform float uProgress;
      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        float ringR = mix(0.1, 0.95, uProgress);
        float band = smoothstep(0.1, 0.0, abs(r - ringR));
        float fade = (1.0 - uProgress);
        vec3 col = mix(vec3(0.06, 0.85, 0.52), vec3(0.98, 0.8, 0.24), band * 0.4);
        float alpha = band * fade * 1.2;
        gl_FragColor = vec4(col * alpha * 1.5, alpha);
      }
    `,
  });
}

export interface HandMagicInput {
  active: boolean;
  gesture: HandGesture;
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  scale?: number;
  fingerPoints?: THREE.Vector3[];
  pinchPosition?: THREE.Vector3;
  palmRoll?: number;
  curlAmount?: number;
}

interface FloatingRift {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  age: number;
  maxAge: number;
}

class HandMagicChannel {
  public group = new THREE.Group();

  private outerMat: THREE.ShaderMaterial;
  private innerMat: THREE.ShaderMaterial;
  private baseMat: THREE.ShaderMaterial;
  private outerDisc: THREE.Mesh;
  private innerDisc: THREE.Mesh;
  private baseDisc: THREE.Mesh;
  private clawCoreMat: THREE.ShaderMaterial;
  private clawCoreMesh: THREE.Mesh;
  private orbitPoints: THREE.Points;
  private orbitGeo: THREE.BufferGeometry;
  private orbitCount = 56;
  private lightningGroup = new THREE.Group();
  private glowBoltMat: THREE.MeshBasicMaterial;
  private coreBoltMat: THREE.MeshBasicMaterial;
  private sparkTex: THREE.DataTexture;
  private shieldBlend = 0;
  private clawBlend = 0;
  private smoothScale = 1.0;
  private lastBoltRefresh = 0;
  private wasPinching = false;
  private prevPos = new THREE.Vector3();
  private hasPrevPos = false;
  private qualityScale = 1.0;

  public setQualityScale(scale: number): void {
    this.qualityScale = THREE.MathUtils.clamp(scale, 0.4, 1.0);
    this.orbitGeo.setDrawRange(0, Math.max(18, Math.round(this.orbitCount * this.qualityScale)));
  }

  constructor(parent: THREE.Scene) {
    this.outerMat = createMandalaShaderMaterial(false);
    this.innerMat = createMandalaShaderMaterial(true);
    this.baseMat = createMandalaShaderMaterial(false);
    this.clawCoreMat = createClawCoreShaderMaterial();

    const discGeo = new THREE.PlaneGeometry(1.38, 1.38);
    this.outerDisc = new THREE.Mesh(discGeo, this.outerMat);
    this.outerDisc.position.z = 0.02;
    this.innerDisc = new THREE.Mesh(discGeo, this.innerMat);
    this.innerDisc.position.z = 0.085;
    this.innerDisc.scale.setScalar(0.72);
    // Back depth ring seated closer to palm surface for 3D parallax
    this.baseDisc = new THREE.Mesh(discGeo, this.baseMat);
    this.baseDisc.position.z = -0.04;
    this.baseDisc.scale.setScalar(0.5);

    this.clawCoreMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 0.95), this.clawCoreMat);
    this.clawCoreMesh.position.z = 0.05;
    this.clawCoreMesh.visible = false;

    const count = this.orbitCount;
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i += 1) {
      const a = (i / count) * Math.PI * 2;
      const rad = 0.56 + Math.random() * 0.28;
      pos[i * 3] = Math.cos(a) * rad;
      pos[i * 3 + 1] = Math.sin(a) * rad;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 0.16;
    }
    this.orbitGeo = new THREE.BufferGeometry();
    this.orbitGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.sparkTex = createGlowSpriteTexture();
    const orbitMat = new THREE.PointsMaterial({
      size: 0.075,
      map: this.sparkTex,
      color: 0xfbbf24,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.orbitPoints = new THREE.Points(this.orbitGeo, orbitMat);

    this.glowBoltMat = new THREE.MeshBasicMaterial({
      color: 0x10b981,
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });

    this.coreBoltMat = new THREE.MeshBasicMaterial({
      color: 0xecfdf5,
      transparent: true,
      opacity: 0.98,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });

    this.group.add(this.baseDisc, this.outerDisc, this.innerDisc, this.clawCoreMesh, this.orbitPoints, this.lightningGroup);
    parent.add(this.group);
  }

  private rebuildLightningBolts(fingerPoints?: THREE.Vector3[], isClaw = false): void {
    this.lightningGroup.children.forEach((child) => {
      (child as THREE.Mesh).geometry?.dispose();
    });
    this.lightningGroup.clear();

    if (fingerPoints && fingerPoints.length >= 4) {
      for (let f = 0; f < fingerPoints.length - 1; f += 1) {
        const a = fingerPoints[f].clone().sub(this.group.position);
        const b = fingerPoints[f + 1].clone().sub(this.group.position);
        const mid = a.clone().lerp(b, 0.5);
        const spread = isClaw ? 0.09 : 0.14;
        mid.x += (Math.random() - 0.5) * spread;
        mid.y += (Math.random() - 0.5) * spread;
        mid.z += (Math.random() - 0.5) * 0.11;
        const curve = new THREE.CatmullRomCurve3([a, mid, b]);
        this.lightningGroup.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 8, isClaw ? 0.022 : 0.018, 4, false), this.glowBoltMat));
        this.lightningGroup.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 8, 0.006, 4, false), this.coreBoltMat));
      }
    }

    const boltCount = isClaw ? 6 : 5;
    for (let b = 0; b < boltCount; b += 1) {
      const points: THREE.Vector3[] = [];
      let startLocal = new THREE.Vector3(0, 0, 0);
      if (isClaw && fingerPoints && fingerPoints.length > 0) {
        // Concentrated claw tendrils arc from palm core straight to curled fingertips
        const tipLocal = fingerPoints[b % fingerPoints.length].clone().sub(this.group.position);
        points.push(new THREE.Vector3(0, 0, 0.03));
        for (let s = 1; s <= 4; s += 1) {
          const t = s / 4;
          points.push(
            new THREE.Vector3(
              tipLocal.x * t + (Math.random() - 0.5) * 0.08 * (1 - t),
              tipLocal.y * t + (Math.random() - 0.5) * 0.08 * (1 - t),
              tipLocal.z * t + 0.04
            )
          );
        }
      } else {
        if (fingerPoints && fingerPoints.length > 0) {
          const fp = fingerPoints[b % fingerPoints.length];
          startLocal = fp.clone().sub(this.group.position).multiplyScalar(0.75);
        }
        points.push(startLocal);

        const baseAngle = (b / boltCount) * Math.PI * 2 + Math.random() * 0.6;
        const len = 0.42 + Math.random() * 0.42;
        for (let s = 1; s <= 5; s += 1) {
          const t = s / 5;
          points.push(
            new THREE.Vector3(
              startLocal.x + Math.cos(baseAngle) * len * t + (Math.random() - 0.5) * 0.2,
              startLocal.y + Math.sin(baseAngle) * len * t + (Math.random() - 0.5) * 0.2,
              startLocal.z + (Math.random() - 0.5) * 0.18
            )
          );
        }
      }

      const curve = new THREE.CatmullRomCurve3(points);
      this.lightningGroup.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 10, isClaw ? 0.026 : 0.022, 5, false), this.glowBoltMat));
      this.lightningGroup.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 10, 0.007, 5, false), this.coreBoltMat));
    }
  }

  public update(
    input: HandMagicInput,
    timeSec: number,
    dt: number,
    emitTrail: (pos: THREE.Vector3) => void
  ): {
    lightningActive: boolean;
    clawActive: boolean;
    shieldActive: boolean;
    newPinch: THREE.Vector3 | null;
    palmTwist: number;
  } {
    const showShield = input.active && input.gesture === 'open_palm';
    const isClaw = input.active && input.gesture === 'claw';
    const showLightning = input.active && (input.gesture === 'closed_fist' || isClaw);
    const isPinching = input.active && input.gesture === 'pinch';

    let newPinch: THREE.Vector3 | null = null;
    if (isPinching && !this.wasPinching) {
      newPinch = (input.pinchPosition || input.position).clone();
    }
    this.wasPinching = isPinching;

    this.group.position.lerp(input.position, Math.min(1, dt * 20));
    this.group.quaternion.slerp(input.quaternion, Math.min(1, dt * 16));
    const targetScale = input.active && input.scale ? input.scale : 1.0;
    this.smoothScale += (targetScale - this.smoothScale) * Math.min(1, dt * 12);
    this.group.scale.setScalar(this.smoothScale);

    // Hand velocity ghost trails
    if (input.active) {
      if (this.hasPrevPos) {
        const speed = this.group.position.distanceTo(this.prevPos) / Math.max(0.001, dt);
        if (speed > 2.2) {
          emitTrail(this.group.position);
        }
      }
      this.prevPos.copy(this.group.position);
      this.hasPrevPos = true;
    } else {
      this.hasPrevPos = false;
    }

    // Unified Emerald + Metallic Gold Palette
    this.glowBoltMat.color.set('#10B981');
    this.outerMat.uniforms.uPrimary.value.set('#F59E0B');
    this.outerMat.uniforms.uSecondary.value.set('#D97706');
    this.innerMat.uniforms.uPrimary.value.set('#FDE68A');
    this.innerMat.uniforms.uSecondary.value.set('#34D399');

    const targetShield = showShield ? 1 : 0;
    this.shieldBlend += (targetShield - this.shieldBlend) * Math.min(1, dt * 10);

    const targetClaw = isClaw ? 1 : 0;
    this.clawBlend += (targetClaw - this.clawBlend) * Math.min(1, dt * 12);
    this.clawCoreMat.uniforms.uTime.value = timeSec;
    this.clawCoreMat.uniforms.uOpacity.value = this.clawBlend;
    this.clawCoreMesh.visible = this.clawBlend > 0.02;
    this.clawCoreMesh.scale.setScalar(0.85 + Math.sin(timeSec * 14) * 0.07);

    const palmTwist = showShield ? input.palmRoll || 0 : 0;
    this.outerMat.uniforms.uTime.value = timeSec;
    this.outerMat.uniforms.uOpacity.value = this.shieldBlend;
    this.outerMat.uniforms.uTimeTwist.value = palmTwist;
    this.innerMat.uniforms.uTime.value = timeSec;
    this.innerMat.uniforms.uOpacity.value = this.shieldBlend * 0.88;
    this.innerMat.uniforms.uTimeTwist.value = palmTwist;
    this.baseMat.uniforms.uTime.value = timeSec * 0.6;
    this.baseMat.uniforms.uOpacity.value = this.shieldBlend * 0.55;
    this.baseMat.uniforms.uTimeTwist.value = palmTwist;
    this.baseMat.uniforms.uPrimary.value.set('#D97706');
    this.baseMat.uniforms.uSecondary.value.set('#059669');
    this.outerDisc.visible = this.shieldBlend > 0.02;
    this.innerDisc.visible = this.shieldBlend > 0.02;
    this.baseDisc.visible = this.shieldBlend > 0.02;
    this.outerDisc.rotation.z = timeSec * 0.32 + palmTwist * 0.5;
    this.innerDisc.rotation.z = -timeSec * 0.52 - palmTwist * 0.8;
    this.baseDisc.rotation.z = timeSec * 0.18;

    const sparkVis = Math.max(this.shieldBlend, this.clawBlend * 0.75);
    this.orbitPoints.visible = sparkVis > 0.02;
    (this.orbitPoints.material as THREE.PointsMaterial).opacity = sparkVis * 0.92;
    (this.orbitPoints.material as THREE.PointsMaterial).color.setHex(isClaw ? 0x34d399 : 0xfbbf24);
    this.orbitPoints.rotation.z = timeSec * ((isClaw ? 3.2 : 1.5) + palmTwist * 2.0);

    const refreshInterval = this.qualityScale < 0.75 ? 0.075 : 0.048;
    if (showLightning) {
      this.lightningGroup.visible = true;
      if (timeSec - this.lastBoltRefresh > refreshInterval) {
        this.lastBoltRefresh = timeSec;
        this.rebuildLightningBolts(input.fingerPoints, isClaw);
      }
    } else {
      this.lightningGroup.visible = false;
    }

    return { lightningActive: showLightning, clawActive: isClaw, shieldActive: showShield, newPinch, palmTwist };
  }

  public dispose(): void {
    this.outerDisc.geometry.dispose();
    this.outerMat.dispose();
    this.innerMat.dispose();
    this.baseMat.dispose();
    this.clawCoreMesh.geometry.dispose();
    this.clawCoreMat.dispose();
    this.orbitGeo.dispose();
    (this.orbitPoints.material as THREE.Material).dispose();
    this.sparkTex.dispose();
    this.lightningGroup.children.forEach((c) => (c as THREE.Mesh).geometry?.dispose());
    this.glowBoltMat.dispose();
    this.coreBoltMat.dispose();
  }
}

export class EldritchMagicSystem {
  private channels: [HandMagicChannel, HandMagicChannel];
  private scene: THREE.Scene;
  private arcGroup = new THREE.Group();
  private arcGlowMat: THREE.MeshBasicMaterial;
  private arcCoreMat: THREE.MeshBasicMaterial;
  private lastArcRefresh = 0;

  private rifts: FloatingRift[] = [];
  private tearPlane: THREE.Mesh;
  private tearMat: THREE.ShaderMaterial;
  private tearLife = 0;
  private lastCloseTime = 0;

  // Hand Velocity Ghost Trail Ring Buffer
  private trailCount = 90;
  private trailGeo: THREE.BufferGeometry;
  private trailPos: Float32Array;
  private trailCol: Float32Array;
  private trailAge: Float32Array;
  private trailCursor = 0;
  private trailPoints: THREE.Points;
  private trailTex: THREE.DataTexture;

  private shockwaveMesh: THREE.Mesh;
  private shockwaveMat: THREE.ShaderMaterial;
  private shockwaveProgress = 1.0;

  private emberCount = 300;
  private emberGeo: THREE.BufferGeometry;
  private emberPositions: Float32Array;
  private emberVelocities = new Float32Array(300 * 3);
  private emberLife = 0;
  private emberPoints: THREE.Points;
  private emberTex: THREE.DataTexture;
  private lastClashAt = 0;
  private qualityScale = 1.0;

  public setQualityScale(scale: number): void {
    this.qualityScale = THREE.MathUtils.clamp(scale, 0.4, 1.0);
    this.channels[0].setQualityScale(this.qualityScale);
    this.channels[1].setQualityScale(this.qualityScale);
  }

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.channels = [new HandMagicChannel(scene), new HandMagicChannel(scene)];

    this.arcGlowMat = new THREE.MeshBasicMaterial({
      color: 0x10b981,
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.arcCoreMat = new THREE.MeshBasicMaterial({
      color: 0xf0fdf4,
      transparent: true,
      opacity: 0.98,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    scene.add(this.arcGroup);

    this.tearMat = createRiftPortalMaterial();
    this.tearPlane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1.45), this.tearMat);
    this.tearPlane.visible = false;
    scene.add(this.tearPlane);

    // Ghost afterimage trails
    this.trailPos = new Float32Array(this.trailCount * 3);
    this.trailCol = new Float32Array(this.trailCount * 3);
    this.trailAge = new Float32Array(this.trailCount);
    this.trailAge.fill(99);
    this.trailGeo = new THREE.BufferGeometry();
    this.trailGeo.setAttribute('position', new THREE.BufferAttribute(this.trailPos, 3));
    this.trailGeo.setAttribute('color', new THREE.BufferAttribute(this.trailCol, 3));
    this.trailTex = createGlowSpriteTexture();
    const trailMat = new THREE.PointsMaterial({
      size: 0.22,
      map: this.trailTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.trailPoints = new THREE.Points(this.trailGeo, trailMat);
    scene.add(this.trailPoints);

    this.shockwaveMat = createShockwaveMaterial();
    this.shockwaveMesh = new THREE.Mesh(new THREE.PlaneGeometry(5.2, 5.2), this.shockwaveMat);
    this.shockwaveMesh.visible = false;
    scene.add(this.shockwaveMesh);

    this.emberPositions = new Float32Array(this.emberCount * 3);
    const emberColors = new Float32Array(this.emberCount * 3);
    const emerald = new THREE.Color('#10B981');
    const gold = new THREE.Color('#FBBF24');

    for (let i = 0; i < this.emberCount; i += 1) {
      const c = i % 3 === 0 ? gold : emerald;
      emberColors[i * 3] = c.r;
      emberColors[i * 3 + 1] = c.g;
      emberColors[i * 3 + 2] = c.b;
    }

    this.emberGeo = new THREE.BufferGeometry();
    this.emberGeo.setAttribute('position', new THREE.BufferAttribute(this.emberPositions, 3));
    this.emberGeo.setAttribute('color', new THREE.BufferAttribute(emberColors, 3));

    this.emberTex = createGlowSpriteTexture();
    const emberMat = new THREE.PointsMaterial({
      size: 0.14,
      map: this.emberTex,
      vertexColors: true,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.emberPoints = new THREE.Points(this.emberGeo, emberMat);
    this.emberPoints.visible = false;
    scene.add(this.emberPoints);
  }

  private emitTrailPoint = (pos: THREE.Vector3): void => {
    const idx = this.trailCursor * 3;
    this.trailPos[idx] = pos.x + (Math.random() - 0.5) * 0.08;
    this.trailPos[idx + 1] = pos.y + (Math.random() - 0.5) * 0.08;
    this.trailPos[idx + 2] = pos.z;
    this.trailCol[idx] = 0.06;
    this.trailCol[idx + 1] = 0.85;
    this.trailCol[idx + 2] = 0.52;
    this.trailAge[this.trailCursor] = 0;
    this.trailCursor = (this.trailCursor + 1) % this.trailCount;
  };

  public spawnFloatingRift(pos: THREE.Vector3): void {
    if (this.rifts.length >= 3) {
      const oldest = this.rifts.shift();
      if (oldest) {
        this.scene.remove(oldest.mesh);
        oldest.mesh.geometry.dispose();
        oldest.mat.dispose();
      }
    }
    const mat = createRiftPortalMaterial();
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 1.65), mat);
    mesh.position.copy(pos);
    this.scene.add(mesh);
    this.rifts.push({ mesh, mat, age: 0, maxAge: 5.5 });
  }

  public triggerIncursionClash(origin: THREE.Vector3): void {
    const now = performance.now();
    if (now - this.lastClashAt < 650) return;
    this.lastClashAt = now;

    this.shockwaveProgress = 0;
    this.shockwaveMesh.position.copy(origin);
    this.shockwaveMesh.visible = true;

    this.emberLife = 1.0;
    this.emberPoints.visible = true;
    for (let i = 0; i < this.emberCount; i += 1) {
      const idx = i * 3;
      this.emberPositions[idx] = origin.x;
      this.emberPositions[idx + 1] = origin.y;
      this.emberPositions[idx + 2] = origin.z;

      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const speed = 1.6 + Math.random() * 4.2;
      this.emberVelocities[idx] = Math.sin(phi) * Math.cos(theta) * speed;
      this.emberVelocities[idx + 1] = Math.sin(phi) * Math.sin(theta) * speed;
      this.emberVelocities[idx + 2] = Math.cos(phi) * speed * 0.65;
    }
    this.emberGeo.attributes.position.needsUpdate = true;
  }

  private updatePlasmaArc(pA: THREE.Vector3, pB: THREE.Vector3, timeSec: number): void {
    if (timeSec - this.lastArcRefresh < 0.045 && this.arcGroup.children.length > 0) return;
    this.lastArcRefresh = timeSec;

    this.arcGroup.children.forEach((c) => (c as THREE.Mesh).geometry?.dispose());
    this.arcGroup.clear();

    for (let strand = 0; strand < 2; strand += 1) {
      const points: THREE.Vector3[] = [];
      const steps = 12;
      for (let i = 0; i <= steps; i += 1) {
        const t = i / steps;
        const pt = new THREE.Vector3().lerpVectors(pA, pB, t);
        if (i > 0 && i < steps) {
          const jitter = Math.sin(t * Math.PI) * (strand === 0 ? 0.28 : 0.42);
          pt.x += (Math.random() - 0.5) * jitter;
          pt.y += (Math.random() - 0.5) * jitter;
          pt.z += (Math.random() - 0.5) * jitter;
        }
        points.push(pt);
      }

      const curve = new THREE.CatmullRomCurve3(points);
      this.arcGroup.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.036, 6, false), this.arcGlowMat));
      this.arcGroup.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.011, 6, false), this.arcCoreMat));
    }
  }

  public update(
    hands: [HandMagicInput, HandMagicInput],
    timeSec: number,
    dt: number,
    beatBoost = 0
  ): {
    lightningActive: boolean;
    clawActive: boolean;
    shieldActive: boolean;
    twoHandsActive: boolean;
    clashTriggered: boolean;
    riftSpawned: boolean;
    palmsDownActive: boolean;
    timeScale: number;
    shockStrength: number;
    dominantHandPos: THREE.Vector3;
    dominantPan: number;
    leftFaceRim: number;
    rightFaceRim: number;
    activeGestureLabel: string;
  } {
    const r0 = this.channels[0].update(hands[0], timeSec, dt, this.emitTrailPoint);
    const r1 = this.channels[1].update(hands[1], timeSec, dt, this.emitTrailPoint);

    const lightningActive = r0.lightningActive || r1.lightningActive;
    const clawActive = r0.clawActive || r1.clawActive;
    const shieldActive = r0.shieldActive || r1.shieldActive;
    const twoHandsActive = hands[0].active && hands[1].active;

    // Wrist-twist time manipulation scale (-1.6 reverse .. +2.2 forward)
    const activeTwist = Math.abs(r0.palmTwist) > Math.abs(r1.palmTwist) ? r0.palmTwist : r1.palmTwist;
    const timeScale = Math.abs(activeTwist) > 0.2 ? 1.0 + activeTwist * 1.4 : 1.0;

    // Castle Doomstadt Energy Pillars trigger when both palms lowered
    const palmsDownActive =
      hands[0].active &&
      hands[1].active &&
      hands[0].position.y < -0.35 &&
      hands[1].position.y < -0.35;

    let riftSpawned = false;
    if (r0.newPinch) {
      this.spawnFloatingRift(r0.newPinch);
      riftSpawned = true;
    }
    if (r1.newPinch) {
      this.spawnFloatingRift(r1.newPinch);
      riftSpawned = true;
    }

    // Update ghost trails decay
    for (let i = 0; i < this.trailCount; i += 1) {
      if (this.trailAge[i] < 0.75) {
        this.trailAge[i] += dt;
        const fade = Math.max(0, 1 - this.trailAge[i] / 0.75);
        this.trailCol[i * 3] *= fade;
        this.trailCol[i * 3 + 1] *= fade;
        this.trailCol[i * 3 + 2] *= fade;
      } else {
        this.trailPos[i * 3 + 2] = -999;
      }
    }
    this.trailGeo.attributes.position.needsUpdate = true;
    this.trailGeo.attributes.color.needsUpdate = true;

    for (let i = this.rifts.length - 1; i >= 0; i -= 1) {
      const rf = this.rifts[i];
      rf.age += dt;
      if (rf.age >= rf.maxAge) {
        this.scene.remove(rf.mesh);
        rf.mesh.geometry.dispose();
        rf.mat.dispose();
        this.rifts.splice(i, 1);
      } else {
        const fadeIn = Math.min(1, rf.age / 0.28);
        const fadeOut = Math.min(1, (rf.maxAge - rf.age) / 0.7);
        rf.mat.uniforms.uTime.value = timeSec * timeScale;
        rf.mat.uniforms.uOpacity.value = fadeIn * fadeOut;
        rf.mesh.scale.setScalar(0.85 + fadeIn * 0.25 + beatBoost * 0.2);
      }
    }

    // Two Hands: Plasma arc connects both palms whenever both hands are raised
    if (hands[0].active && hands[1].active) {
      this.updatePlasmaArc(this.channels[0].group.position, this.channels[1].group.position, timeSec);
    } else if (this.arcGroup.children.length > 0) {
      this.arcGroup.children.forEach((c) => (c as THREE.Mesh).geometry?.dispose());
      this.arcGroup.clear();
    }

    let clashTriggered = false;
    if (hands[0].active && hands[1].active) {
      const dist = this.channels[0].group.position.distanceTo(this.channels[1].group.position);
      const midpoint = new THREE.Vector3()
        .addVectors(this.channels[0].group.position, this.channels[1].group.position)
        .multiplyScalar(0.5);

      if (dist < 0.72) {
        this.lastCloseTime = timeSec;
        this.triggerIncursionClash(midpoint);
        clashTriggered = true;
      } else if (dist > 1.35 && timeSec - this.lastCloseTime < 1.8) {
        this.tearLife = 1.0;
        this.tearPlane.position.copy(midpoint);
        this.tearPlane.scale.set(dist * 1.15, 1.35, 1);
      }
    }

    if (this.tearLife > 0) {
      this.tearLife = Math.max(0, this.tearLife - dt * 0.85);
      this.tearPlane.visible = this.tearLife > 0.02;
      this.tearMat.uniforms.uTime.value = timeSec;
      this.tearMat.uniforms.uOpacity.value = this.tearLife;
    } else {
      this.tearPlane.visible = false;
    }

    let shockStrength = 0;
    if (this.shockwaveProgress < 1.0) {
      this.shockwaveProgress = Math.min(1.0, this.shockwaveProgress + dt * 1.6);
      this.shockwaveMat.uniforms.uProgress.value = this.shockwaveProgress;
      shockStrength = (1 - this.shockwaveProgress) * 0.14;
      if (this.shockwaveProgress >= 1.0) {
        this.shockwaveMesh.visible = false;
      }
    }

    if (this.emberLife > 0) {
      this.emberLife = Math.max(0, this.emberLife - dt * 0.78);
      (this.emberPoints.material as THREE.PointsMaterial).opacity = this.emberLife;
      const emberDt = dt * timeScale;
      for (let i = 0; i < this.emberCount; i += 1) {
        const idx = i * 3;
        this.emberPositions[idx] += this.emberVelocities[idx] * emberDt;
        this.emberPositions[idx + 1] += this.emberVelocities[idx + 1] * emberDt;
        this.emberPositions[idx + 2] += this.emberVelocities[idx + 2] * emberDt;
        this.emberVelocities[idx] *= 0.96;
        this.emberVelocities[idx + 1] = this.emberVelocities[idx + 1] * 0.96 - 0.8 * emberDt;
        this.emberVelocities[idx + 2] *= 0.96;
      }
      this.emberGeo.attributes.position.needsUpdate = true;
      if (this.emberLife <= 0) {
        this.emberPoints.visible = false;
      }
    }

    let dominantHandPos = new THREE.Vector3(0, 0, 1);
    let leftFaceRim = 0;
    let rightFaceRim = 0;

    [0, 1].forEach((idx) => {
      const h = hands[idx];
      if (!h.active) return;
      const strength =
        h.gesture === 'claw'
          ? 1.15
          : h.gesture === 'closed_fist'
          ? 1.0
          : h.gesture === 'open_palm'
          ? 0.52
          : 0.65;
      const px = this.channels[idx].group.position.x;
      if (px < 0) leftFaceRim = Math.max(leftFaceRim, strength);
      else rightFaceRim = Math.max(rightFaceRim, strength);
      if (idx === 0 || (!hands[0].active && idx === 1)) {
        dominantHandPos = this.channels[idx].group.position.clone();
      }
    });

    const dominantPan = Math.max(-0.9, Math.min(0.9, dominantHandPos.x / 2.2));
    const activeGestureLabel = twoHandsActive
      ? 'DUAL PLASMA'
      : clawActive
      ? 'CLAW SURGE'
      : lightningActive
      ? 'LIGHTNING'
      : shieldActive
      ? 'MANDALA'
      : hands[0].active || hands[1].active
      ? 'TRACKING'
      : 'STANDBY';

    return {
      lightningActive,
      clawActive,
      shieldActive,
      twoHandsActive,
      clashTriggered,
      riftSpawned,
      palmsDownActive,
      timeScale,
      shockStrength,
      dominantHandPos,
      dominantPan,
      leftFaceRim,
      rightFaceRim,
      activeGestureLabel,
    };
  }

  public dispose(): void {
    this.channels[0].dispose();
    this.channels[1].dispose();
    this.arcGroup.children.forEach((c) => (c as THREE.Mesh).geometry?.dispose());
    this.arcGlowMat.dispose();
    this.arcCoreMat.dispose();
    this.trailGeo.dispose();
    (this.trailPoints.material as THREE.Material).dispose();
    this.trailTex.dispose();
    this.rifts.forEach((r) => {
      r.mesh.geometry.dispose();
      r.mat.dispose();
    });
    this.tearPlane.geometry.dispose();
    this.tearMat.dispose();
    this.shockwaveMesh.geometry.dispose();
    this.shockwaveMat.dispose();
    this.emberGeo.dispose();
    (this.emberPoints.material as THREE.Material).dispose();
    this.emberTex.dispose();
  }
}
