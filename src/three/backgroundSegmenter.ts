import * as THREE from 'three';

export type BackdropTheme = 'room' | 'battleworld' | 'doomstadt';

export class BackgroundSegmenterCompositor {
  public group = new THREE.Group();
  private bgPlane: THREE.Mesh;
  private bgMat: THREE.MeshBasicMaterial;
  private battleworldTex: THREE.Texture | null = null;
  private doomstadtTex: THREE.Texture | null = null;

  private personPlane: THREE.Mesh;
  private personMat: THREE.ShaderMaterial;
  private videoTex: THREE.VideoTexture;
  private maskTex: THREE.DataTexture;
  private maskBytes: Uint8Array;
  private maskW = 256;
  private maskH = 144;

  constructor(scene: THREE.Scene, videoEl: HTMLVideoElement) {
    this.bgMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });
    this.bgPlane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.bgMat);
    this.bgPlane.position.set(0, 0, -3.2);

    const loader = new THREE.TextureLoader();
    loader.load('/incursion-bg.png', (tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      this.battleworldTex = tex;
    });
    loader.load('/doomstadt-bg.png', (tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      this.doomstadtTex = tex;
    });

    this.videoTex = new THREE.VideoTexture(videoEl);
    this.videoTex.colorSpace = THREE.SRGBColorSpace;

    this.maskBytes = new Uint8Array(this.maskW * this.maskH * 4);
    this.maskTex = new THREE.DataTexture(
      this.maskBytes,
      this.maskW,
      this.maskH,
      THREE.RGBAFormat
    );
    this.maskTex.minFilter = THREE.LinearFilter;
    this.maskTex.magFilter = THREE.LinearFilter;
    this.maskTex.needsUpdate = true;

    this.personMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uVideo: { value: this.videoTex },
        uMask: { value: this.maskTex },
        uVideoAspect: { value: 16 / 9 },
        uViewAspect: { value: 16 / 9 },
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
        uniform sampler2D uVideo;
        uniform sampler2D uMask;
        uniform float uVideoAspect;
        uniform float uViewAspect;

        void main() {
          vec2 uv = vec2(1.0 - vUv.x, vUv.y);
          if (uViewAspect > uVideoAspect) {
            float scale = uVideoAspect / uViewAspect;
            uv.y = (uv.y - 0.5) * scale + 0.5;
          } else {
            float scale = uViewAspect / uVideoAspect;
            uv.x = (uv.x - 0.5) * scale + 0.5;
          }

          vec3 col = texture2D(uVideo, uv).rgb;
          float rawMask = texture2D(uMask, vec2(uv.x, 1.0 - uv.y)).r;
          float alpha = smoothstep(0.32, 0.72, rawMask);
          if (alpha < 0.02) discard;

          float luma = dot(col, vec3(0.299, 0.587, 0.114));
          col = mix(vec3(luma), col, 0.85);
          col = (col - 0.5) * 1.18 + 0.5;
          col *= 0.72;

          float edgeRim = smoothstep(0.32, 0.52, rawMask) * (1.0 - smoothstep(0.55, 0.82, rawMask));
          col += vec3(0.06, 0.72, 0.5) * edgeRim * 0.45;

          gl_FragColor = vec4(clamp(col, 0.0, 1.0), alpha);
        }
      `,
    });

    this.personPlane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.personMat);
    this.personPlane.position.set(0, 0, -1.6);

    this.group.add(this.bgPlane, this.personPlane);
    this.group.visible = false;
    scene.add(this.group);
  }

  public updateMask(
    confidence: Float32Array | null,
    w: number,
    h: number,
    camera: THREE.PerspectiveCamera,
    videoEl: HTMLVideoElement,
    theme: BackdropTheme,
    enabled: boolean
  ): void {
    this.group.visible = enabled && theme !== 'room';
    if (!this.group.visible) return;

    const targetTex = theme === 'doomstadt' ? this.doomstadtTex : this.battleworldTex;
    if (targetTex && this.bgMat.map !== targetTex) {
      this.bgMat.map = targetTex;
      this.bgMat.needsUpdate = true;
    }

    const fitPlane = (plane: THREE.Mesh) => {
      const dist = camera.position.z - plane.position.z;
      const vFov = THREE.MathUtils.degToRad(camera.fov);
      const planeH = 2 * Math.tan(vFov / 2) * dist;
      const planeW = planeH * camera.aspect;
      plane.scale.set(planeW, planeH, 1);
    };
    fitPlane(this.bgPlane);
    fitPlane(this.personPlane);

    this.personMat.uniforms.uViewAspect.value = camera.aspect;
    if (videoEl.videoWidth && videoEl.videoHeight) {
      this.personMat.uniforms.uVideoAspect.value = videoEl.videoWidth / videoEl.videoHeight;
    }

    if (!confidence || !w || !h) return;

    if (w !== this.maskW || h !== this.maskH) {
      this.maskW = w;
      this.maskH = h;
      this.maskBytes = new Uint8Array(w * h * 4);
      this.maskTex.dispose();
      this.maskTex = new THREE.DataTexture(this.maskBytes, w, h, THREE.RGBAFormat);
      this.maskTex.minFilter = THREE.LinearFilter;
      this.maskTex.magFilter = THREE.LinearFilter;
      this.personMat.uniforms.uMask.value = this.maskTex;
    }

    const total = w * h;
    for (let i = 0; i < total; i += 1) {
      const v = Math.max(0, Math.min(255, Math.round(confidence[i] * 255)));
      const idx = i * 4;
      this.maskBytes[idx] = v;
      this.maskBytes[idx + 1] = v;
      this.maskBytes[idx + 2] = v;
      this.maskBytes[idx + 3] = 255;
    }
    this.maskTex.needsUpdate = true;
  }

  public dispose(): void {
    this.bgPlane.geometry.dispose();
    this.bgMat.dispose();
    this.battleworldTex?.dispose();
    this.doomstadtTex?.dispose();
    this.personPlane.geometry.dispose();
    this.personMat.dispose();
    this.videoTex.dispose();
    this.maskTex.dispose();
  }
}
