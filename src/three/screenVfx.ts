import * as THREE from 'three';

function createScreenOverlayMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uCharge: { value: 0 },
      uPillars: { value: 0 },
      uVariantSplit: { value: 0 },
      uChromatic: { value: 0 },
      uAspect: { value: 1.6 },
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
      uniform float uCharge;
      uniform float uPillars;
      uniform float uVariantSplit;
      uniform float uChromatic;
      uniform float uAspect;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash(i);
        float b = hash(i + vec2(1.0, 0.0));
        float c = hash(i + vec2(0.0, 1.0));
        float d = hash(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      void main() {
        vec2 uv = vUv;
        vec2 centered = (uv - 0.5) * 2.0;
        vec2 pAspect = vec2(centered.x * uAspect, centered.y);
        float edgeDist = max(abs(centered.x), abs(centered.y));

        vec3 color = vec3(0.0);
        float alpha = 0.0;

        // 1. Escalating Incursion Charge Corner Reality Cracks
        if (uCharge > 0.02) {
          float reach = mix(0.95, 0.28, uCharge);
          float cornerProx = smoothstep(reach - 0.12, 1.02, edgeDist);
          float crackN1 = abs(noise(pAspect * 7.5 + vec2(uTime * 0.15, -uTime * 0.1)) - 0.5);
          float crackN2 = abs(noise(pAspect * 15.0 - vec2(uTime * 0.2, uTime * 0.25)) - 0.5);
          float crackLine = smoothstep(0.045, 0.0, crackN1) * 0.85 + smoothstep(0.032, 0.0, crackN2) * 0.6;
          float crackIntensity = crackLine * cornerProx * uCharge * 1.4;
          color += vec3(0.08, 0.92, 0.56) * crackIntensity;
          color += vec3(0.98, 0.82, 0.25) * smoothstep(0.015, 0.0, crackN1) * cornerProx * uCharge * 0.5;
          alpha += crackIntensity;
        }

        // 2. Castle Doomstadt Volumetric Emerald Energy Pillars on Screen Edges
        if (uPillars > 0.02) {
          float leftPillar = exp(-abs(uv.x - 0.07) * 26.0);
          float rightPillar = exp(-abs(uv.x - 0.93) * 26.0);
          float sway = noise(vec2(uv.y * 4.0 - uTime * 1.6, uv.x * 12.0));
          float pillarMask = (leftPillar + rightPillar) * (0.55 + sway * 0.65) * smoothstep(0.0, 0.18, uv.y) * uPillars;
          color += vec3(0.06, 0.85, 0.52) * pillarMask * 1.15;
          alpha += pillarMask * 0.85;
        }

        // 3. Tony Stark <-> Doctor Doom Variant Split-Reality Vertical Seam
        if (uVariantSplit > 0.02) {
          float wave = (noise(vec2(uv.y * 12.0, uTime * 3.5)) - 0.5) * 0.022;
          float seamDist = abs(uv.x - (0.5 + wave));
          float seamLine = exp(-seamDist * 95.0) * uVariantSplit;
          float seamHalo = exp(-seamDist * 18.0) * 0.35 * uVariantSplit;
          // Left subtle cyan Stark tint vs Right subtle emerald Doom tint along edges
          float leftEdge = smoothstep(0.45, 0.0, uv.x) * smoothstep(0.4, 1.0, edgeDist) * 0.22 * uVariantSplit;
          float rightEdge = smoothstep(0.55, 1.0, uv.x) * smoothstep(0.4, 1.0, edgeDist) * 0.22 * uVariantSplit;

          color += vec3(0.22, 0.74, 0.97) * (leftEdge + seamHalo * 0.5);
          color += vec3(0.06, 0.88, 0.54) * (rightEdge + seamHalo * 0.8);
          color += vec3(0.98, 0.9, 0.65) * seamLine * 1.6;
          alpha += seamLine + seamHalo + leftEdge + rightEdge;
        }

        // 4. Radial Chromatic Aberration Edge Pulse (on Beat Drops / Clashes)
        if (uChromatic > 0.01) {
          float ring = smoothstep(0.55, 1.0, edgeDist) * uChromatic;
          color += vec3(0.95, 0.25, 0.35) * ring * smoothstep(0.0, 0.5, sin(uv.x * 30.0)) * 0.35;
          color += vec3(0.06, 0.92, 0.6) * ring * 0.55;
          alpha += ring * 0.45;
        }

        gl_FragColor = vec4(color, clamp(alpha, 0.0, 1.0));
      }
    `,
  });
}

export class ScreenVfxOverlay {
  private mesh: THREE.Mesh;
  private mat: THREE.ShaderMaterial;

  constructor(scene: THREE.Scene) {
    this.mat = createScreenOverlayMaterial();
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.mat);
    this.mesh.position.set(0, 0, 1.4);
    this.mesh.renderOrder = 20;
    scene.add(this.mesh);
  }

  public update(
    camera: THREE.PerspectiveCamera,
    timeSec: number,
    charge: number,
    pillars: number,
    variantSplit: boolean,
    chromaticPulse: number
  ): void {
    const dist = camera.position.z - this.mesh.position.z;
    const vFov = THREE.MathUtils.degToRad(camera.fov);
    const planeH = 2 * Math.tan(vFov / 2) * dist;
    const planeW = planeH * camera.aspect;
    this.mesh.scale.set(planeW, planeH, 1);

    this.mat.uniforms.uTime.value = timeSec;
    this.mat.uniforms.uCharge.value = charge;
    this.mat.uniforms.uPillars.value = pillars;
    this.mat.uniforms.uVariantSplit.value = variantSplit ? 1.0 : 0.0;
    this.mat.uniforms.uChromatic.value = chromaticPulse;
    this.mat.uniforms.uAspect.value = camera.aspect;
  }

  public dispose(): void {
    this.mesh.geometry.dispose();
    this.mat.dispose();
  }
}
