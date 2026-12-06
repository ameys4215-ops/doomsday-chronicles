import * as THREE from 'three';
import { createSmokeWispTexture } from './proceduralTextures';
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
      uniform vec3 uColor;

      void main() {
        vec2 p = vUv - 0.5;
        float dist = length(p * vec2(1.4, 2.0));

        float flicker = 0.94 + 0.06 * sin(uTime * 11.0 + p.x * 8.0);
        float irisCore = exp(-dist * dist * 58.0);
        float softHalo = exp(-dist * 5.8) * 0.65;
        float streak = exp(-abs(p.y) * 26.0) * exp(-abs(p.x) * 4.8) * 0.58;

        float edgeMask = smoothstep(0.5, 0.18, length(p));
        float energy = (irisCore * 1.1 + softHalo + streak) * edgeMask * uIntensity * flicker;

        vec3 col = mix(uColor, vec3(0.82, 1.0, 0.92), irisCore * 0.72);
        gl_FragColor = vec4(col * energy, clamp(energy, 0.0, 1.0));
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
        vec3 col = mix(uColor, vec3(0.7, 1.0, 0.9), mainArc * 0.5);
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

  constructor(scene: THREE.Scene) {
    this.eyeMat = createEyeIgnitionShader();
    const eyeGeo = new THREE.PlaneGeometry(0.42, 0.26);
    this.leftEyeMesh = new THREE.Mesh(eyeGeo, this.eyeMat);
    this.rightEyeMesh = new THREE.Mesh(eyeGeo, this.eyeMat);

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
      size: 0.34,
      map: this.smokeTex,
      color: new THREE.Color('#10B981'),
      transparent: true,
      opacity: 0.24,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.smokePoints = new THREE.Points(this.smokeGeo, this.smokeMat);

    // Back-layer volumetric smoke behind silhouette (z = -2.2)
    this.bgSmokePos = new Float32Array(this.bgSmokeCount * 3);
    this.bgSmokeVel = new Float32Array(this.bgSmokeCount * 3);
    for (let i = 0; i < this.bgSmokeCount; i += 1) {
      this.bgSmokePos[i * 3] = (Math.random() - 0.5) * 7.5;
      this.bgSmokePos[i * 3 + 1] = (Math.random() - 0.5) * 5.0;
      this.bgSmokePos[i * 3 + 2] = -2.1 - Math.random() * 0.6;
      this.bgSmokeVel[i * 3] = (Math.random() - 0.5) * 0.22;
      this.bgSmokeVel[i * 3 + 1] = 0.25 + Math.random() * 0.35;
    }
    this.bgSmokeGeo = new THREE.BufferGeometry();
    this.bgSmokeGeo.setAttribute('position', new THREE.BufferAttribute(this.bgSmokePos, 3));
    this.bgSmokeMat = new THREE.PointsMaterial({
      size: 1.45,
      map: this.smokeTex,
      color: new THREE.Color('#065f46'),
      transparent: true,
      opacity: 0.36,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.bgSmokePoints = new THREE.Points(this.bgSmokeGeo, this.bgSmokeMat);
    this.bgSmokePoints.visible = false;
    scene.add(this.bgSmokePoints);

    this.group.add(
      this.leftEyeMesh,
      this.rightEyeMesh,
      this.leftReticle,
      this.rightReticle,
      this.leftRimMesh,
      this.rightRimMesh,
      this.smokePoints
    );
    scene.add(this.group);
  }

  private respawnSmokeParticle(i: number, overdriveStrength: number): void {
    const origin = i % 2 === 0 ? this.smoothLeftTemple : this.smoothRightTemple;
    const idx = i * 3;
    this.smokePos[idx] = origin.x + (Math.random() - 0.5) * 0.12;
    this.smokePos[idx + 1] = origin.y + (Math.random() - 0.5) * 0.08;
    this.smokePos[idx + 2] = origin.z - 0.02;

    const sideDrift = i % 2 === 0 ? -0.18 : 0.18;
    this.smokeVel[idx] = sideDrift + (Math.random() - 0.5) * 0.16;
    this.smokeVel[idx + 1] = 0.55 + Math.random() * 0.45 + overdriveStrength * 0.45;
    this.smokeVel[idx + 2] = (Math.random() - 0.5) * 0.08;

    this.smokeAge[i] = 0;
    this.smokeMaxAge[i] = 0.8 + Math.random() * 0.85;
  }

  public update(
    face: FaceTrackingState,
    overdriveStrength: number,
    leftHandRim: number,
    rightHandRim: number,
    timeSec: number,
    dt: number,
    showVfx: boolean,
    showBackSmoke: boolean
  ): void {
    this.bgSmokePoints.visible = showBackSmoke;
    if (showBackSmoke) {
      for (let i = 0; i < this.bgSmokeCount; i += 1) {
        const idx = i * 3;
        this.bgSmokePos[idx] += this.bgSmokeVel[idx] * dt;
        this.bgSmokePos[idx + 1] += this.bgSmokeVel[idx + 1] * dt;
        if (this.bgSmokePos[idx + 1] > 2.8) {
          this.bgSmokePos[idx + 1] = -2.8;
          this.bgSmokePos[idx] = (Math.random() - 0.5) * 7.5;
        }
      }
      this.bgSmokeGeo.attributes.position.needsUpdate = true;
    }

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

    this.leftEyeMesh.position.copy(this.smoothLeftEye);
    this.rightEyeMesh.position.copy(this.smoothRightEye);
    this.leftEyeMesh.quaternion.copy(face.quaternion);
    this.rightEyeMesh.quaternion.copy(face.quaternion);

    const eyeScale = this.smoothScale * (0.88 + overdriveStrength * 0.52);
    this.leftEyeMesh.scale.setScalar(eyeScale);
    this.rightEyeMesh.scale.setScalar(eyeScale);

    this.eyeMat.uniforms.uTime.value = timeSec;
    this.eyeMat.uniforms.uIntensity.value = 0.92 + overdriveStrength * 1.35;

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
    const retAlpha = 0.34 + overdriveStrength * 0.42;
    this.leftReticleMat.uniforms.uOpacity.value = retAlpha;
    this.rightReticleMat.uniforms.uOpacity.value = retAlpha;

    // Screen-Space Dynamic Cheek Rim Lighting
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
    this.leftRimMat.uniforms.uStrength.value = this.smoothLeftRim * 0.62;
    this.rightRimMat.uniforms.uStrength.value = this.smoothRightRim * 0.62;

    this.smokeMat.opacity = 0.18 + overdriveStrength * 0.24;
    this.smokeMat.size = (0.28 + overdriveStrength * 0.14) * this.smoothScale;

    for (let i = 0; i < this.smokeCount; i += 1) {
      this.smokeAge[i] += dt;
      if (this.smokeAge[i] >= this.smokeMaxAge[i]) {
        this.respawnSmokeParticle(i, overdriveStrength);
      } else {
        const idx = i * 3;
        this.smokePos[idx] +=
          (this.smokeVel[idx] + Math.sin(timeSec * 3.2 + i) * 0.14) * dt;
        this.smokePos[idx + 1] += this.smokeVel[idx + 1] * dt;
        this.smokePos[idx + 2] += this.smokeVel[idx + 2] * dt;
      }
    }
    this.smokeGeo.attributes.position.needsUpdate = true;
  }

  public dispose(): void {
    this.leftEyeMesh.geometry.dispose();
    this.eyeMat.dispose();
    this.leftReticle.geometry.dispose();
    this.leftReticleMat.dispose();
    this.rightReticleMat.dispose();
    this.leftRimMesh.geometry.dispose();
    this.leftRimMat.dispose();
    this.rightRimMat.dispose();
    this.smokeGeo.dispose();
    this.smokeMat.dispose();
    this.bgSmokeGeo.dispose();
    this.bgSmokeMat.dispose();
    this.smokeTex.dispose();
  }
}
