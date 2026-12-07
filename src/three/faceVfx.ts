import * as THREE from 'three';
import { createGlowSpriteTexture, createSmokeWispTexture } from './proceduralTextures';
import { FaceTrackingState } from './visionTracker';

function createEyeIgnitionShader(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 1.0 },
      uBrow: { value: 0.0 },
      uOverdrive: { value: 0.0 },
      uColor: { value: new THREE.Color('#10B981') },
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
      uniform float uIntensity;
      uniform float uBrow;
      uniform float uOverdrive;
      uniform vec3 uColor;

      void main() {
        vec2 p = vUv - 0.5;
        float dist = length(p * vec2(1.45, 2.05));
        float angle = atan(p.y, p.x);

        float pulse = 0.92 + 0.08 * sin(uTime * 5.0) + 0.03 * sin(uTime * 13.0 + p.x * 8.0);
        // Tight rich iris core + controlled inner socket glow (fits cleanly inside eye socket)
        float irisCore = exp(-dist * dist * 52.0);
        float irisRing = smoothstep(0.032, 0.0, abs(dist - 0.15)) * (0.45 + 0.55 * sin(angle * 8.0 + uTime * 3.0));
        float softHalo = exp(-dist * 6.5) * 0.44;
        // Restrained micro-glint triggered only on brow furrow / overdrive
        float anamorphic = exp(-abs(p.y) * 30.0) * exp(-abs(p.x) * (6.8 - uBrow * 2.0)) * (0.16 + uBrow * 0.48 + uOverdrive * 0.38);

        float edgeMask = smoothstep(0.48, 0.18, length(p));
        float energy = (irisCore * 1.25 + irisRing * 0.42 + softHalo + anamorphic) * edgeMask * uIntensity * pulse;

        vec3 emeraldHot = mix(uColor, vec3(0.86, 1.0, 0.93), irisCore * 0.85);
        vec3 col = emeraldHot * energy;
        gl_FragColor = vec4(col, clamp(energy, 0.0, 0.95));
      }
    `,
  });
}

function createSocketSpillShader(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uStrength: { value: 0.4 },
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
      uniform float uStrength;
      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p * vec2(1.0, 1.3));
        float pulse = 0.94 + 0.06 * sin(uTime * 4.2);
        float spill = exp(-r * r * 3.4) * smoothstep(1.0, 0.2, r) * uStrength * pulse;
        vec3 col = vec3(0.05, 0.82, 0.48) * spill;
        gl_FragColor = vec4(col, clamp(spill, 0.0, 0.65));
      }
    `,
  });
}

function createCheekReticleShader(isRight: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0.45 },
      uMirror: { value: isRight ? -1.0 : 1.0 },
      uColor: { value: new THREE.Color('#10B981') },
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
      uniform float uMirror;
      uniform vec3 uColor;

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        p.x *= uMirror;

        float r = length(p - vec2(0.35, 0.0));
        float angle = atan(p.y, p.x - 0.35);
        float leftCrescent = smoothstep(-0.08, -0.45, cos(angle));

        float mainArc = smoothstep(0.018, 0.0, abs(r - 0.85)) * leftCrescent;
        float subArc = smoothstep(0.012, 0.0, abs(r - 0.72)) * smoothstep(-0.35, -0.65, cos(angle));
        float ticks = step(0.65, sin(angle * 36.0 + uTime * 0.8)) *
                      smoothstep(0.76, 0.78, r) * smoothstep(0.84, 0.82, r) *
                      smoothstep(-0.2, -0.55, cos(angle));
        float hLine = smoothstep(0.012, 0.0, abs(p.y + 0.15)) *
                      smoothstep(-0.4, -0.42, p.x) * smoothstep(-0.92, -0.88, p.x);

        float alpha = (mainArc + subArc * 0.7 + ticks * 0.85 + hLine * 0.65) * uOpacity;
        vec3 goldTick = vec3(0.96, 0.66, 0.14) * ticks * 0.55;
        vec3 col = mix(uColor, vec3(0.7, 1.0, 0.9), mainArc * 0.5) + goldTick;
        gl_FragColor = vec4(col * alpha * 1.4, clamp(alpha, 0.0, 1.0));
      }
    `,
  });
}

function createCheekRimLightShader(isRight: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uStrength: { value: 0.0 },
      uSide: { value: isRight ? 1.0 : -1.0 },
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
      uniform float uStrength;
      uniform float uSide;
      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        // Directional crescent illuminating the outer cheekbone when magic fires nearby
        float edgeFalloff = exp(-length(p * vec2(1.4, 1.0)) * 2.4);
        float sideBias = smoothstep(-0.3, 0.7, p.x * uSide);
        float mask = smoothstep(1.0, 0.35, length(p));
        float alpha = edgeFalloff * sideBias * mask * uStrength;
        vec3 col = vec3(0.06, 0.88, 0.56) * alpha;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
      }
    `,
  });
}

export class FaceVfxSystem {
  public group = new THREE.Group();

  private leftEyeMesh: THREE.Mesh;
  private rightEyeMesh: THREE.Mesh;
  private eyeMat: THREE.ShaderMaterial;
  private leftSocketMesh: THREE.Mesh;
  private rightSocketMesh: THREE.Mesh;
  private socketMat: THREE.ShaderMaterial;

  private leftReticle: THREE.Mesh;
  private rightReticle: THREE.Mesh;
  private leftReticleMat: THREE.ShaderMaterial;
  private rightReticleMat: THREE.ShaderMaterial;

  // Screen-space emerald rim lighting projected onto user's real cheeks
  private leftRimMesh: THREE.Mesh;
  private rightRimMesh: THREE.Mesh;
  private leftRimMat: THREE.ShaderMaterial;
  private rightRimMat: THREE.ShaderMaterial;

  private smokeCount = 56;
  private smokeGeo: THREE.BufferGeometry;
  private smokePos: Float32Array;
  private smokeVel: Float32Array;
  private smokeAge: Float32Array;
  private smokeMaxAge: Float32Array;
  private smokeTex: THREE.DataTexture;
  private smokePoints: THREE.Points;
  private smokeMat: THREE.PointsMaterial;

  // Tiny occasional sparks originating from inside eye sockets
  private eyeSparkCount = 14;
  private eyeSparkGeo: THREE.BufferGeometry;
  private eyeSparkPos: Float32Array;
  private eyeSparkVel: Float32Array;
  private eyeSparkAge: Float32Array;
  private eyeSparkMaxAge: Float32Array;
  private eyeSparkTex: THREE.DataTexture;
  private eyeSparkPoints: THREE.Points;
  private eyeSparkMat: THREE.PointsMaterial;

  // Background depth smoke behind user silhouette in Battleworld BG mode
  private bgSmokeCount = 42;
  private bgSmokeGeo: THREE.BufferGeometry;
  private bgSmokePos: Float32Array;
  private bgSmokeVel: Float32Array;
  private bgSmokePoints: THREE.Points;
  private bgSmokeMat: THREE.PointsMaterial;

  private smoothLeftEye = new THREE.Vector3(-0.35, 0.25, 0);
  private smoothRightEye = new THREE.Vector3(0.35, 0.25, 0);
  private smoothLeftTemple = new THREE.Vector3(-0.65, 0.35, 0);
  private smoothRightTemple = new THREE.Vector3(0.65, 0.35, 0);
  private smoothLeftCheek = new THREE.Vector3(-0.72, -0.05, 0);
  private smoothRightCheek = new THREE.Vector3(0.72, -0.05, 0);
  private smoothScale = 1.0;
  private smoothLeftRim = 0;
  private smoothRightRim = 0;
  private smoothBrow = 0;
  private smoothMouth = 0;
  private qualityScale = 1.0;

  public setQualityScale(scale: number): void {
    this.qualityScale = THREE.MathUtils.clamp(scale, 0.4, 1.0);
    const activeSmoke = Math.max(18, Math.round(this.smokeCount * this.qualityScale));
    this.smokeGeo.setDrawRange(0, activeSmoke);
    const activeBg = Math.max(14, Math.round(this.bgSmokeCount * this.qualityScale));
    this.bgSmokeGeo.setDrawRange(0, activeBg);
  }

  constructor(scene: THREE.Scene) {
    this.eyeMat = createEyeIgnitionShader();
    this.eyeMat.depthTest = false;
    const eyeGeo = new THREE.PlaneGeometry(0.28, 0.17);
    this.leftEyeMesh = new THREE.Mesh(eyeGeo, this.eyeMat);
    this.rightEyeMesh = new THREE.Mesh(eyeGeo, this.eyeMat);
    this.leftEyeMesh.renderOrder = 6;
    this.rightEyeMesh.renderOrder = 6;

    this.socketMat = createSocketSpillShader();
    const socketGeo = new THREE.PlaneGeometry(0.38, 0.25);
    this.leftSocketMesh = new THREE.Mesh(socketGeo, this.socketMat);
    this.rightSocketMesh = new THREE.Mesh(socketGeo, this.socketMat);
    this.leftSocketMesh.renderOrder = 5;
    this.rightSocketMesh.renderOrder = 5;

    const retGeo = new THREE.PlaneGeometry(0.65, 0.85);
    this.leftReticleMat = createCheekReticleShader(false);
    this.rightReticleMat = createCheekReticleShader(true);
    this.leftReticle = new THREE.Mesh(retGeo, this.leftReticleMat);
    this.rightReticle = new THREE.Mesh(retGeo, this.rightReticleMat);

    const rimGeo = new THREE.PlaneGeometry(0.72, 0.92);
    this.leftRimMat = createCheekRimLightShader(false);
    this.rightRimMat = createCheekRimLightShader(true);
    this.leftRimMesh = new THREE.Mesh(rimGeo, this.leftRimMat);
    this.rightRimMesh = new THREE.Mesh(rimGeo, this.rightRimMat);

    this.smokePos = new Float32Array(this.smokeCount * 3);
    this.smokeVel = new Float32Array(this.smokeCount * 3);
    this.smokeAge = new Float32Array(this.smokeCount);
    this.smokeMaxAge = new Float32Array(this.smokeCount);

    for (let i = 0; i < this.smokeCount; i += 1) {
      this.smokeAge[i] = Math.random() * 1.4;
      this.smokeMaxAge[i] = 0.9 + Math.random() * 0.9;
    }

    this.smokeGeo = new THREE.BufferGeometry();
    this.smokeGeo.setAttribute('position', new THREE.BufferAttribute(this.smokePos, 3));
    this.smokeTex = createSmokeWispTexture();
    this.smokeMat = new THREE.PointsMaterial({
      size: 0.17,
      map: this.smokeTex,
      color: new THREE.Color('#10B981'),
      transparent: true,
      opacity: 0.12,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.smokePoints = new THREE.Points(this.smokeGeo, this.smokeMat);

    // Subtle tiny sparks inside eye sockets
    this.eyeSparkPos = new Float32Array(this.eyeSparkCount * 3);
    this.eyeSparkVel = new Float32Array(this.eyeSparkCount * 3);
    this.eyeSparkAge = new Float32Array(this.eyeSparkCount);
    this.eyeSparkMaxAge = new Float32Array(this.eyeSparkCount);
    for (let i = 0; i < this.eyeSparkCount; i += 1) {
      this.eyeSparkAge[i] = Math.random() * 0.8;
      this.eyeSparkMaxAge[i] = 0.35 + Math.random() * 0.45;
    }
    this.eyeSparkGeo = new THREE.BufferGeometry();
    this.eyeSparkGeo.setAttribute('position', new THREE.BufferAttribute(this.eyeSparkPos, 3));
    this.eyeSparkTex = createGlowSpriteTexture();
    this.eyeSparkMat = new THREE.PointsMaterial({
      size: 0.045,
      map: this.eyeSparkTex,
      color: new THREE.Color('#6ee7b7'),
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
    });
    this.eyeSparkPoints = new THREE.Points(this.eyeSparkGeo, this.eyeSparkMat);
    this.eyeSparkPoints.renderOrder = 7;

    // Keep background cloud disabled so there is never an oversized green halo behind the head
    this.bgSmokePos = new Float32Array(this.bgSmokeCount * 3);
    this.bgSmokeVel = new Float32Array(this.bgSmokeCount * 3);
    this.bgSmokeGeo = new THREE.BufferGeometry();
    this.bgSmokeGeo.setAttribute('position', new THREE.BufferAttribute(this.bgSmokePos, 3));
    this.bgSmokeMat = new THREE.PointsMaterial({
      size: 0.85,
      map: this.smokeTex,
      color: new THREE.Color('#065f46'),
      transparent: true,
      opacity: 0.12,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.bgSmokePoints = new THREE.Points(this.bgSmokeGeo, this.bgSmokeMat);
    this.bgSmokePoints.visible = false;
    scene.add(this.bgSmokePoints);

    this.group.add(
      this.leftSocketMesh,
      this.rightSocketMesh,
      this.leftEyeMesh,
      this.rightEyeMesh,
      this.eyeSparkPoints,
      this.leftReticle,
      this.rightReticle,
      this.leftRimMesh,
      this.rightRimMesh,
      this.smokePoints
    );
    scene.add(this.group);
  }

  private respawnSmokeParticle(i: number, overdriveStrength: number, mouthSurge = 0): void {
    const origin = i % 2 === 0 ? this.smoothLeftTemple : this.smoothRightTemple;
    const idx = i * 3;
    this.smokePos[idx] = origin.x + (Math.random() - 0.5) * 0.14;
    this.smokePos[idx + 1] = origin.y + (Math.random() - 0.5) * 0.09;
    this.smokePos[idx + 2] = origin.z - 0.02;

    const sideDrift = i % 2 === 0 ? -0.2 : 0.2;
    const boost = Math.max(overdriveStrength, mouthSurge * 0.85);
    this.smokeVel[idx] = sideDrift + (Math.random() - 0.5) * 0.18;
    this.smokeVel[idx + 1] = 0.55 + Math.random() * 0.45 + boost * 0.55;
    this.smokeVel[idx + 2] = (Math.random() - 0.5) * 0.08;

    this.smokeAge[i] = 0;
    this.smokeMaxAge[i] = 0.8 + Math.random() * 0.85;
  }

  private respawnEyeSpark(i: number, overdriveStrength: number): void {
    const origin = i % 2 === 0 ? this.smoothLeftEye : this.smoothRightEye;
    const idx = i * 3;
    this.eyeSparkPos[idx] = origin.x + (Math.random() - 0.5) * 0.08 * this.smoothScale;
    this.eyeSparkPos[idx + 1] = origin.y + (Math.random() - 0.5) * 0.04 * this.smoothScale;
    this.eyeSparkPos[idx + 2] = origin.z + 0.015;
    const ang = Math.random() * Math.PI * 2;
    const spd = (0.14 + Math.random() * 0.22 + overdriveStrength * 0.25) * this.smoothScale;
    this.eyeSparkVel[idx] = Math.cos(ang) * spd;
    this.eyeSparkVel[idx + 1] = Math.sin(ang) * spd * 0.65 + 0.08;
    this.eyeSparkVel[idx + 2] = 0.04;
    this.eyeSparkAge[i] = 0;
    this.eyeSparkMaxAge[i] = 0.3 + Math.random() * 0.45;
  }

  public update(
    face: FaceTrackingState,
    overdriveStrength: number,
    leftHandRim: number,
    rightHandRim: number,
    timeSec: number,
    dt: number,
    showVfx: boolean,
    showBackSmoke: boolean,
    assemblyProgress = 1.0
  ): void {
    // Never render giant green background smoke halo behind the head
    this.bgSmokePoints.visible = false;
    void showBackSmoke;

    this.group.visible = showVfx;
    if (!showVfx) return;

    const lerpRate = Math.min(1, dt * 20);
    this.smoothLeftEye.lerp(face.leftPupil, lerpRate);
    this.smoothRightEye.lerp(face.rightPupil, lerpRate);
    this.smoothLeftTemple.lerp(face.leftTemple, lerpRate);
    this.smoothRightTemple.lerp(face.rightTemple, lerpRate);
    this.smoothLeftCheek.lerp(face.leftCheek, lerpRate);
    this.smoothRightCheek.lerp(face.rightCheek, lerpRate);
    this.smoothScale += (face.scale - this.smoothScale) * lerpRate;
    this.smoothBrow += (face.browFurrow - this.smoothBrow) * Math.min(1, dt * 14);
    this.smoothMouth += (face.mouthOpen - this.smoothMouth) * Math.min(1, dt * 14);

    this.leftEyeMesh.position.copy(this.smoothLeftEye);
    this.rightEyeMesh.position.copy(this.smoothRightEye);
    this.leftEyeMesh.quaternion.copy(face.quaternion);
    this.rightEyeMesh.quaternion.copy(face.quaternion);

    this.leftSocketMesh.position.copy(this.smoothLeftEye);
    this.rightSocketMesh.position.copy(this.smoothRightEye);
    this.leftSocketMesh.quaternion.copy(face.quaternion);
    this.rightSocketMesh.quaternion.copy(face.quaternion);

    // Stage 6 of Nanotech Assembly: Eyes ignite cleanly as mechanical seams lock (0.68 -> 0.94)
    const ignitionGate = THREE.MathUtils.smoothstep(assemblyProgress, 0.66, 0.94);

    const eyeBoost = Math.max(overdriveStrength, this.smoothBrow * 0.9);
    const eyeScale = this.smoothScale * (0.78 + eyeBoost * 0.26) * (0.4 + ignitionGate * 0.6);
    this.leftEyeMesh.scale.setScalar(eyeScale);
    this.rightEyeMesh.scale.setScalar(eyeScale);
    this.leftSocketMesh.scale.setScalar(this.smoothScale * (0.85 + eyeBoost * 0.22));
    this.rightSocketMesh.scale.setScalar(this.smoothScale * (0.85 + eyeBoost * 0.22));

    this.leftEyeMesh.visible = ignitionGate > 0.02;
    this.rightEyeMesh.visible = ignitionGate > 0.02;
    this.leftSocketMesh.visible = ignitionGate > 0.02;
    this.rightSocketMesh.visible = ignitionGate > 0.02;

    this.eyeMat.uniforms.uTime.value = timeSec;
    this.eyeMat.uniforms.uBrow.value = this.smoothBrow;
    this.eyeMat.uniforms.uOverdrive.value = overdriveStrength;
    this.eyeMat.uniforms.uIntensity.value =
      (1.15 + this.smoothBrow * 0.85 + this.smoothMouth * 0.2 + overdriveStrength * 0.8) * ignitionGate;

    this.socketMat.uniforms.uTime.value = timeSec;
    this.socketMat.uniforms.uStrength.value =
      (0.16 + this.smoothBrow * 0.18 + overdriveStrength * 0.22) * ignitionGate;

    // Update subtle eye-socket sparks (more active on brow furrow & Overdrive)
    this.eyeSparkPoints.visible = ignitionGate > 0.5;
    if (this.eyeSparkPoints.visible) {
      this.eyeSparkMat.opacity = (0.28 + this.smoothBrow * 0.42 + overdriveStrength * 0.35) * ignitionGate;
      this.eyeSparkMat.size = 0.038 * this.smoothScale;
      for (let i = 0; i < this.eyeSparkCount; i += 1) {
        this.eyeSparkAge[i] += dt;
        if (this.eyeSparkAge[i] >= this.eyeSparkMaxAge[i]) {
          this.respawnEyeSpark(i, overdriveStrength);
        } else {
          const idx = i * 3;
          this.eyeSparkPos[idx] += this.eyeSparkVel[idx] * dt;
          this.eyeSparkPos[idx + 1] += this.eyeSparkVel[idx + 1] * dt;
          this.eyeSparkPos[idx + 2] += this.eyeSparkVel[idx + 2] * dt;
        }
      }
      this.eyeSparkGeo.attributes.position.needsUpdate = true;
    }

    const cheekOffset = 0.16 * this.smoothScale;
    this.leftReticle.position.set(
      this.smoothLeftCheek.x - cheekOffset,
      this.smoothLeftCheek.y + 0.04 * this.smoothScale,
      this.smoothLeftCheek.z
    );
    this.rightReticle.position.set(
      this.smoothRightCheek.x + cheekOffset,
      this.smoothRightCheek.y + 0.04 * this.smoothScale,
      this.smoothRightCheek.z
    );
    this.leftReticle.quaternion.copy(face.quaternion);
    this.rightReticle.quaternion.copy(face.quaternion);
    this.leftReticle.scale.setScalar(this.smoothScale * 0.92);
    this.rightReticle.scale.setScalar(this.smoothScale * 0.92);

    this.leftReticleMat.uniforms.uTime.value = timeSec;
    this.rightReticleMat.uniforms.uTime.value = timeSec;
    const retAlpha = 0.16 + Math.max(overdriveStrength, this.smoothMouth * 0.35) * 0.18;
    this.leftReticleMat.uniforms.uOpacity.value = retAlpha;
    this.rightReticleMat.uniforms.uOpacity.value = retAlpha;

    // Subtle localized hand bounce onto outer cheek
    this.smoothLeftRim += (leftHandRim - this.smoothLeftRim) * Math.min(1, dt * 10);
    this.smoothRightRim += (rightHandRim - this.smoothRightRim) * Math.min(1, dt * 10);

    this.leftRimMesh.position.set(
      this.smoothLeftCheek.x + 0.08 * this.smoothScale,
      this.smoothLeftCheek.y + 0.06 * this.smoothScale,
      this.smoothLeftCheek.z + 0.04
    );
    this.rightRimMesh.position.set(
      this.smoothRightCheek.x - 0.08 * this.smoothScale,
      this.smoothRightCheek.y + 0.06 * this.smoothScale,
      this.smoothRightCheek.z + 0.04
    );
    this.leftRimMesh.scale.setScalar(this.smoothScale);
    this.rightRimMesh.scale.setScalar(this.smoothScale);
    this.leftRimMat.uniforms.uStrength.value = this.smoothLeftRim * 0.22;
    this.rightRimMat.uniforms.uStrength.value = this.smoothRightRim * 0.22;

    const trailIntensity = Math.max(overdriveStrength, this.smoothMouth * 0.45);
    this.smokePoints.visible = trailIntensity > 0.12;
    this.smokeMat.opacity = trailIntensity * 0.2;
    this.smokeMat.size = (0.14 + trailIntensity * 0.08) * this.smoothScale;

    const activeSmoke = this.smokePoints.visible
      ? Math.max(18, Math.round(this.smokeCount * this.qualityScale))
      : 0;
    for (let i = 0; i < activeSmoke; i += 1) {
      this.smokeAge[i] += dt;
      if (this.smokeAge[i] >= this.smokeMaxAge[i]) {
        this.respawnSmokeParticle(i, overdriveStrength, this.smoothMouth);
      } else {
        const idx = i * 3;
        this.smokePos[idx] +=
          (this.smokeVel[idx] + Math.sin(timeSec * 3.2 + i) * 0.14) * dt;
        this.smokePos[idx + 1] += this.smokeVel[idx + 1] * dt;
        this.smokePos[idx + 2] += this.smokeVel[idx + 2] * dt;
      }
    }
    if (this.smokePoints.visible) {
      this.smokeGeo.attributes.position.needsUpdate = true;
    }
  }

  public dispose(): void {
    this.leftEyeMesh.geometry.dispose();
    this.eyeMat.dispose();
    this.leftSocketMesh.geometry.dispose();
    this.socketMat.dispose();
    this.leftReticle.geometry.dispose();
    this.leftReticleMat.dispose();
    this.rightReticleMat.dispose();
    this.leftRimMesh.geometry.dispose();
    this.leftRimMat.dispose();
    this.rightRimMat.dispose();
    this.smokeGeo.dispose();
    this.smokeMat.dispose();
    this.eyeSparkGeo.dispose();
    this.eyeSparkMat.dispose();
    this.eyeSparkTex.dispose();
    this.bgSmokeGeo.dispose();
    this.bgSmokeMat.dispose();
    this.smokeTex.dispose();
  }
}
