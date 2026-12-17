export const QUAD_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

export const ACT1_ROOM_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;

  uniform sampler2D uVideoTex;
  uniform vec2 uResolution;
  uniform vec2 uVideoResolution;
  uniform float uHasWebcam;
  uniform float uDemoMode;
  uniform float uFlash;

  vec2 getMirroredCoverUv(vec2 uv) {
    vec2 mirrored = vec2(1.0 - uv.x, uv.y);
    if (uVideoResolution.x <= 1.0 || uVideoResolution.y <= 1.0) return mirrored;

    float screenAspect = uResolution.x / max(1.0, uResolution.y);
    float videoAspect = uVideoResolution.x / max(1.0, uVideoResolution.y);

    vec2 scale = vec2(1.0);
    if (screenAspect > videoAspect) {
      scale.y = videoAspect / screenAspect;
    } else {
      scale.x = screenAspect / videoAspect;
    }
    return (mirrored - 0.5) * scale + 0.5;
  }

  void main() {
    vec3 color = vec3(0.03, 0.05, 0.045);

    if (uHasWebcam > 0.5 && uDemoMode < 0.5) {
      vec2 vUvCam = getMirroredCoverUv(vUv);
      vec3 cam = texture2D(uVideoTex, clamp(vUvCam, 0.001, 0.999)).rgb;
      // Natural room brightness & clarity: contrast(1.12) brightness(1.06)
      cam *= 1.06;
      cam = clamp((cam - 0.5) * 1.12 + 0.5, 0.0, 1.0);
      color = cam;
    } else {
      // Studio room anchor when Demo Mode is active
      float horizon = 0.35;
      vec3 wall = mix(vec3(0.06, 0.08, 0.075), vec3(0.02, 0.03, 0.028), smoothstep(horizon, 1.0, vUv.y));
      vec3 floorCol = mix(vec3(0.05, 0.065, 0.06), vec3(0.015, 0.02, 0.018), smoothstep(horizon, 0.0, vUv.y));
      color = vUv.y >= horizon ? wall : floorCol;
      if (vUv.y < horizon) {
        float depth = max(0.02, horizon - vUv.y);
        float gx = abs(fract((vUv.x - 0.5) / depth * 0.42) - 0.5);
        float gz = abs(fract(0.16 / depth) - 0.5);
        float grid = smoothstep(0.025, 0.0, min(gx, gz)) * smoothstep(0.0, 0.14, depth);
        color += vec3(0.04, 0.18, 0.13) * grid * 0.45;
      }
    }

    color += vec3(0.75, 1.0, 0.9) * uFlash * 0.5;
    gl_FragColor = vec4(color, 1.0);
  }
`;

export const ACT1_GHOST_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;

  uniform sampler2D uCloneTex;
  uniform vec2 uCloneTexel;
  uniform float uTime;

  float sampleTightMask(vec2 uv) {
    float c = texture2D(uCloneTex, uv).a;
    float l = texture2D(uCloneTex, uv - vec2(uCloneTexel.x * 1.3, 0.0)).a;
    float r = texture2D(uCloneTex, uv + vec2(uCloneTexel.x * 1.3, 0.0)).a;
    float u = texture2D(uCloneTex, uv + vec2(0.0, uCloneTexel.y * 1.3)).a;
    float d = texture2D(uCloneTex, uv - vec2(0.0, uCloneTexel.y * 1.3)).a;
    float avg = (c * 2.0 + l + r + u + d) / 6.0;
    float filled = max(c, avg);
    return smoothstep(0.22, 0.58, filled);
  }

  void main() {
    float alpha = sampleTightMask(vUv);
    // Smooth vertical fade at bottom 12% so there is no harsh torso cut-off
    alpha *= smoothstep(0.0, 0.12, vUv.y);
    if (alpha <= 0.005) discard;

    float inner = sampleTightMask(vUv - vec2(0.0, uCloneTexel.y * 2.5));
    float rim = clamp(alpha - inner, 0.0, 1.0) * alpha;

    vec3 col = texture2D(uCloneTex, vUv).rgb;
    col *= 1.06;
    col = clamp((col - 0.5) * 1.12 + 0.5, 0.0, 1.0);
    col += vec3(0.063, 0.725, 0.506) * rim * 0.45;

    // Ghosted cleanly in the room so user can position the next clone
    float pulse = 0.62 + 0.06 * sin(uTime * 3.0);
    gl_FragColor = vec4(col, alpha * pulse);
  }
`;

export const HOLOGRAM_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const HOLOGRAM_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;

  uniform sampler2D uCloneTex;
  uniform vec2 uCloneTexel;
  uniform float uTime;
  uniform float uOpacity;

  float sampleTightMask(vec2 uv) {
    float c = texture2D(uCloneTex, uv).a;
    float l = texture2D(uCloneTex, uv - vec2(uCloneTexel.x * 1.4, 0.0)).a;
    float r = texture2D(uCloneTex, uv + vec2(uCloneTexel.x * 1.4, 0.0)).a;
    float u = texture2D(uCloneTex, uv + vec2(0.0, uCloneTexel.y * 1.4)).a;
    float d = texture2D(uCloneTex, uv - vec2(0.0, uCloneTexel.y * 1.4)).a;
    float avg = (c * 2.0 + l + r + u + d) / 6.0;
    float filled = max(c, avg);
    return smoothstep(0.22, 0.58, filled);
  }

  float sampleSoftInner(vec2 uv) {
    float s1 = sampleTightMask(uv - vec2(uCloneTexel.x * 3.2, 0.0));
    float s2 = sampleTightMask(uv + vec2(uCloneTexel.x * 3.2, 0.0));
    float s3 = sampleTightMask(uv + vec2(0.0, uCloneTexel.y * 3.2));
    float s4 = sampleTightMask(uv - vec2(0.0, uCloneTexel.y * 3.2));
    return (s1 + s2 + s3 + s4) * 0.25;
  }

  void main() {
    // 15% extra headroom padding at the top of the hologram plane so hair never clips
    vec2 paddedUv = vec2(vUv.x, vUv.y * 1.15);
    if (paddedUv.y > 1.0) discard;

    float alpha = sampleTightMask(paddedUv);
    // Smooth bottom 12% fade into the projector ring
    alpha *= smoothstep(0.0, 0.12, paddedUv.y);
    if (alpha <= 0.005) discard;

    float softRim = clamp(alpha - sampleSoftInner(paddedUv), 0.0, 1.0) * alpha;

    // Sharp, readable facial features: contrast(1.25) brightness(0.92)
    vec3 col = texture2D(uCloneTex, paddedUv).rgb;
    col *= 0.92;
    col = clamp((col - 0.5) * 1.25 + 0.5, 0.0, 1.0);

    // Subtle emerald-and-gold volumetric edge tint
    vec3 emerald = vec3(0.063, 0.725, 0.506); // #10B981
    vec3 gold = vec3(0.96, 0.62, 0.043);      // #F59E0B
    float rimBlend = 0.5 + 0.5 * sin(paddedUv.y * 7.0 - uTime * 2.4);
    vec3 rimCol = mix(emerald, gold, rimBlend * 0.5);
    col += rimCol * softRim * 0.65;

    // Ultra-fine translucent holographic shimmer
    float shimmer = 0.5 + 0.5 * sin(paddedUv.y * 220.0 - uTime * 7.5);
    col *= 1.0 - 0.05 * shimmer;

    // Subtle emerald edge tint while keeping facial skin & features sharp
    col = mix(col, col * vec3(0.92, 1.04, 0.96), 0.14);

    gl_FragColor = vec4(col, alpha * uOpacity);
  }
`;

export const PAGE_CURL_VERT = /* glsl */ `
  varying vec2 vUv;
  varying float vShade;

  uniform float uTurnProgress; // 0.0 = flat on right, 1.0 = flat on left
  uniform float uPageWidth;

  void main() {
    vUv = uv;
    vec3 pos = position;

    // pos.x runs from 0 (spine) to uPageWidth (outer edge)
    float normX = clamp(pos.x / max(0.001, uPageWidth), 0.0, 1.0);
    float pi = 3.14159265;

    // Cylindrical parabolic curve sweeping from right (+uPageWidth) to left (-uPageWidth)
    float angle = uTurnProgress * pi;
    float curlHeight = sin(uTurnProgress * pi) * sin(normX * pi) * 0.55;
    float localAngle = angle - curlHeight * 0.45;

    float r = pos.x;
    pos.x = cos(localAngle) * r;
    pos.z += sin(localAngle) * r + curlHeight;

    // Subtle paper lighting along the bend
    vShade = 0.82 + 0.18 * cos(localAngle * 0.5) - curlHeight * 0.2;

    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

export const PAGE_CURL_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  varying float vShade;

  uniform sampler2D uFrontTex;
  uniform sampler2D uBackTex;
  uniform float uTurnProgress;

  void main() {
    vec3 texCol = gl_FrontFacing
      ? texture2D(uFrontTex, vUv).rgb
      : texture2D(uBackTex, vec2(1.0 - vUv.x, vUv.y)).rgb;

    // Glowing emerald energy edge along the turning paper margin
    float edgeGlow = smoothstep(0.92, 1.0, vUv.x) * sin(uTurnProgress * 3.14159);
    vec3 col = texCol * clamp(vShade, 0.55, 1.05) + vec3(0.063, 0.85, 0.55) * edgeGlow * 1.35;

    gl_FragColor = vec4(col, 1.0);
  }
`;

export const CONVERGENCE_PARTICLE_VERT = /* glsl */ `
  attribute float aAngle;
  attribute float aRadius;
  attribute float aHeight;
  attribute vec3 aColor;

  varying vec3 vColor;
  varying float vAlpha;

  uniform float uProgress; // 0..1 during 1.8s convergence or burst
  uniform float uBurstMode; // 0 = spiral inward, 1 = outward clasp burst

  void main() {
    vColor = aColor;
    vec3 pos;

    if (uBurstMode < 0.5) {
      float inv = 1.0 - uProgress;
      float spin = aAngle + uProgress * 9.5;
      float r = aRadius * pow(inv, 1.35);
      pos = vec3(cos(spin) * r, aHeight * inv, sin(spin) * r);
      vAlpha = sin(uProgress * 3.14159) * 1.1;
    } else {
      float spin = aAngle + uProgress * 3.0;
      float r = aRadius * uProgress * 1.4;
      pos = vec3(cos(spin) * r, aHeight * uProgress * 0.8, sin(spin) * r);
      vAlpha = (1.0 - uProgress) * 1.2;
    }

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    gl_PointSize = 18.0 * (4.0 / max(1.0, -mvPos.z));
    gl_Position = projectionMatrix * mvPos;
  }
`;

export const CONVERGENCE_PARTICLE_FRAG = /* glsl */ `
  precision mediump float;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    float d = length(gl_PointCoord - 0.5);
    if (d > 0.5) discard;
    float glow = pow(1.0 - d * 2.0, 2.0);
    gl_FragColor = vec4(vColor * (1.2 + glow), glow * clamp(vAlpha, 0.0, 1.0));
  }
`;

export const PROJECTOR_BEAM_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const PROJECTOR_BEAM_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;

  uniform float uTime;
  uniform float uOpacity;

  void main() {
    // vUv.y: 0 = base on spine, 1 = top of flaring cone
    float verticalFade = smoothstep(0.0, 0.14, vUv.y) * pow(1.0 - vUv.y, 1.65);
    float streaks = 0.65 + 0.35 * sin(vUv.x * 38.0 + uTime * 2.2) * cos(vUv.y * 10.0 - uTime * 3.8);
    float upwardPulse = 0.8 + 0.2 * sin(vUv.y * 16.0 - uTime * 5.0);

    vec3 emerald = vec3(0.063, 0.725, 0.506);
    float alpha = verticalFade * streaks * upwardPulse * uOpacity;
    gl_FragColor = vec4(emerald * 0.9, alpha);
  }
`;

export const SANCTUM_MIST_FRAG = /* glsl */ `
  precision mediump float;
  varying vec2 vUv;

  uniform float uTime;
  uniform float uSpeed;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise(p);
      p *= 2.02;
      a *= 0.5;
    }
    return v;
  }

  void main() {
    float n = fbm(vUv * vec2(3.5, 2.2) + vec2(uTime * uSpeed, uTime * 0.02));
    float fade = smoothstep(0.0, 0.25, vUv.x) * smoothstep(1.0, 0.75, vUv.x)
               * smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.75, vUv.y);
    float fog = smoothstep(0.35, 0.85, n) * fade * 0.28;
    gl_FragColor = vec4(vec3(0.04, 0.42, 0.28), fog);
  }
`;

export const SANCTUM_RING_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;

  uniform float uTime;
  uniform float uDir;

  void main() {
    vec2 p = (vUv - 0.5) * 2.0;
    float r = length(p);
    if (r > 1.0) discard;

    float a = atan(p.y, p.x) + uTime * 0.14 * uDir;
    float ring1 = smoothstep(0.015, 0.0, abs(r - 0.92));
    float ring2 = smoothstep(0.012, 0.0, abs(r - 0.72));
    float ring3 = smoothstep(0.01, 0.0, abs(r - 0.48));
    float ticks = smoothstep(0.75, 0.96, sin(a * 28.0)) * smoothstep(0.035, 0.0, abs(r - 0.82));
    float hex = smoothstep(0.015, 0.0, abs(cos(mod(a, 1.04719) - 0.52359) * r - 0.58));

    float mask = clamp(ring1 + ring2 + ring3 + ticks + hex * 0.8, 0.0, 1.2);
    vec3 emerald = vec3(0.063, 0.725, 0.506);
    vec3 gold = vec3(0.96, 0.62, 0.043);
    vec3 col = mix(emerald, gold, 0.4 + 0.35 * sin(a * 3.0));

    gl_FragColor = vec4(col * mask, mask * 0.42);
  }
`;
