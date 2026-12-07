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
      uFlash: { value: 0 },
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
      uniform float uFlash;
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

        // 1. Event-Driven Corner Reality Fractures (ONLY during powerful clashes / peak Overdrive)
        if (uCharge > 0.03) {
          float reach = mix(0.98, 0.56, uCharge);
          float cornerProx = smoothstep(reach - 0.12, 1.04, edgeDist);
          vec2 rp1 = vec2(pAspect.x * 0.86 - pAspect.y * 0.5, pAspect.x * 0.5 + pAspect.y * 0.86);
          vec2 rp2 = vec2(pAspect.x * 0.7 - pAspect.y * 0.7, pAspect.x * 0.7 + pAspect.y * 0.7);
          float r1 = 1.0 - abs(noise(rp1 * 6.5 + vec2(uTime * 0.12, -uTime * 0.08)) * 2.0 - 1.0);
          float r2 = 1.0 - abs(noise(rp2 * 13.0 - vec2(uTime * 0.18, uTime * 0.15)) * 2.0 - 1.0);
          float crackLine = pow(r1, 11.0) * 0.95 + pow(r2, 13.0) * 0.65;
          float crackIntensity = crackLine * cornerProx * uCharge * 1.15;
          color += vec3(0.06, 0.88, 0.52) * crackIntensity;
          color += vec3(0.96, 0.8, 0.28) * pow(r1, 20.0) * cornerProx * uCharge * 0.65;
          alpha += crackIntensity;
        }

        // 2. Subtle Edge Energy Pillars (ONLY during peak shockwave events)
        if (uPillars > 0.03) {
          float leftPillar = exp(-abs(uv.x - 0.05) * 34.0);
          float rightPillar = exp(-abs(uv.x - 0.95) * 34.0);
          float sway = noise(vec2(uv.y * 4.0 - uTime * 1.6, uv.x * 12.0));
          float pillarMask = (leftPillar + rightPillar) * (0.4 + sway * 0.5) * smoothstep(0.0, 0.22, uv.y) * uPillars;
          color += vec3(0.05, 0.8, 0.48) * pillarMask * 0.72;
          alpha += pillarMask * 0.55;
        }

        // 3. Restrained Incursion Shockwave Screen Flash
        if (uFlash > 0.01) {
          float radial = exp(-length(centered) * 1.35);
          vec3 flashCol = mix(vec3(0.08, 0.88, 0.54), vec3(0.96, 0.92, 0.78), radial * 0.6);
          float flashAmt = uFlash * (0.16 + radial * 0.44);
          color += flashCol * flashAmt;
          alpha += flashAmt;
        }

        // 4. Subtle Event Edge Shimmer
        if (uChromatic > 0.02) {
          float ring = smoothstep(0.68, 1.0, edgeDist) * uChromatic;
          color += vec3(0.06, 0.85, 0.54) * ring * 0.35;
          alpha += ring * 0.28;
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
    flash: number,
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
    this.mat.uniforms.uFlash.value = flash;
    this.mat.uniforms.uChromatic.value = chromaticPulse;
    this.mat.uniforms.uAspect.value = camera.aspect;
  }

  public dispose(): void {
    this.mesh.geometry.dispose();
    this.mat.dispose();
  }
}
